// Scanning the ROM folders, launching games and timing how long they run.
use crate::db::{iso, iso_now, Db, Game, GameExt};
use crate::playtime::{self, ext_of};
use crate::{launchers, recomp, retro, stores};
use crate::text::re;
use crate::AppState;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager};

re!(BRACKETS, r"\s*\[[^\]]*\]");
re!(PARENS, r"\s*\([^)]*\)");
re!(MARKS, "[™®]");
re!(EXTRA, r"(?i)\s*\+\s*(update|dlc)\b.*$");
re!(SPACES, r"\s+");
re!(SKIP_DIR, r"(?i)^(updates? and dlcs?|updates?|dlcs?)$");
re!(SKIP_TITLE, r"(?i)^(sxs-|update|dlc)");

fn clean_title(file: &Path) -> String {
    clean_name(&file.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default())
}
/// A game folder's title: its whole name ("Super Mario Bros. Wonder" has no extension to drop).
fn clean_dir(dir: &Path) -> String {
    clean_name(&dir.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default())
}
fn clean_name(stem: &str) -> String {
    let t = BRACKETS.replace_all(stem, "");
    let t = PARENS.replace_all(&t, "");
    let t = MARKS.replace_all(&t, "");
    let t = EXTRA.replace_all(&t, "");
    SPACES.replace_all(&t, " ").trim().to_string()
}

fn supported(platform: &str, ext: &str) -> bool {
    let list: &[&str] = match platform {
        "3DS" => &[".cci", ".3ds", ".cia"],
        "DS" => &[".nds", ".dsi", ".srl"],
        "GameCube" => &[".iso", ".ciso", ".gcm", ".rvz", ".gcz"],
        "Wii" => &[".iso", ".wbfs", ".rvz", ".gcz"],
        "Switch" => &[".xci", ".nsp"],
        "Switch 2" => &[".nup"],
        "Wii U" => &[".wud", ".wux"],
        // .cue rather than .bin, so a cue/bin pair is one game
        "PS2" => &[".iso", ".chd", ".cso", ".zso", ".cue"],
        "PS3" => &[".iso"],
        "Xbox" => &[".iso", ".xiso"],
        "Xbox 360" => &[".iso", ".zar", ".xex"],
        _ => &[],
    };
    list.contains(&ext)
}

/// A PS3 disc folder (the game's folder with PS3_GAME\USRDIR\EBOOT.BIN, or an installed game's folder with
/// USRDIR\EBOOT.BIN): its EBOOT.BIN, which RPCS3 boots.
fn ps3_eboot(dir: &Path) -> Option<PathBuf> {
    [dir.join("PS3_GAME").join("USRDIR").join("EBOOT.BIN"), dir.join("USRDIR").join("EBOOT.BIN")].into_iter().find(|p| p.is_file())
}

/// A PS3 game's PARAM.SFO (a small key/value table) as text values; empty when there's none.
pub fn sfo_values(dir: &Path) -> HashMap<String, String> {
    let read = || -> Option<HashMap<String, String>> {
        let file = [dir.join("PS3_GAME").join("PARAM.SFO"), dir.join("PARAM.SFO")].into_iter().find(|p| p.is_file())?;
        let b = fs::read(file).ok()?;
        let u32_at = |o: usize| b.get(o..o.checked_add(4)?).map(|x| u32::from_le_bytes(x.try_into().unwrap()) as usize);
        let u16_at = |o: usize| b.get(o..o.checked_add(2)?).map(|x| u16::from_le_bytes(x.try_into().unwrap()) as usize);
        if b.get(..4) != Some(b"\0PSF") {
            return None;
        }
        let (keys, data, count) = (u32_at(0x08)?, u32_at(0x0C)?, u32_at(0x10)?);
        let mut values = HashMap::new();
        for i in 0..count.min(64) {
            let e = 0x14 + i * 16;
            let (key_off, len, data_off) = (u16_at(e)?, u32_at(e + 4)?, u32_at(e + 12)?);
            // Offsets from the file, added with checks: a broken file can't overflow them
            let key = b.get(keys.checked_add(key_off)?..)?;
            let key = &key[..key.iter().position(|&c| c == 0)?];
            let start = data.checked_add(data_off)?;
            let value = b.get(start..start.checked_add(len)?)?;
            let text = String::from_utf8_lossy(value).trim_end_matches('\0').trim().to_string();
            values.insert(String::from_utf8_lossy(key).into_owned(), text);
        }
        Some(values)
    };
    read().unwrap_or_default()
}

/// The title and title ID in a PS3 game's PARAM.SFO.
pub fn param_sfo(dir: &Path) -> Option<(String, String)> {
    let mut values = sfo_values(dir);
    // Some titles are split over two lines: made one line, with single spaces
    let title = values.remove("TITLE").map(|t| t.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|t| !t.is_empty())?;
    Some((title, values.remove("TITLE_ID").unwrap_or_default()))
}

fn sorted_entries(dir: &Path) -> Vec<fs::DirEntry> {
    let mut entries: Vec<_> = fs::read_dir(dir).map(|rd| rd.flatten().collect()).unwrap_or_default();
    entries.sort_by_key(|e| e.file_name().to_string_lossy().to_lowercase());
    entries
}

/// Folder links (symlinks, Windows junctions) followed on the way down, by their real path. Links are followed, as
/// people keep games on another drive that way, except one leading back to a folder it is already inside of.
#[derive(Default)]
struct Links(Vec<PathBuf>);
impl Links {
    /// Runs `go` for a folder found in `dir`, unless it's a link that would go round in circles.
    fn enter<T>(&mut self, dir: &Path, entry: &fs::DirEntry, go: impl FnOnce(&mut Links) -> T) -> Option<T> {
        if !entry.file_type().is_ok_and(|t| t.is_symlink()) {
            return Some(go(self));
        }
        let target = fs::canonicalize(entry.path()).ok()?;
        let here = fs::canonicalize(dir).ok()?;
        if here.starts_with(&target) || self.0.contains(&target) {
            return None;
        }
        self.0.push(target);
        let out = go(self);
        self.0.pop();
        Some(out)
    }
}

fn walk(dir: &Path, visit: &mut dyn FnMut(&Path)) {
    walk_in(dir, &mut Links::default(), visit)
}
fn walk_in(dir: &Path, links: &mut Links, visit: &mut dyn FnMut(&Path)) {
    for entry in sorted_entries(dir) {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || SKIP_DIR.is_match(&name) {
            continue;
        }
        let full = entry.path();
        if full.is_dir() {
            links.enter(dir, &entry, |links| walk_in(&full, links, visit));
        } else {
            visit(&full);
        }
    }
}

/// A path in the form used to tell whether two saved paths are the same file.
fn path_key(p: &str) -> String {
    std::path::absolute(p).map(|a| a.to_string_lossy().to_lowercase()).unwrap_or_else(|_| p.to_lowercase())
}

pub(crate) fn new_game(title: String, platform: &str, path: &Path) -> Game {
    let mut g = Map::new();
    g.set("title", title);
    g.set("platform", platform);
    g.set("path", path.to_string_lossy().into_owned());
    g.set("hours", 0);
    g.set("cover", "");
    g
}

/// True when a game's file or folder is gone while its drive is there. A game on a drive that isn't
/// plugged in stays in the library, so its playtime isn't lost.
#[cfg(windows)]
fn file_deleted(path: &Path) -> bool {
    !path.exists() && path.ancestors().last().is_some_and(|drive| !drive.as_os_str().is_empty() && drive.exists())
}
/// Linux has no drive letters (every path starts at "/"), so a game counts as deleted only when the folder it
/// was in is still there: on an unplugged drive that folder is gone too.
#[cfg(not(windows))]
fn file_deleted(path: &Path) -> bool {
    !path.exists() && path.parent().is_some_and(|dir| !dir.as_os_str().is_empty() && dir.is_dir())
}

/// An unpacked Wii U update or DLC folder: its meta.xml (or folder name) gives a title ID of type 0005000E or 0005000C.
fn wiiu_addon(dir: &Path) -> bool {
    re!(META_TYPE, r"(?i)<title_id[^>]*>\s*0005000([ec])[0-9a-f]{8}\s*<");
    re!(NAME_TYPE, r"(?i)\[0005000[ec][0-9a-f]{8}\]");
    let name = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    NAME_TYPE.is_match(&name) || fs::read_to_string(dir.join("meta").join("meta.xml")).is_ok_and(|xml| META_TYPE.is_match(&xml))
}
/// A Switch update or DLC file: tagged "(Update)" / "(DLC)", or with a bracketed title ID that isn't a base
/// game's (a base game's ends in 000; its update ends in 800, its DLC in 001 and up).
fn switch_addon(file: &Path) -> bool {
    re!(TAGGED, r"(?i)\((update|dlc)\)|\[(update|dlc)\]");
    re!(TITLE_ID, r"\[(0100[0-9A-Fa-f]{12})\]");
    let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    TAGGED.is_match(&name) || TITLE_ID.captures(&name).is_some_and(|c| !c[1].ends_with("000"))
}

/// Every game in the ROM folders, except those removed from the library with their files kept.
fn find_games(db: &Db, app_data: &Path) -> Vec<Game> {
    let root = PathBuf::from(db.rom_root());
    let folders = [
        ("3DS", "3DS"),
        ("DS", "DS"),
        ("GameCube", "gamecube"),
        ("Wii", "wii"),
        ("Switch", "switch"),
        ("Switch 2", "switch 2"),
        ("Wii U", "wiiu"),
        ("PS2", "ps2"),
        ("PS3", "ps3"),
        ("Xbox", "xbox"),
        ("Xbox 360", "xbox 360"),
    ];
    let mut found: Vec<Game> = Vec::new();
    for (platform, folder) in folders {
        let base = root.join(folder);
        // With no folder chosen, "3DS" alone would be looked up wherever Arcade happens to run from.
        if root.as_os_str().is_empty() || !base.exists() {
            continue;
        }
        if platform == "Wii U" {
            // Wii U games are folders with an .rpx program inside "code".
            for dir in sorted_entries(&base).into_iter().filter(|e| e.path().is_dir()) {
                let game_dir = dir.path();
                let has_rpx = fs::read_dir(game_dir.join("code"))
                    .map(|rd| rd.flatten().any(|f| f.file_name().to_string_lossy().to_lowercase().ends_with(".rpx")))
                    .unwrap_or(false);
                // An unpacked update (title 0005000E…) or DLC (0005000C…) has code too, but isn't a game
                if has_rpx && !wiiu_addon(&game_dir) {
                    let name = dir.file_name().to_string_lossy().into_owned();
                    let title = BRACKETS.replace_all(&name, "").trim().to_string();
                    found.push(new_game(if title.is_empty() { name } else { title }, platform, &game_dir));
                }
            }
            // and on to the walk below for .wud and .wux disc images
        }
        if platform == "PS3" {
            // Disc folders: the title from the game's own PARAM.SFO.
            for dir in sorted_entries(&base).into_iter().filter(|e| e.path().is_dir()) {
                let game_dir = dir.path();
                if ps3_eboot(&game_dir).is_some() {
                    let title = param_sfo(&game_dir).map(|(t, _)| t).unwrap_or_else(|| clean_dir(&game_dir));
                    found.push(new_game(title, platform, &game_dir));
                }
            }
        }
        walk(&base, &mut |file| {
            let ext = ext_of(file);
            // Xbox 360 games in folders: default.xex (named after its folder), or a "Games on Demand" package,
            // the extension-less file in <game>\<title ID>\00007000\.
            let parent = file.parent().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
            if platform == "Xbox 360" && ext.is_empty() && parent == "00007000" {
                if let Some(game_dir) = file.ancestors().nth(3).filter(|d| d.starts_with(&base) && *d != base) {
                    let title = clean_dir(game_dir);
                    if !found.iter().any(|g| g.title() == title && g.platform() == platform) {
                        found.push(new_game(title, platform, file));
                    }
                }
                return;
            }
            if !supported(platform, &ext) {
                return;
            }
            if platform == "Xbox 360" && ext == ".xex" {
                if !file.file_name().is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case("default.xex")) {
                    return;
                }
                if let Some(dir) = file.parent().filter(|d| *d != base) {
                    found.push(new_game(clean_dir(dir), platform, file));
                }
                return;
            }
            // A Switch update or DLC file next to the games (addons.rs counts them on the game's page)
            if platform == "Switch" && switch_addon(file) {
                return;
            }
            let title = clean_title(file);
            if title.is_empty() || SKIP_TITLE.is_match(&title) {
                return;
            }
            found.push(new_game(title, platform, file));
        });
    }
    found.extend(scan_retro(&root, &launchers::retroarch(db)));
    scan_added(db, &root, &mut found);
    // Games installed through Steam and the Epic Games Store
    found.extend(stores::find());
    // Skip games removed from the library with their files kept.
    let removed: HashSet<String> = removed_paths(db).into_iter().collect();
    found.retain(|g| g.path().is_none_or(|p| !removed.contains(&path_key(p))));
    attach_recomps(&mut found, recomp::find(&root, app_data), db);
    found.retain(|g| g.path().is_none_or(|p| !removed.contains(&path_key(p))));
    found
}

/// The consoles the player added (launchers.rs): every file of the chosen kinds in the console's folder, which
/// is the one picked for it, else the subfolder of the ROM folder with its name.
fn scan_added(db: &Db, root: &Path, found: &mut Vec<Game>) {
    let mut have: HashSet<String> = found.iter().filter_map(|g| g.path().map(path_key)).collect();
    for console in launchers::consoles(db) {
        let base = match Path::new(&console.folder) {
            p if p.is_absolute() => p.to_path_buf(),
            _ if root.as_os_str().is_empty() => continue,
            p if p.as_os_str().is_empty() => root.join(&console.name),
            p => root.join(p),
        };
        if !base.is_dir() {
            continue;
        }
        walk(&base, &mut |file| {
            let ext = ext_of(file);
            // A .bin with a .cue beside it is a track of that disc
            if !console.extensions.contains(&ext) || (ext == ".bin" && file.with_extension("cue").exists()) {
                return;
            }
            let title = clean_title(file);
            if title.is_empty() || SKIP_TITLE.is_match(&title) || !have.insert(path_key(&file.to_string_lossy())) {
                return;
            }
            found.push(new_game(title, &console.name, file));
        });
    }
}

/// Recomps (see recomp.rs). One whose game is in the library joins that game, so it's one game played with an
/// emulator or the recomp. The others are games of their own on the Recomp console, whose file is their folder,
/// titled after the original game (from Recomp Launcher's catalog, else the dump they were built from).
fn attach_recomps(found: &mut Vec<Game>, recomps: Vec<recomp::Recomp>, db: &Db) {
    // IGDB ids of the games already in the library, by file
    let igdb_of: HashMap<String, i64> = db.games.iter().filter_map(|g| Some((path_key(g.path()?), g.get("info")?.get("igdbId").and_then(crate::db::as_int)?))).collect();
    // Games skipped when they were found never reach the library, so a recomp joining one would show nowhere
    let skipped = skipped_paths(db);
    let have: HashSet<String> = db.games.iter().filter_map(|g| g.path().map(path_key)).collect();
    for r in recomps {
        let from_dump = r.source.as_deref().map(|s| if s.is_dir() || s.extension().is_none() { clean_dir(s) } else { clean_title(s) });
        let title = [r.game.clone(), from_dump, Some(r.label.clone())].into_iter().flatten().find(|t| !t.is_empty()).unwrap_or_else(|| r.id.clone());
        match recomp_game(found, &r, &title, &igdb_of, &skipped, &have) {
            Some(i) => {
                let mut list = found[i].get("recomps").and_then(Value::as_array).cloned().unwrap_or_default();
                list.push(r.to_value());
                found[i].set("recomps", Value::Array(list));
            }
            None => {
                let mut g = new_game(title, recomp::PLATFORM, &r.dir);
                g.set("recomps", json!([r.to_value()]));
                if let Some(id) = r.igdb {
                    g.set("recompIgdb", id);
                }
                found.push(g);
            }
        }
    }
}

/// The console game a recomp is for: the dump it was built from, else the same IGDB game, else the same name.
/// When several games fit, the one on the recomp's own console wins, then one Arcade plays without RetroArch.
fn recomp_game(found: &[Game], r: &recomp::Recomp, title: &str, igdb_of: &HashMap<String, i64>, skipped: &HashSet<String>, have: &HashSet<String>) -> Option<usize> {
    let key = |g: &Game| g.path().map(path_key).unwrap_or_default();
    let named = |t: &str| crate::text::norm(&crate::text::search_title(t));
    let consoles: Vec<usize> = (0..found.len()).filter(|&i| found[i].platform() != recomp::PLATFORM && !skipped.contains(&key(&found[i]))).collect();
    let source = r.source.as_deref().map(|s| path_key(&s.to_string_lossy()));
    let tiers: [Box<dyn Fn(&Game) -> bool>; 3] = [
        Box::new(|g| source.as_ref().is_some_and(|s| *s == key(g))),
        Box::new(|g| r.igdb.is_some() && igdb_of.get(&key(g)) == r.igdb.as_ref()),
        Box::new(|g| !named(title).is_empty() && named(g.title()) == named(title)), // a title of only non-Latin letters normalizes to ""
    ];
    for fits in tiers {
        let hits: Vec<usize> = consoles.iter().copied().filter(|&i| fits(&found[i])).collect();
        let on_origin = |i: usize| r.origin.as_deref() == Some(found[i].platform());
        let in_library = |i: usize| have.contains(&key(&found[i]));
        // A game already in the library first (a new one may wait to be picked), on the recomp's own console first
        let best = hits
            .iter()
            .copied()
            .find(|&i| on_origin(i) && in_library(i))
            .or_else(|| hits.iter().copied().find(|&i| in_library(i)))
            .or_else(|| hits.iter().copied().find(|&i| on_origin(i)))
            .or_else(|| hits.iter().copied().find(|&i| retro::by_platform(found[i].platform()).is_none()))
            .or(hits.first().copied());
        if best.is_some() {
            return best;
        }
    }
    None
}

/// The RetroArch consoles: every folder in the ROM folder named after one (see retro.rs), one copy of each game.
fn scan_retro(root: &Path, retroarch: &str) -> Vec<Game> {
    // Folders inside ROM folders that hold an emulator's or frontend's extras, not games
    const EXTRAS: &[&str] = &["images", "samples", "hi", "nvram", "diff", "inp", "memcard", "cfg", "artwork", "snap", "snaps", "cheat", "cheats", "mame2003", "mame2003-plus", "bios", "manuals", "videos", "media", "downloaded_images", "saves", "states"];
    fn walk_games(dir: &Path, links: &mut Links, visit: &mut dyn FnMut(&Path)) {
        for entry in sorted_entries(dir) {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            let full = entry.path();
            if full.is_dir() {
                if !name.starts_with('.') && !EXTRAS.contains(&name.as_str()) {
                    links.enter(dir, &entry, |links| walk_games(&full, links, visit));
                }
            } else {
                visit(&full);
            }
        }
    }
    let mut out = Vec::new();
    if root.as_os_str().is_empty() || !root.is_dir() {
        return out;
    }
    let dirs: Vec<(PathBuf, &retro::System)> = sorted_entries(root)
        .into_iter()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| Some((e.path(), retro::by_folder(&e.file_name().to_string_lossy())?)))
        .collect();
    // Arcade sets share short names (sf2.zip), so one arcade folder's gamelist names the others' games too
    let mut arcade_names = HashMap::new();
    for (dir, system) in &dirs {
        if system.arcade {
            arcade_names.extend(retro::gamelist(dir));
        }
    }
    // Then RetroArch's own databases, for arcade games no gamelist names (read once each)
    let rdb_dir = retro::rdb_dir(retroarch);
    let mut rdbs: HashMap<&str, HashMap<String, String>> = HashMap::new();
    for (dir, system) in dirs {
        let names = retro::gamelist(&dir);
        let mut db_names: Vec<&HashMap<String, String>> = Vec::new();
        if let Some(rdb_dir) = rdb_dir.as_ref().filter(|_| system.arcade) {
            for name in retro::databases(system.platform) {
                rdbs.entry(name).or_insert_with(|| retro::rdb_names(&rdb_dir.join(format!("{name}.rdb"))));
            }
            db_names = retro::databases(system.platform).iter().filter_map(|n| rdbs.get(n)).collect();
        }
        // title (lower case) -> (how good a copy, file, title)
        let mut best: HashMap<String, (i32, PathBuf, String)> = HashMap::new();
        walk_games(&dir, &mut Links::default(), &mut |file| {
            let ext = ext_of(file);
            if !system.extensions.contains(&ext.as_str()) || (system.arcade && !retro::arcade_game(file)) {
                return;
            }
            // A .bin with a .cue beside it is a track of that disc
            if ext == ".bin" && file.with_extension("cue").exists() {
                return;
            }
            let file_name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let lower = file_name.to_lowercase();
            let named = names.get(&lower).or_else(|| if system.arcade { arcade_names.get(&lower) } else { None });
            // RetroArch's databases list arcade sets as .zip; a .7z set has the same name
            let zip = format!("{}.zip", lower.strip_suffix(ext.as_str()).unwrap_or(&lower));
            let from_db = db_names.iter().find_map(|m| m.get(&lower).or_else(|| m.get(&zip)));
            let title = match named {
                Some(n) => n.clone(),
                None => from_db.map(|n| clean_name(n)).unwrap_or_else(|| clean_title(file)),
            };
            if title.is_empty() || SKIP_TITLE.is_match(&title) {
                return;
            }
            // A playlist of a game's discs is the copy to keep. Arcade sets are judged by their full name
            // ("Commando (World)" beats "Commando (bootleg)"), as their file names (commando.zip, commandb.zip) say nothing.
            let full = named.or(from_db).map(|n| format!("{n} {file_name}")).unwrap_or_else(|| file_name.clone());
            let score = retro::copy_score(&full) + if ext == ".m3u" { 100 } else { 0 };
            let key = title.to_lowercase();
            if best.get(&key).is_none_or(|(s, _, _)| score > *s) {
                best.insert(key, (score, file.to_path_buf(), title));
            }
        });
        let mut games: Vec<_> = best.into_values().collect();
        games.sort_by(|a, b| a.2.to_lowercase().cmp(&b.2.to_lowercase()));
        out.extend(games.into_iter().map(|(_, path, title)| new_game(title, system.platform, &path)));
    }
    out
}

/// Games found by a scan that aren't in the library yet. With more than NEW_LIMIT at once none is added and the
/// player picks (the scan_add command); games left out then are remembered as skipped and not offered again.
pub const NEW_LIMIT: usize = 10;
pub enum Accept<'a> {
    /// Add the new games when there are NEW_LIMIT or fewer
    Auto,
    /// Add exactly these (path keys)
    Paths(&'a HashSet<String>),
}
pub struct Scan {
    pub games: Vec<Game>,
    /// New games held back for the player to pick from
    pub pending: Vec<Game>,
    /// Recently played, as the emulators' playtime records left it
    pub recent: Vec<String>,
    /// Favourites and collections, which follow a game whose title the scan changed
    pub favorites: Vec<Value>,
    pub collections: Vec<Value>,
}

pub fn skipped_paths(db: &Db) -> HashSet<String> {
    db.extra.get("skippedGames").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default()
}
pub fn skip_paths(db: &mut Db, paths: &[String]) {
    let mut all = skipped_paths(db);
    all.extend(paths.iter().map(|p| path_key(p)));
    let mut list: Vec<String> = all.into_iter().collect();
    list.sort();
    db.extra.insert("skippedGames".into(), json!(list));
}
pub fn unskip_paths(db: &mut Db, paths: &[String]) {
    let gone = key_set(paths);
    let mut list: Vec<String> = skipped_paths(db).into_iter().filter(|p| !gone.contains(p)).collect();
    list.sort();
    db.extra.insert("skippedGames".into(), json!(list));
}
pub fn key_set(paths: &[String]) -> HashSet<String> {
    paths.iter().map(|p| path_key(p)).collect()
}

/// Games in the ROM folders that aren't in the library, skipped ones included (for picking games by hand).
pub fn not_in_library(db: &Db, app_data: &Path) -> Vec<Game> {
    let have: HashSet<String> = db.games.iter().filter_map(|g| g.path().map(path_key)).collect();
    find_games(db, app_data).into_iter().filter(|g| g.path().is_some_and(|p| !have.contains(&path_key(p)))).collect()
}

/// Steam and Epic Games: whether each is on this PC, how many of its installed games Arcade sees, and those not
/// in the library yet. `new` are the ones never turned down: not skipped in a scan, not removed.
pub fn store_games(db: &Db) -> Value {
    let have: HashSet<String> = db.games.iter().filter_map(|g| g.path().map(path_key)).collect();
    let (skipped, removed) = (skipped_paths(db), removed_paths(db).into_iter().collect::<HashSet<String>>());
    let found = stores::find();
    let list = [stores::STEAM, stores::EPIC].map(|name| {
        let games: Vec<&Game> = found.iter().filter(|g| g.platform() == name).collect();
        let key = |g: &Game| g.path().map(path_key).unwrap_or_default();
        let brief = |g: &&Game| json!({ "title": g.title(), "platform": g.platform(), "path": g.path(), "new": !skipped.contains(&key(g)) });
        let missing: Vec<Value> = games.iter().filter(|g| !have.contains(&key(g)) && !removed.contains(&key(g))).map(brief).collect();
        let client = stores::client(name).is_some_and(|c| Path::new(&c).is_file());
        json!({ "name": name, "here": client || !games.is_empty(), "installed": games.len(), "missing": missing })
    });
    json!(list)
}

/// Whether a scan without a game folder would find anything: store games, recomps, or the consoles the player
/// added with a folder of their own.
pub fn finds_without_root(db: &Db, app_data: &Path) -> bool {
    launchers::consoles(db).iter().any(|c| Path::new(&c.folder).is_dir()) || !stores::find().is_empty() || !recomp::find(Path::new(""), app_data).is_empty()
}

pub fn scan_roms(st: &AppState, db: &mut Db, accept: Accept) -> Scan {
    let found = find_games(db, &st.app_data);
    // Keep what was saved about games that were already in the library.
    let old_by_path: HashMap<String, &Game> = db.games.iter().filter_map(|g| Some((path_key(g.path()?), g))).collect();
    let skipped = skipped_paths(db);
    let key_of = |g: &Game| g.path().map(path_key).unwrap_or_default();
    let fresh: Vec<&Game> = found.iter().filter(|g| !old_by_path.contains_key(&key_of(g)) && !skipped.contains(&key_of(g))).collect();
    let hold = matches!(accept, Accept::Auto) && fresh.len() > NEW_LIMIT;
    let take = |g: &Game| match accept {
        Accept::Auto => !hold && !skipped.contains(&key_of(g)),
        Accept::Paths(set) => set.contains(&key_of(g)),
    };
    let pending: Vec<Game> = if hold { fresh.iter().map(|g| (*g).clone()).collect() } else { Vec::new() };
    let mut added = HashSet::new();
    let mut result: Vec<Game> = Vec::new();
    for g in &found {
        match old_by_path.get(&key_of(g)) {
            Some(old) => {
                let mut m = (*old).clone();
                for key in ["title", "platform", "path"] {
                    m.set(key, g[key].clone());
                }
                // Its recomps follow the launcher (one installed or removed, a new version, a program that moved).
                // recompId, recompVersion and recompProgram were Arcade 2.2.8's way of keeping one recomp.
                // A store game's ID and size follow its store's records too
                for key in ["recomps", "recompIgdb", "recompId", "recompVersion", "recompProgram", "steamAppId", "epicApp", "sizeOnDisk"] {
                    match g.get(key) {
                        Some(v) => m.set(key, v.clone()),
                        None => {
                            m.remove(key);
                        }
                    }
                }
                // A title made unique when it was added ("Tetris (Game Boy)", "Mario Kart World (Recomp)") stays as it was
                if (titled_by_platform(g.platform()) && old.title().starts_with(g.title())) || old.title().starts_with(&format!("{} ({}", g.title(), g.platform())) {
                    m.set("title", old.title());
                }
                result.push(m);
            }
            None if take(g) => {
                added.insert(result.len());
                result.push(g.clone());
            }
            None => {}
        }
    }
    // Keep games added by hand which are not in the scanned ROM folders, unless their file was deleted, or it's
    // a recomp's folder now part of its console game.
    let mut found_keys: HashSet<String> = found.iter().map(key_of).collect();
    // Only recomps of games kept: one whose console game is waiting to be picked (or wasn't picked) stays a game of its own
    found_keys.extend(result.iter().flat_map(recomp_dirs).map(|d| path_key(&d)));
    for old in &db.games {
        // A store game the store no longer lists was uninstalled (its folder can stay behind, with saves). One on a
        // drive that isn't plugged in stays.
        let uninstalled = |p: &str| stores::is_store(old.platform()) && Path::new(p).parent().is_some_and(Path::is_dir);
        if old.path().is_none_or(|p| !found_keys.contains(&path_key(p)) && !file_deleted(Path::new(p)) && !uninstalled(p)) {
            result.push(old.clone());
        }
    }
    unique_titles(&mut result, &added);
    stores::add_steam_art(&mut result, &st.media_dir);
    follow_renames(db, &result);
    db.games = result;
    import_playtime(st, db);
    st.write(db);
    Scan { games: db.games.clone(), pending, recent: db.recent.clone(), favorites: db.favorites.clone(), collections: db.collections.clone() }
}

/// A game the scan gave a new title (found by its file): its favourite, collections and place in Recent follow
/// it, as they're kept by title. Not when another game still has the old title.
fn follow_renames(db: &mut Db, games: &[Game]) {
    let before: HashMap<String, &str> = db.games.iter().filter_map(|g| Some((path_key(g.path()?), g.title()))).collect();
    let titles: HashSet<&str> = games.iter().map(|g| g.title()).collect();
    let renames: HashMap<String, String> = games
        .iter()
        .filter_map(|g| {
            let old = *before.get(&path_key(g.path()?))?;
            (old != g.title() && !titles.contains(old)).then(|| (old.to_string(), g.title().to_string()))
        })
        .collect();
    if renames.is_empty() {
        return;
    }
    let renamed = |v: &mut Value| {
        if let Some(new) = v.as_str().and_then(|t| renames.get(t)) {
            *v = Value::String(new.clone());
        }
    };
    db.favorites.iter_mut().for_each(renamed);
    for t in db.recent.iter_mut() {
        if let Some(new) = renames.get(t.as_str()) {
            *t = new.clone();
        }
    }
    for c in db.collections.iter_mut() {
        if let Some(list) = c.get_mut("games").and_then(Value::as_array_mut) {
            list.iter_mut().for_each(renamed);
        }
    }
}

/// A game's recomps, as they're kept on it.
fn recomps_of(g: &Game) -> Vec<&Value> {
    g.get("recomps").and_then(Value::as_array).map(|a| a.iter().collect()).unwrap_or_default()
}
fn recomp_dirs(g: &Game) -> Vec<String> {
    recomps_of(g).iter().filter_map(|r| r["dir"].as_str().map(String::from)).collect()
}

/// RetroArch games and recomps, which get their console added to a title another game already has.
fn titled_by_platform(platform: &str) -> bool {
    platform == recomp::PLATFORM || retro::by_platform(platform).is_some()
}

/// Games are known by their title, so a game whose title another game already has gets its console added:
/// "Tetris (Game Boy)", "Mario Kart World (Recomp)", "The Legend of Zelda: Twilight Princess (Wii)".
/// The game that had the title first keeps it (its favourites, collections and Recent follow the title):
/// a newly added game is renamed before one already in the library, a RetroArch game or recomp before the rest.
fn unique_titles(games: &mut [Game], added: &HashSet<usize>) {
    let mut groups: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, g) in games.iter().enumerate() {
        groups.entry(g.title().to_lowercase()).or_default().push(i);
    }
    let mut taken: HashSet<String> = groups.keys().cloned().collect();
    let mut groups: Vec<Vec<usize>> = groups.into_values().filter(|list| list.len() > 1).collect();
    groups.sort();
    for mut list in groups {
        list.sort_by_key(|i| (added.contains(i), titled_by_platform(games[*i].platform()), *i));
        for &i in &list[1..] {
            // Two copies on the same console: "Mario Kart Wii (Wii)", "Mario Kart Wii (Wii 2)"
            let mut name = format!("{} ({})", games[i].title(), games[i].platform());
            let mut n = 2;
            while !taken.insert(name.to_lowercase()) {
                name = format!("{} ({} {n})", games[i].title(), games[i].platform());
                n += 1;
            }
            games[i].set("title", name);
        }
    }
}

/// Pulls in the playtime each emulator records itself, and adds games played there to Recent.
pub fn import_playtime(st: &AppState, db: &mut Db) -> bool {
    let emulators = launchers::by_console(db);
    let changed = playtime::apply(&mut db.games, &st.app_data, st.documents.as_deref(), &emulators);
    let cleared = db.recent_cleared_at();
    let mut last: HashMap<&str, &str> = HashMap::new();
    for g in db.games.iter().rev() {
        last.insert(g.title(), g.str("lastPlayed"));
    }
    let mut titles: Vec<String> = Vec::new();
    let played = db.games.iter().filter(|g| !g.str("lastPlayed").is_empty() && g.str("lastPlayed") > cleared.as_str());
    for t in db.recent.iter().map(String::as_str).chain(played.map(|g| g.title())) {
        if !titles.iter().any(|x| x == t) {
            titles.push(t.to_string());
        }
    }
    let when = |t: &str| last.get(t).copied().unwrap_or("");
    titles.sort_by(|a, b| when(b).cmp(when(a)));
    titles.truncate(20);
    let recent_changed = db.recent != titles;
    db.recent = titles;
    changed || recent_changed
}

/// Emulator name for display, from its file name: azahar.exe -> Azahar.
pub fn emulator_name(executable: &str) -> String {
    let stem = Path::new(executable).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    // Names the file names don't spell the usual way
    let known = match stem.to_lowercase().as_str() {
        "pcsx2-qt" | "pcsx2" => "PCSX2",
        "rpcs3" => "RPCS3",
        "melonds" => "melonDS",
        "xemu" => "xemu",
        "xenia_canary" | "xenia" | "xenia_canary_mousehook" => "Xenia",
        "steam" | "steam.sh" => "Steam",
        "epicgameslauncher" => "Epic Games",
        s if s.starts_with("recomplauncher") || s.starts_with("recomp-launcher") => "Recomp Launcher",
        _ => "",
    };
    if !known.is_empty() {
        return known.to_string();
    }
    let mut chars = stem.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

fn emulator_paths(db: &Db, game: &Game) -> Vec<String> {
    // A recomp runs through Recomp Launcher, or as its own program
    if game.platform() == recomp::PLATFORM {
        let launcher = recomp::launcher(&db.emulator("Recomp Launcher")).map(|p| p.to_string_lossy().into_owned());
        return launcher.or_else(|| recomps_of(game).first().and_then(|r| r["program"].as_str()).map(String::from)).into_iter().filter(|p| !p.is_empty()).collect();
    }
    if stores::is_store(game.platform()) {
        return stores::client(game.platform()).into_iter().collect();
    }
    launchers::paths_for(db, game)
}

fn path_size(target: &Path) -> std::io::Result<u64> {
    path_size_in(target, &mut Links::default())
}
fn path_size_in(target: &Path, links: &mut Links) -> std::io::Result<u64> {
    let info = fs::metadata(target)?;
    if !info.is_dir() {
        return Ok(info.len());
    }
    let mut total = 0;
    for entry in fs::read_dir(target)?.flatten() {
        total += links.enter(target, &entry, |links| path_size_in(&entry.path(), links)).and_then(Result::ok).unwrap_or(0);
    }
    Ok(total)
}

/// File facts for the game page.
/// For the Storage page: each game's size on disk (by title; null when its file is missing), and the space on
/// the drive of the ROM folder.
/// Takes (title, path) pairs, so the library isn't locked while thousands of files are measured.
/// A game's size: what its store recorded (a PC game can be tens of thousands of files), else counted on disk.
pub fn game_size(game: &Game) -> Option<u64> {
    let recorded = game.num("sizeOnDisk");
    if stores::is_store(game.platform()) && recorded > 0.0 {
        return Some(recorded as u64);
    }
    path_size(Path::new(game.path()?)).ok()
}

pub fn storage(games: &[Game], root: &str) -> Value {
    let sizes: Map<String, Value> = games.iter().map(|g| (g.title().to_string(), game_size(g).map(Value::from).unwrap_or(Value::Null))).collect();
    let (free, total) = disk_space(root).unwrap_or((0, 0));
    json!({ "sizes": sizes, "root": root, "free": free, "total": total })
}
#[cfg(windows)]
fn disk_space(dir: &str) -> Option<(u64, u64)> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    if dir.is_empty() {
        return None;
    }
    let wide: Vec<u16> = std::ffi::OsStr::new(dir).encode_wide().chain([0]).collect();
    let (mut free, mut total, mut all_free) = (0u64, 0u64, 0u64);
    // SAFETY: a nul-terminated path and three out-pointers to u64s
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, &mut total, &mut all_free) };
    (ok != 0).then_some((free, total))
}
#[cfg(target_os = "linux")]
fn disk_space(dir: &str) -> Option<(u64, u64)> {
    use std::os::unix::ffi::OsStrExt;
    if dir.is_empty() {
        return None;
    }
    let path = std::ffi::CString::new(std::ffi::OsStr::new(dir).as_bytes()).ok()?;
    // SAFETY: a nul-terminated path and a zeroed statvfs for the call to fill
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    let ok = unsafe { libc::statvfs(path.as_ptr(), &mut s) } == 0;
    let block = s.f_frsize as u64;
    ok.then_some((s.f_bavail as u64 * block, s.f_blocks as u64 * block))
}
#[cfg(not(any(windows, target_os = "linux")))]
fn disk_space(_: &str) -> Option<(u64, u64)> {
    None
}

/// What details() needs of a game. Taken first, so the library isn't locked while its files are measured and read.
pub fn details_of(db: &Db, title: &str) -> Option<(Game, Vec<String>)> {
    let game = db.game(title)?.clone();
    let emulators = emulator_paths(db, &game);
    Some((game, emulators))
}
pub fn details(game: &Game, emulators: &[String]) -> Value {
    let mut d = json!({
        "exists": false, "size": null, "isFolder": false, "titleId": null,
        "emulator": emulators.iter().map(|e| emulator_name(e)).collect::<Vec<_>>().join(" or "),
        "emulatorFound": emulators.iter().any(|p| Path::new(p).exists()),
    });
    let Some(path) = game.path() else { return d };
    if let Ok(info) = fs::metadata(path) {
        d["exists"] = true.into();
        d["isFolder"] = info.is_dir().into();
        d["size"] = game_size(game).map(Value::from).unwrap_or(Value::Null);
        d["titleId"] = playtime::game_id(game).map(Value::from).unwrap_or(Value::Null);
    }
    d
}

/// Who times a game Arcade starts but doesn't time itself, and so whose records are followed.
#[derive(Clone, Copy)]
enum Timer {
    RecompLauncher = 0,
    Steam = 1,
}

/// After a recomp starts through Recomp Launcher, or a game through Steam, its playtime is read again whenever
/// that program saves its records (they do when the game closes), for up to 12 hours, so the game page and
/// Recent stay current.
fn follow_launcher_playtime(app: AppHandle, st: Arc<AppState>, timer: Timer) {
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    static FOLLOWING: [AtomicBool; 2] = [AtomicBool::new(false), AtomicBool::new(false)];
    // Until when (Unix seconds): each game started moves it 12 hours on, also while already following
    static UNTIL: [AtomicU64; 2] = [AtomicU64::new(0), AtomicU64::new(0)];
    let (following, until) = (&FOLLOWING[timer as usize], &UNTIL[timer as usize]);
    let unix = || std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let files: Vec<PathBuf> = match timer {
        Timer::RecompLauncher => recomp::library_file(&st.app_data).into_iter().collect(),
        Timer::Steam => stores::steam_playtime_files(),
    };
    if files.is_empty() {
        return;
    }
    until.store(unix() + 12 * 3600, Ordering::SeqCst);
    if following.swap(true, Ordering::SeqCst) {
        return;
    }
    // The newest change of any of the files
    let changed_at = move || files.iter().filter_map(|f| fs::metadata(f).and_then(|m| m.modified()).ok()).max();
    let followed = move |g: &Game| match timer {
        Timer::RecompLauncher => g.contains_key("recompSeconds"),
        Timer::Steam => g.platform() == stores::STEAM,
    };
    std::thread::spawn(move || {
        let mut seen = changed_at();
        loop {
            while unix() < until.load(Ordering::SeqCst) {
                std::thread::sleep(std::time::Duration::from_secs(15));
                let now = changed_at();
                if now == seen {
                    continue;
                }
                seen = now;
                let mut db = st.db();
                let times = |g: &Game| (g.num("emulatorSeconds"), g.num("recompSeconds"), g.str("lastPlayed").to_string());
                let before: HashMap<String, _> = db.games.iter().filter(|g| followed(g)).map(|g| (g.title().to_string(), times(g))).collect();
                if import_playtime(&st, &mut db) {
                    st.write(&db);
                    // Only the games it changed something for
                    for g in db.games.iter().filter(|g| followed(g) && before.get(g.title()) != Some(&times(g))) {
                        let _ = app.emit("arcade:playtime", playtime_update(g, &db.recent));
                    }
                }
            }
            following.store(false, Ordering::SeqCst);
            // A recomp started just as the time ran out: keep following
            if unix() >= until.load(Ordering::SeqCst) || following.swap(true, Ordering::SeqCst) {
                break;
            }
        }
    });
}

/// What the page needs to show a game's new playtime.
fn playtime_update(g: &Game, recent: &[String]) -> Value {
    json!({
        "title": g.title(), "hours": g.get("hours"), "seconds": g.get("playSeconds"),
        "emulatorSeconds": g.num("emulatorSeconds"), "recompSeconds": g.num("recompSeconds"), "lastPlayed": g.get("lastPlayed"),
        "sessions": g.get("sessions"), "recent": recent,
    })
}

/// Starts the emulator, then waits for it on its own thread to add the session's playtime.
pub fn launch(app: &AppHandle, st: &Arc<AppState>, title: &str, choice: Option<&str>) -> Result<Value, String> {
    // The library stays locked until the game counts as running: update_install waits for it, so an update and a
    // game can't both start
    let mut db = st.db();
    if st.updating.load(std::sync::atomic::Ordering::SeqCst) {
        return Err("Arcade is installing an update and will restart in a moment. Start the game after that.".into());
    }
    let game = db.game(title).ok_or("Game not found in library.")?;
    let platform = game.platform().to_string();
    // A Steam or Epic game starts through its store, which also times it (Steam's playtime is read back)
    if stores::is_store(&platform) {
        if game.path().is_some_and(|p| !Path::new(p).exists()) {
            return Err(format!("This game's folder could not be found:\n{}\nIs it still installed in {platform}?", game.path().unwrap_or("")));
        }
        let url = stores::launch_url(game)?;
        tauri_plugin_opener::open_url(&url, None::<&str>).map_err(|e| format!("Could not open {platform}: {e}"))?;
        if let Some(g) = db.game_mut(title) {
            g.set("lastPlayed", iso_now());
        }
        db.bump_recent(title);
        st.write(&db);
        drop(db);
        if platform == stores::STEAM {
            follow_launcher_playtime(app.clone(), st.clone(), Timer::Steam);
        }
        return Ok(json!({ "started": true, "emulator": platform }));
    }
    // A recomp: the one chosen ("recomp:<id>"), or a Recomp game's own (kept as recompId by Arcade 2.2.8)
    let wanted = choice.and_then(|c| c.strip_prefix("recomp:"));
    let picked = recomps_of(game).into_iter().find(|r| wanted.is_none_or(|w| r["id"] == w)).filter(|_| wanted.is_some() || platform == recomp::PLATFORM);
    let picked = picked.map(|r| (r["id"].as_str().unwrap_or("").to_string(), r["dir"].as_str().unwrap_or("").to_string(), r["program"].as_str().unwrap_or("").to_string()));
    let picked = picked.or_else(|| (platform == recomp::PLATFORM).then(|| (game.str("recompId").to_string(), game.path().unwrap_or("").to_string(), game.str("recompProgram").to_string())));
    // The game's own file, to find it again when the session ends (a recomp started from it runs from its folder)
    let own_file = game.path().map(String::from);
    let file = picked.as_ref().map(|(_, dir, _)| Some(dir.as_str())).unwrap_or(game.path());
    let path = match file {
        Some(p) if !p.is_empty() && Path::new(p).exists() => p.to_string(),
        other => return Err(format!("Game file could not be found:\n{}", other.filter(|p| !p.is_empty()).unwrap_or("No game path saved"))),
    };
    let mut env: Vec<(String, String)> = Vec::new();
    let (executable, args, key) = if let Some((id, _, program)) = picked {
        // Through Recomp Launcher, as its own shortcuts do: it sets the recomp up, keeps it updated and times it.
        // Arcade then follows the playtime it records instead of timing the session itself.
        if let Some(launcher) = recomp::launcher(&db.emulator("Recomp Launcher")).filter(|_| recomp::launcher_has(&st.app_data, &id)) {
            let mut command = Command::new(&launcher);
            command.args(["--play", &id]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
            if let Some(dir) = launcher.parent().filter(|d| !d.as_os_str().is_empty()) {
                command.current_dir(dir);
            }
            let mut child = command.spawn().map_err(|e| format!("Could not start Recomp Launcher: {e}"))?;
            std::thread::spawn(move || {
                let _ = child.wait();
            });
            if let Some(g) = db.game_mut(title) {
                g.set("lastPlayed", iso_now());
            }
            db.bump_recent(title);
            st.write(&db);
            drop(db);
            follow_launcher_playtime(app.clone(), st.clone(), Timer::RecompLauncher);
            return Ok(json!({ "started": true, "emulator": "Recomp Launcher" }));
        }
        // Without the launcher: the recomp's own program, timed like an emulator
        let d = recomp::direct(Path::new(&path), Some(Path::new(&program)).filter(|p| !p.as_os_str().is_empty()))?;
        env = d.env;
        (d.program.to_string_lossy().into_owned(), d.args, recomp::PLATFORM.to_string())
    } else {
        // The emulator chosen for this launch, else the console's first
        let mut all = launchers::for_console(&db, &platform);
        if all.is_empty() {
            return Err(format!("No emulator is set for {platform} yet. Add one in Settings › Consoles and emulators."));
        }
        let at = match choice.filter(|c| !c.is_empty()) {
            Some(c) => all.iter().position(|l| l.id == c).ok_or_else(|| format!("The emulator chosen for {platform} isn't on the list any more. Press Play again."))?,
            None => 0,
        };
        let emulator = all.swap_remove(at);
        if !Path::new(&emulator.exe).is_file() {
            return Err(format!("{} could not be found:\n{}\nChoose where it is now in Settings › Consoles and emulators.", emulator_name(&emulator.exe), emulator.exe));
        }
        // A PS3 disc folder boots from its EBOOT.BIN
        let eboot = (platform == "PS3").then(|| ps3_eboot(Path::new(&path))).flatten().map(|e| e.to_string_lossy().into_owned());
        let args = launchers::command(&emulator, &platform, eboot.as_deref().unwrap_or(&path), |key| db.emulator(key))?;
        let name = emulator_name(&emulator.exe);
        (emulator.exe, args, name)
    };
    let mut command = Command::new(&executable);
    command.args(&args).envs(env).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    if let Some(dir) = Path::new(&executable).parent().filter(|d| !d.as_os_str().is_empty()) {
        command.current_dir(dir);
    }
    let mut child = command.spawn().map_err(|e| format!("Could not launch the emulator: {e}"))?;
    let pid = child.id();
    let started = Instant::now();
    let started_at = chrono::Utc::now();

    // Mark the game as played now, so Recent stays right even if Arcade closes before the emulator.
    if let Some(g) = db.game_mut(title) {
        g.set("lastPlayed", iso(started_at));
    }
    db.bump_recent(title);
    st.write(&db);
    st.running.lock().unwrap_or_else(|e| e.into_inner()).insert(pid);
    drop(db);

    let (app, st, title, emulator) = (app.clone(), st.clone(), title.to_string(), emulator_name(&executable));
    std::thread::spawn(move || {
        let _ = child.wait();
        let elapsed = started.elapsed().as_secs();
        let mut db = st.db();
        st.running.lock().unwrap_or_else(|e| e.into_inner()).remove(&pid);
        // Find the game by its file, in case its title changed while it was running.
        let index = db.games.iter().position(|g| own_file.is_some() && g.path() == own_file.as_deref()).or_else(|| db.games.iter().position(|g| g.title() == title));
        if let Some(i) = index {
            let now = iso_now();
            let g = &mut db.games[i];
            let seconds = g.num("playSeconds").round() as u64 + elapsed;
            g.set("playSeconds", seconds);
            g.set("hours", (seconds as f64 / 3600.0 * 100.0).round() / 100.0);
            g.set("lastPlayed", now);
            let mut sessions: Vec<Value> = g.get("sessions").and_then(Value::as_array).cloned().unwrap_or_default();
            sessions.push(json!({ "start": iso(started_at), "seconds": elapsed, "emulator": emulator }));
            let skip = sessions.len().saturating_sub(5000);
            g.set("sessions", Value::Array(sessions.split_off(skip)));
            let game_title = g.title().to_string();
            db.bump_recent(&game_title);
            import_playtime(&st, &mut db);
            st.write(&db);
            let _ = app.emit("arcade:playtime", playtime_update(&db.games[i], &db.recent));
        }
        drop(db);
        // If the window was closed while the game ran, Arcade stayed open only to save this.
        if app.webview_windows().is_empty() && st.running.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
            app.exit(0);
        }
    });
    Ok(json!({ "started": true, "pid": pid, "emulator": key }))
}

/// What deleting a game removes: its folder for a folder game (Wii U, PS3, Xbox 360), a .cue with the
/// .bin files it lists, or else its one file. A folder must be inside the ROM folder, one level below a
/// console's folder or deeper, so a console's folder or anything outside can never be removed.
pub fn delete_targets(path: &Path, root: &Path) -> Result<Vec<PathBuf>, String> {
    let name = path.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    let parent = path.parent().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    let folder = if path.is_dir() {
        Some(path.to_path_buf())
    } else if name == "default.xex" {
        path.parent().map(Path::to_path_buf)
    } else if ext_of(path).is_empty() && parent == "00007000" {
        path.ancestors().nth(3).map(Path::to_path_buf)
    } else {
        None
    };
    if let Some(dir) = folder {
        // Compared as the real paths: their true letter case on Windows, and no ".." to climb out with on Linux
        let real = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        let depth = match dir.exists() && !root.as_os_str().is_empty() {
            true => real(&dir).strip_prefix(real(root)).ok().filter(|r| r.components().all(|c| matches!(c, Component::Normal(_)))).map_or(0, |r| r.components().count()),
            false => 0,
        };
        if depth < 2 {
            return Err("This game's folder is outside your game folder, so Arcade won't delete it. Use Show in folder to delete it yourself.".into());
        }
        return Ok(vec![dir]);
    }
    let mut out = vec![path.to_path_buf()];
    disc_files(path, &mut out);
    Ok(out)
}

/// The files a .cue lists (its .bin tracks) or a .m3u playlist lists (its discs, and their tracks), added to
/// `out`. Only plain file names next to the list itself, so nothing outside the game's folder is ever reached.
fn disc_files(list: &Path, out: &mut Vec<PathBuf>) {
    let ext = ext_of(list);
    if ext != ".cue" && ext != ".m3u" {
        return;
    }
    let dir = list.parent().unwrap_or(Path::new(""));
    let text = fs::read_to_string(list).unwrap_or_default();
    for line in text.trim_start_matches('\u{feff}').lines() {
        let line = line.trim();
        let file = if ext == ".m3u" {
            if line.starts_with('#') { continue }
            line
        } else {
            // FILE "Game (Track 1).bin" BINARY
            let Some(rest) = line.split_once(char::is_whitespace).filter(|(word, _)| word.eq_ignore_ascii_case("FILE")).map(|(_, rest)| rest.trim()) else { continue };
            if let Some(q) = rest.strip_prefix('"') { q.split('"').next().unwrap_or("") } else { rest.split_whitespace().next().unwrap_or("") }
        };
        let found = dir.join(file);
        if !file.is_empty() && Path::new(file).file_name() == Some(std::ffi::OsStr::new(file)) && found.is_file() && !out.contains(&found) {
            out.push(found.clone());
            if ext == ".m3u" {
                disc_files(&found, out); // a disc's .cue and its tracks (a playlist inside a playlist is left alone)
            }
        }
    }
}

/// Sends files and folders to the Recycle Bin. Windows asks first when one is too big for it.
#[cfg(windows)]
pub fn recycle(paths: &[PathBuf], hwnd: isize) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW};
    let mut from: Vec<u16> = Vec::new();
    for p in paths {
        from.extend(p.as_os_str().encode_wide());
        from.push(0);
    }
    from.push(0);
    let mut op = SHFILEOPSTRUCTW {
        hwnd: hwnd as _,
        wFunc: FO_DELETE,
        pFrom: from.as_ptr(),
        pTo: std::ptr::null(),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOF_WANTNUKEWARNING) as _,
        fAnyOperationsAborted: 0,
        hNameMappings: std::ptr::null_mut(),
        lpszProgressTitle: std::ptr::null(),
    };
    let code = unsafe { SHFileOperationW(&mut op) };
    if paths.iter().any(|p| p.exists()) {
        return Err(if op.fAnyOperationsAborted != 0 {
            "Nothing was deleted.".into()
        } else {
            format!("The game could not be deleted (error {code}). Close its emulator if it's running and try again.")
        });
    }
    Ok(())
}
/// Sends files and folders to the Trash (the freedesktop one that file managers show).
#[cfg(not(windows))]
pub fn recycle(paths: &[PathBuf], _: isize) -> Result<(), String> {
    trash::delete_all(paths).map_err(|e| format!("The game could not be moved to the Trash ({e}). Close its emulator if it's running and try again."))?;
    if paths.iter().any(|p| p.exists()) {
        return Err("The game could not be moved to the Trash. Close its emulator if it's running and try again.".into());
    }
    Ok(())
}

/// Deletes a game's files (to the Recycle Bin) and takes it out of the library.
/// Takes a game out of the library and returns how many removed games scans now skip. With delete_files
/// its files go to the Recycle Bin; without, they stay and later scans skip the game until it's brought back.
pub fn delete_game(st: &AppState, title: &str, delete_files: bool, hwnd: isize) -> Result<usize, String> {
    if st.db().game(title).is_none() {
        return Err("This game is not in your library.".into());
    }
    delete_games(st, &[title.to_string()], delete_files, hwnd)
}

/// Takes games out of the library. With delete_files their files go to the Recycle Bin (all in one go);
/// without, they're remembered as removed so scans skip them. Returns how many removed games are remembered.
pub fn delete_games(st: &AppState, titles: &[String], delete_files: bool, hwnd: isize) -> Result<usize, String> {
    let wanted: HashSet<&str> = titles.iter().map(String::as_str).collect();
    let (paths, root, recomps, store) = {
        let db = st.db();
        let picked = || db.games.iter().filter(|g| wanted.contains(g.title()));
        let paths: Vec<PathBuf> = picked().filter_map(|g| g.path().map(PathBuf::from)).collect();
        let store = picked().find(|g| stores::is_store(g.platform())).map(|g| g.platform().to_string());
        (paths, PathBuf::from(db.rom_root()), picked().any(|g| g.platform() == recomp::PLATFORM), store)
    };
    if let Some(store) = store.filter(|_| delete_files) {
        return Err(format!("{store} games are uninstalled in {store}. Untick deleting the files to only take them out of Arcade."));
    }
    // A recomp's folder holds its saves, and Recomp Launcher keeps track of its files
    if delete_files && recomps {
        return Err("Recomps are uninstalled in Recomp Launcher, which also takes care of their saves. Untick deleting the files to only take them out of Arcade.".into());
    }
    if !delete_files {
        let mut db = st.db();
        let mut list = removed_paths(&db);
        list.extend(paths.iter().map(|p| path_key(&p.to_string_lossy())));
        db.extra.insert("removedGames".into(), json!(list));
        db.games.retain(|g| !wanted.contains(g.title()));
        db.recent.retain(|t| !wanted.contains(t.as_str()));
        st.write(&db);
        return Ok(list.len());
    }
    let mut targets = Vec::new();
    for path in paths.iter().filter(|p| p.exists()) {
        targets.extend(delete_targets(path, &root)?);
    }
    if !targets.is_empty() {
        recycle(&targets, hwnd)?;
    }
    // A game kept in its own folder: remove that folder too once it's empty.
    for path in &paths {
        if let Some(dir) = path.parent().filter(|d| d.strip_prefix(&root).is_ok_and(|r| r.components().count() >= 2)) {
            let _ = fs::remove_dir(dir);
        }
    }
    let mut db = st.db();
    db.games.retain(|g| !wanted.contains(g.title()));
    db.recent.retain(|t| !wanted.contains(t.as_str()));
    st.write(&db);
    Ok(removed_paths(&db).len())
}


/// The games removed from the library while their files were kept, which scans skip.
pub fn removed_paths(db: &Db) -> Vec<String> {
    db.extra.get("removedGames").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default()
}


#[cfg(test)]
mod tests {
    use super::*;

    /// A PARAM.SFO with TITLE and TITLE_ID, laid out the way PS3 games have it.
    fn sfo(title: &str, id: &str) -> Vec<u8> {
        let keys = b"TITLE\0TITLE_ID\0\0";
        let (t, i) = (format!("{title}\0"), format!("{id}\0"));
        let (key_start, data_start) = (0x14 + 2 * 16, 0x14 + 2 * 16 + keys.len());
        let mut b = Vec::new();
        b.extend_from_slice(b"\0PSF");
        b.extend_from_slice(&0x101u32.to_le_bytes());
        b.extend_from_slice(&(key_start as u32).to_le_bytes());
        b.extend_from_slice(&(data_start as u32).to_le_bytes());
        b.extend_from_slice(&2u32.to_le_bytes());
        for (key_off, value, data_off) in [(0u16, &t, 0usize), (6, &i, t.len())] {
            b.extend_from_slice(&key_off.to_le_bytes());
            b.extend_from_slice(&0x0204u16.to_le_bytes());
            b.extend_from_slice(&(value.len() as u32).to_le_bytes());
            b.extend_from_slice(&(value.len() as u32).to_le_bytes());
            b.extend_from_slice(&(data_off as u32).to_le_bytes());
        }
        b.extend_from_slice(keys);
        b.extend_from_slice(t.as_bytes());
        b.extend_from_slice(i.as_bytes());
        b
    }

    #[test]
    fn deleted_files() {
        let dir = std::env::temp_dir();
        assert!(file_deleted(&dir.join("arcade-no-such-game.iso")));
        assert!(!file_deleted(&dir));
    }

    #[test]
    fn ps3_folders() {
        let dir = std::env::temp_dir().join(format!("arcade-ps3-test-{}", std::process::id()));
        let game = dir.join("Demon's Souls [BLUS30443]");
        fs::create_dir_all(game.join("PS3_GAME").join("USRDIR")).unwrap();
        fs::write(game.join("PS3_GAME").join("USRDIR").join("EBOOT.BIN"), b"x").unwrap();
        fs::write(game.join("PS3_GAME").join("PARAM.SFO"), sfo("Demon's Souls", "BLUS30443")).unwrap();
        assert_eq!(ps3_eboot(&game), Some(game.join("PS3_GAME").join("USRDIR").join("EBOOT.BIN")));
        assert_eq!(param_sfo(&game), Some(("Demon's Souls".to_string(), "BLUS30443".to_string())));
        assert_eq!(clean_dir(Path::new(r"E:\roms\xbox 360\Super Mario Bros. Wonder (USA)")), "Super Mario Bros. Wonder");
        assert_eq!(emulator_name(r"E:\emulator\PCSX2\pcsx2-qt.exe"), "PCSX2");
        assert_eq!(emulator_name(r"E:\x\Xenia Canary\xenia_canary.exe"), "Xenia");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn delete_targets_stay_inside() {
        let root = std::env::temp_dir().join(format!("arcade-del-test-{}", std::process::id()));
        let ps2 = root.join("ps2");
        let wiiu = root.join("wiiu").join("Mario Kart 8");
        fs::create_dir_all(&ps2).unwrap();
        fs::create_dir_all(wiiu.join("code")).unwrap();
        fs::write(ps2.join("Game.cue"), "FILE \"Game (Track 1).bin\" BINARY\r\nFILE \"..\\other.bin\" BINARY\r\n").unwrap();
        fs::write(ps2.join("Game (Track 1).bin"), b"x").unwrap();
        fs::write(ps2.join("Solo.iso"), b"x").unwrap();
        assert_eq!(delete_targets(&ps2.join("Game.cue"), &root).unwrap(), vec![ps2.join("Game.cue"), ps2.join("Game (Track 1).bin")]);
        assert_eq!(delete_targets(&ps2.join("Solo.iso"), &root).unwrap(), vec![ps2.join("Solo.iso")]);
        // A .cue saved with a byte-order mark and a tab, and a playlist with its discs
        fs::write(ps2.join("Bom.cue"), "\u{feff}FILE\t\"Bom.bin\" BINARY\r\n").unwrap();
        fs::write(ps2.join("Bom.bin"), b"x").unwrap();
        assert_eq!(delete_targets(&ps2.join("Bom.cue"), &root).unwrap(), vec![ps2.join("Bom.cue"), ps2.join("Bom.bin")]);
        fs::write(ps2.join("Multi.m3u"), "#EXTM3U\nGame.cue\nSolo.iso\n../x.iso\n").unwrap();
        assert_eq!(
            delete_targets(&ps2.join("Multi.m3u"), &root).unwrap(),
            vec![ps2.join("Multi.m3u"), ps2.join("Game.cue"), ps2.join("Game (Track 1).bin"), ps2.join("Solo.iso")]
        );
        assert_eq!(delete_targets(&wiiu, &root).unwrap(), vec![wiiu.clone()]);
        // A console's own folder, or a folder outside the ROM folder, is never removed.
        assert!(delete_targets(&ps2, &root).is_err());
        assert!(delete_targets(&wiiu, &root.join("ps2")).is_err());
        assert!(delete_targets(&wiiu, Path::new("")).is_err());
        // No climbing out with "..", and a ROM folder typed in another letter case still works on Windows
        let outside = root.with_extension("outside");
        fs::create_dir_all(&outside).unwrap();
        assert!(delete_targets(&root.join("wiiu").join("..").join("..").join(outside.file_name().unwrap()), &root).is_err());
        #[cfg(windows)]
        assert_eq!(delete_targets(&wiiu, Path::new(&root.to_string_lossy().to_uppercase())).unwrap(), vec![wiiu.clone()]);
        let _ = fs::remove_dir_all(&outside);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn recomps_join_their_game() {
        let game = |title: &str, platform: &str, path: &str| new_game(title.into(), platform, Path::new(path));
        let recomp = |id: &str, game: Option<&str>, igdb: Option<i64>, origin: Option<&str>, source: Option<&str>| recomp::Recomp {
            id: id.into(),
            dir: PathBuf::from(format!("/roms/{id}")),
            name: format!("{id} Recomp"),
            game: game.map(String::from),
            origin: origin.map(String::from),
            label: id.into(),
            source: source.map(PathBuf::from),
            igdb,
            version: String::new(),
            program: None,
        };
        let mut found = vec![
            game("Legend of Zelda, The - Ocarina of Time", "N64", "/roms/n64/oot.z64"),
            game("The Legend of Zelda Ocarina of Time", "Switch 2", "/roms/switch 2/oot.nup"),
            game("Mario Kart World", "Switch 2", "/roms/switch 2/Mario Kart World + Update 1.8.0.nup"),
            game("The Legend of Zelda Breath of the Wild", "Switch", "/roms/switch/botw.nsp"),
        ];
        // Both Ocarinas carry the remake's IGDB id; the recomp's own console decides
        let mut db = Db::default();
        for (path, id) in [("/roms/n64/oot.z64", 405460), ("/roms/switch 2/oot.nup", 405460)] {
            let mut g = game("x", "N64", path);
            g.set("info", json!({ "igdbId": id }));
            db.games.push(g);
        }
        let recomps = vec![
            recomp("longshot", Some("The Legend of Zelda: Ocarina of Time"), Some(405460), Some("Switch 2"), None),
            recomp("mkw", Some("MKW"), None, None, Some("/roms/switch 2/Mario Kart World + Update 1.8.0.nup")),
            recomp("savagewind", Some("The Legend of Zelda: Breath of the Wild"), Some(1), None, None),
            recomp("alone", Some("Some PC Port"), None, None, None),
        ];
        attach_recomps(&mut found, recomps, &db);
        let ids = |g: &Game| recomps_of(g).iter().filter_map(|r| r["id"].as_str().map(String::from)).collect::<Vec<_>>();
        assert!(ids(&found[0]).is_empty());
        assert_eq!(ids(&found[1]), ["longshot"]); // by IGDB id, on its console
        assert_eq!(ids(&found[2]), ["mkw"]); // by the dump it was built from
        assert_eq!(ids(&found[3]), ["savagewind"]); // by name
        assert_eq!((found[4].title(), found[4].platform()), ("Some PC Port", recomp::PLATFORM)); // its own game
        assert_eq!(ids(&found[4]), ["alone"]);

        // The Switch 2 Ocarina skipped (never added): Longshot joins the N64 one instead of vanishing with it
        for g in found.iter_mut() {
            g.remove("recomps");
        }
        found.truncate(4);
        skip_paths(&mut db, &["/roms/switch 2/oot.nup".to_string()]);
        attach_recomps(&mut found, vec![recomp("longshot", Some("The Legend of Zelda: Ocarina of Time"), Some(405460), Some("Switch 2"), None)], &db);
        assert_eq!(ids(&found[0]), ["longshot"]);
        assert!(ids(&found[1]).is_empty());
    }

    #[test]
    fn same_titles_get_their_console() {
        let game = |title: &str, platform: &str| new_game(title.into(), platform, Path::new(&format!("/roms/{platform}/{title}")));
        let mut games = vec![
            game("The Legend of Zelda: Twilight Princess", "GameCube"),
            game("Tetris", "Game Boy"),
            game("The Legend of Zelda: Twilight Princess", "Wii"),
            game("Tetris", "Switch"),
            game("Mario Kart Wii", "Wii"),
            game("Mario Kart Wii", "Wii"),
            game("Mario Kart Wii", "Wii"),
        ];
        // Tetris for Switch is new; the Game Boy one was already there, but RetroArch games give way first
        unique_titles(&mut games, &[3].into_iter().collect());
        let titles: Vec<&str> = games.iter().map(|g| g.title()).collect();
        assert_eq!(
            titles,
            [
                "The Legend of Zelda: Twilight Princess",
                "Tetris",
                "The Legend of Zelda: Twilight Princess (Wii)",
                "Tetris (Switch)",
                "Mario Kart Wii",
                "Mario Kart Wii (Wii)",
                "Mario Kart Wii (Wii 2)"
            ]
        );
    }

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("arcade-library-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn cue_with_accents_at_the_start_of_a_line() {
        let dir = folder("cue");
        fs::write(dir.join("Été (Track 1).bin"), "x").unwrap();
        fs::write(dir.join("a.cue"), "abcé\né★\nREM é\nfile \"Été (Track 1).bin\" BINARY\n  TRACK 01 MODE1/2352\n").unwrap();
        let mut out = Vec::new();
        disc_files(&dir.join("a.cue"), &mut out);
        assert_eq!(out, [dir.join("Été (Track 1).bin")]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn folder_links_in_a_circle_end() {
        let dir = folder("links");
        let (a, b) = (dir.join("a"), dir.join("b"));
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        fs::write(a.join("one.iso"), "1").unwrap();
        fs::write(b.join("two.iso"), "22").unwrap();
        let link = |at: PathBuf, to: &Path| {
            #[cfg(windows)]
            let made = Command::new("cmd").args(["/c", "mklink", "/J"]).arg(at).arg(to.to_string_lossy().trim_start_matches(r"\\?\")).output().unwrap().status.success();
            #[cfg(not(windows))]
            let made = std::os::unix::fs::symlink(to, at).is_ok();
            assert!(made);
        };
        link(a.join("up"), &dir); // back to the folder it is in
        link(a.join("to b"), &b); // two that lead to each other
        link(b.join("to a"), &a);
        let mut names = Vec::new();
        walk(&a, &mut |f| names.push(f.file_name().unwrap().to_string_lossy().into_owned()));
        // The linked folder's own games are found
        assert!(names.contains(&"one.iso".to_string()) && names.contains(&"two.iso".to_string()) && names.len() < 10, "{names:?}");
        assert!(path_size(&a).unwrap() < 20);
        // Only the links themselves are removed, before their folders
        for l in [a.join("up"), a.join("to b"), b.join("to a")] {
            let _ = if cfg!(windows) { fs::remove_dir(&l) } else { fs::remove_file(&l) };
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn consoles_with_their_own_folder_need_no_game_folder() {
        let dir = folder("own");
        fs::write(dir.join("Zed (USA).iso"), "x").unwrap();
        fs::write(dir.join("readme.txt"), "x").unwrap();
        let db = Db::from_value(json!({ "pathsChecked": true, "settings": { "consoles": [{ "name": "PSP", "folder": dir.to_string_lossy(), "extensions": ["iso"] }] } }));
        assert!(finds_without_root(&db, Path::new("/nowhere")));
        let mut found = Vec::new();
        scan_added(&db, Path::new(""), &mut found);
        assert_eq!(found.iter().map(|g| (g.title(), g.platform())).collect::<Vec<_>>(), [("Zed", "PSP")]);
        let _ = fs::remove_dir_all(&dir);
    }
}
