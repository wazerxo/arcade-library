// Which version of a game you have, and its updates and DLC, for the game page. What's found comes from
// file names, from files in the game folder, and from what each emulator has installed. Everything is read-only.
use crate::db::{Db, Game, GameExt};
use crate::playtime::{self, ext_of};
use crate::text::re;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

re!(HEX16, r"\[([0-9A-Fa-f]{16})\]");
re!(HEX16_BARE, r"[0-9A-Fa-f]{16}");
re!(DOTTED, r"(?i)\[v?(\d+\.\d+(?:\.\d+)*)\]|\(v(\d+\.\d+(?:\.\d+)*)\)");
re!(REVISION, r"(?i)\((Rev [0-9A-Z.]+)\)");
re!(NUMBERED, r"(?i)[\[(]v(\d+)[\])]");
re!(PLUS_UPDATE, r"(?i)\+\s*Update(?:\s+v?(\d+(?:\.\d+)*))?");
re!(PLUS_DLC, r"(?i)\+\s*(?:(\d+)\s*)?DLCs?\b");
re!(DLC_COUNT, r"(?i)[\[(+]\s*(\d+)\s*DLCs?\b");
re!(TAG_DLC, r"(?i)\(DLC\)|\[DLC\]");
re!(TAG_UPDATE, r"(?i)\(Update\)|\[(?:Update|UPD)\]");
re!(DLC_NAME, r"(?i)\bDLC\b.*$");
re!(BRACKETED, r"\s*(\[[^\]]*\]|\([^)]*\))");
re!(TITLE_VERSION, r"<title_version[^>]*>\s*(\d+)\s*<");
re!(META_ID, r"<title_id[^>]*>\s*([0-9A-Fa-f]{16})\s*<");

const PACKAGES: &[&str] = &[".nsp", ".xci", ".nsz", ".xcz", ".nup"];
const ARCHIVES: &[&str] = &[".rar", ".zip", ".7z"];
/// The emulator has it
const INSTALLED: &str = "Found";
const NOT_INSTALLED: &str = "Found in folder · Not installed";
/// There's a file, but no way to tell whether the emulator has it
const UNCHECKED: &str = "Found in folder";

/// What was found for one game.
#[derive(Default)]
struct Found {
    /// The version of the game file itself
    base: String,
    updates: Vec<Value>,
    /// The newest update's version, shown as the game's version
    newest: String,
    dlc: Vec<Value>,
    /// How many DLC there are (an archive can hold several)
    count: u64,
    /// "The file includes DLC", without saying how many
    uncounted: bool,
}
impl Found {
    fn update(&mut self, version: &str, detail: &str, status: &str, ready: bool) {
        let name = if version.is_empty() { "Update".to_string() } else { format!("Update {version}") };
        self.updates.push(json!({ "name": name.clone(), "detail": detail, "status": status, "ready": ready }));
        // An update that isn't installed doesn't change the version that runs
        if !version.is_empty() && status != NOT_INSTALLED {
            // A bare number is the update's number, not a version
            self.newest = if version.chars().all(|c| c.is_ascii_digit()) { name } else { version.to_string() };
        }
    }
    fn dlc(&mut self, name: &str, detail: &str, status: &str, ready: bool, count: u64) {
        self.dlc.push(json!({ "name": name, "detail": detail, "status": status, "ready": ready }));
        self.count += count;
    }
}

fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}
fn entries(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = fs::read_dir(dir).map(|rd| rd.flatten().map(|e| e.path()).collect()).unwrap_or_default();
    out.sort_by_key(|p| p.to_string_lossy().to_lowercase());
    out
}
fn files_under(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    for path in entries(dir) {
        if path.is_dir() {
            if depth > 0 {
                files_under(&path, depth - 1, out);
            }
        } else {
            out.push(path);
        }
    }
}
fn byte_at(path: &Path, offset: u64) -> Option<u8> {
    let mut f = fs::File::open(path).ok()?;
    f.seek(SeekFrom::Start(offset)).ok()?;
    let mut b = [0u8];
    f.read_exact(&mut b).ok()?;
    Some(b[0])
}

/// The version written in a file name: "[1.9.0]", "(v1.1)" or "(Rev 1)".
fn name_version(name: &str) -> Option<String> {
    if let Some(c) = DOTTED.captures(name) {
        return c.get(1).or_else(|| c.get(2)).map(|m| m.as_str().to_string());
    }
    REVISION.captures(name).map(|c| c[1].to_string())
}

// ---------- Switch and Switch 2 ----------
/// A Switch add-on's version: the dotted one in its name, or the update number from "[v196608]".
fn switch_version(name: &str) -> String {
    if let Some(v) = name_version(name) {
        return v;
    }
    match NUMBERED.captures(name).and_then(|c| c[1].parse::<u64>().ok()) {
        Some(0) => "1.0".into(),
        Some(n) if n >= 65536 => (n / 65536).to_string(),
        Some(n) => n.to_string(),
        None => String::new(),
    }
}

/// "…Breath of the Wild DLC Pack 1 [0100…][v196608].nsp" -> "DLC Pack 1"
fn dlc_title(name: &str, number: usize) -> String {
    let stem = Path::new(name).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let clean = BRACKETED.replace_all(&stem, "").trim().to_string();
    if let Some(m) = DLC_NAME.find(&clean).filter(|m| m.as_str().len() > 3) {
        return m.as_str().to_string();
    }
    match clean.rsplit_once(" - ") {
        Some((_, last)) if !last.trim().is_empty() => last.trim().to_string(),
        _ => format!("DLC {number}"),
    }
}

/// What one Switch emulator has: the content it installed, or for Ryujinx the files it was given.
#[derive(Default)]
struct SwitchData {
    /// Names (without extension) of the NCA files installed to its NAND or SD card
    ncas: HashSet<String>,
    /// Folders it loads updates and DLC from without installing them
    folders: Vec<String>,
    /// Ryujinx: the update and DLC files added to its games
    files: Option<HashSet<String>>,
}

fn path_key(path: &str) -> String {
    path.replace('\\', "/").trim_end_matches('/').to_lowercase()
}

/// The data of the emulator at this path (portable folder first); None when it has none to read.
fn switch_data(exe: &Path, app_data: &Path) -> Option<SwitchData> {
    let name = exe.file_stem()?.to_string_lossy().to_lowercase();
    let beside = exe.parent()?;
    let mut data = SwitchData::default();
    if name.contains("ryujinx") {
        let linux = crate::playtime::linux_dirs("config", "Ryujinx", "io.github.ryubing.Ryujinx");
        let dir = [Some(beside.join("portable")), Some(app_data.join("Ryujinx"))].into_iter().chain(linux).flatten().find(|d| d.is_dir())?;
        let mut files = HashSet::new();
        for game in entries(&dir.join("games")) {
            let read = |file: &str| fs::read_to_string(game.join(file)).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
            if let Some(p) = read("updates.json").as_ref().and_then(|u| u["selected"].as_str()) {
                files.insert(path_key(p));
            }
            for d in read("dlc.json").as_ref().and_then(Value::as_array).into_iter().flatten() {
                if let Some(p) = d["path"].as_str().or_else(|| d["container_path"].as_str()) {
                    files.insert(path_key(p));
                }
            }
        }
        data.files = Some(files);
        return Some(data);
    }
    // Eden and the other yuzu-based emulators. A versioned file name ("Eden-Windows-v0.0.2") still uses the
    // emulator's own folder ("eden").
    const FAMILY: [&str; 8] = ["eden", "citron", "sudachi", "suyu", "torzu", "yuzu", "fritchii", "lichii"];
    let name = FAMILY.iter().find(|f| name.contains(*f)).map(|f| f.to_string()).unwrap_or(name);
    let dir = [beside.join("user"), app_data.join(&name)].into_iter().find(|d| d.is_dir())?;
    // qt-config.ini is in the data folder's config (Windows, portable), or on Linux in ~/.config/<name>
    let linux_config = crate::playtime::linux_dirs("config", &name, "").into_iter().flatten().map(|d| d.join("qt-config.ini"));
    let config = [dir.join("config").join("qt-config.ini")].into_iter().chain(linux_config).find_map(|f| fs::read_to_string(f).ok()).unwrap_or_default();
    // Qt writes a backslash in a value as two
    let value = |v: &str| v.trim().trim_matches('"').replace("\\\\", "\\");
    let setting = |key: &str| -> Option<PathBuf> {
        config.lines().find_map(|l| l.strip_prefix(key)?.strip_prefix('=')).map(value).filter(|v| !v.is_empty()).map(PathBuf::from)
    };
    let nand = setting("nand_directory").unwrap_or_else(|| dir.join("nand"));
    let sd = setting("sdmc_directory").unwrap_or_else(|| dir.join("sdmc"));
    let mut registered = Vec::new();
    for folder in [nand.join("user").join("Contents"), sd.join("Nintendo").join("Contents")] {
        for entry in entries(&folder.join("registered")) {
            if ext_of(&entry) == ".nca" {
                registered.push(entry);
            } else {
                registered.extend(entries(&entry));
            }
        }
    }
    data.ncas = registered.iter().filter_map(|p| file_name(p).split('.').next().map(str::to_lowercase)).collect();
    data.folders = config
        .lines()
        .filter(|l| l.starts_with("Paths\\external_content_dirs\\"))
        .filter_map(|l| l.split_once("\\path=").map(|(_, p)| path_key(&value(p))))
        .filter(|p| !p.is_empty())
        .collect();
    Some(data)
}

/// The files listed in a PFS0 (NSP) or HFS0 (XCI partition) table: (name, where it starts).
fn table(file: &mut fs::File, at: u64) -> Option<Vec<(String, u64)>> {
    let mut read = |at: u64, len: usize| -> Option<Vec<u8>> {
        let mut b = vec![0u8; len];
        file.seek(SeekFrom::Start(at)).ok()?;
        file.read_exact(&mut b).ok()?;
        Some(b)
    };
    let head = read(at, 16)?;
    let size = match &head[..4] {
        b"PFS0" => 0x18,
        b"HFS0" => 0x40,
        _ => return None,
    };
    let count = u32::from_le_bytes(head[4..8].try_into().ok()?) as usize;
    let names = u32::from_le_bytes(head[8..12].try_into().ok()?) as usize;
    if count > 4096 || names > 0x100000 {
        return None;
    }
    let body = read(at.checked_add(16)?, count * size + names)?;
    let data = at.checked_add(16)?.checked_add(body.len() as u64)?;
    (0..count)
        .map(|i| {
            let e = i * size;
            let offset = u64::from_le_bytes(body.get(e..e + 8)?.try_into().ok()?);
            let name = u32::from_le_bytes(body.get(e + 16..e + 20)?.try_into().ok()?) as usize;
            let name = body.get((count * size).checked_add(name)?..)?.split(|&c| c == 0).next()?;
            Some((String::from_utf8_lossy(name).to_lowercase(), data.checked_add(offset)?))
        })
        .collect()
}

/// The IDs of a package's "meta" files, one for each title inside. Emulators keep these names when they
/// install a package, and the list of files isn't encrypted.
fn package_ids(path: &Path) -> Vec<String> {
    let read = || -> Option<Vec<(String, u64)>> {
        let mut file = fs::File::open(path).ok()?;
        if let Some(list) = table(&mut file, 0) {
            return Some(list);
        }
        let mut head = [0u8; 0x40];
        file.seek(SeekFrom::Start(0x100)).ok()?;
        file.read_exact(&mut head).ok()?;
        if &head[..4] != b"HEAD" {
            return None;
        }
        let root = u64::from_le_bytes(head[0x30..0x38].try_into().ok()?);
        let secure = table(&mut file, root)?.into_iter().find(|(name, _)| name == "secure")?.1;
        table(&mut file, secure)
    };
    let list = read().unwrap_or_default();
    list.iter().filter_map(|(n, _)| n.strip_suffix(".cnmt.nca").or_else(|| n.strip_suffix(".cnmt.ncz")).map(String::from)).collect()
}

/// Whether any of these emulators has this file's content; None when that can't be told.
fn installed(emulators: &[SwitchData], file: &Path) -> Option<bool> {
    let key = path_key(&file.to_string_lossy());
    let mut ids = None;
    let mut answer = None;
    for e in emulators {
        let has = if let Some(files) = &e.files {
            Some(files.contains(&key))
        } else if e.folders.iter().any(|f| key.starts_with(&format!("{f}/"))) {
            Some(true)
        } else {
            let ids = ids.get_or_insert_with(|| package_ids(file));
            (!ids.is_empty()).then(|| ids.iter().all(|i| e.ncas.contains(i)))
        };
        if has == Some(true) {
            return has;
        }
        answer = answer.or(has);
    }
    answer
}

fn status_of(installed: Option<bool>) -> &'static str {
    match installed {
        Some(true) => INSTALLED,
        Some(false) => NOT_INSTALLED,
        None => UNCHECKED,
    }
}

/// Updates and DLC are matched by title ID: an update's ID is the game's with 800 at the end, and DLC IDs
/// follow 0x1000 after the game's. Files tagged "(DLC)" or "(Update)" in the game's own folder count too.
/// Whether `a` is `b` (with `same`) or inside it, by path_key (no letter case, either slash).
fn under(a: &Path, b: &Path, same: bool) -> bool {
    let (a, b) = (path_key(&a.to_string_lossy()), path_key(&b.to_string_lossy()));
    (same && a == b) || a.starts_with(&format!("{b}/"))
}
fn switch(game: &Game, root: &str, emulator: &str, data: &[SwitchData], found: &mut Found) {
    let path = Path::new(game.path().unwrap_or(""));
    let name = file_name(path);
    if let Some(c) = PLUS_UPDATE.captures(&name) {
        let version = c.get(1).map(|m| m.as_str()).unwrap_or("");
        found.update(version, "Included in the file", "Included", true);
    }
    if let Some(c) = PLUS_DLC.captures(&name) {
        match c.get(1).and_then(|m| m.as_str().parse::<u64>().ok()) {
            Some(n) => found.dlc("Included DLC", &name, "Included", true, n),
            None => {
                found.dlc("DLC", &name, "Included", true, 1);
                found.uncounted = true;
            }
        }
    }
    found.base = if PLUS_UPDATE.is_match(&name) { String::new() } else { name_version(&name).unwrap_or_else(|| "1.0".into()) };

    let id = playtime::game_id(game).or_else(|| HEX16.captures(&name).map(|c| c[1].to_string()));
    let base = id.and_then(|i| u64::from_str_radix(&i, 16).ok()).map(|i| i & !0xFFF);
    let console_dir = Path::new(root).join(if game.platform() == "Switch" { "switch" } else { "switch 2" });
    let mut files = Vec::new();
    if !root.is_empty() {
        files_under(&console_dir, 4, &mut files);
    }
    // The game's own folder, when it has one (and it isn't already searched)
    // Compared without letter case: a ROM folder typed in other capitals is the same folder on Windows
    let own = path.parent().filter(|d| path_key(&d.to_string_lossy()) != path_key(&console_dir.to_string_lossy()) && !d.as_os_str().is_empty() && d.parent().is_some());
    if let Some(dir) = own.filter(|d| !under(d, &console_dir, false)) {
        files_under(dir, 1, &mut files);
    }

    // (version number, file)
    let mut updates: Vec<(u64, PathBuf)> = Vec::new();
    // DLC title ID or file name -> (file, whether it's installed)
    let mut dlc: BTreeMap<String, (PathBuf, Option<bool>)> = BTreeMap::new();
    // Of two copies of a DLC, the installed one is shown
    let add = |dlc: &mut BTreeMap<String, (PathBuf, Option<bool>)>, key: String, file: PathBuf| {
        if dlc.get(&key).is_none_or(|(_, has)| *has != Some(true)) {
            let has = installed(data, &file);
            dlc.insert(key, (file, has));
        }
    };
    let mut archives: Vec<(PathBuf, u64)> = Vec::new();
    for file in files {
        if under(&file, path, true) {
            continue;
        }
        let ext = ext_of(&file);
        let archive = ARCHIVES.contains(&ext.as_str());
        if !archive && !PACKAGES.contains(&ext.as_str()) {
            continue;
        }
        let n = file_name(&file);
        let ids: Vec<u64> = HEX16.captures_iter(&n).filter_map(|c| u64::from_str_radix(&c[1], 16).ok()).collect();
        let number = NUMBERED.captures(&n).and_then(|c| c[1].parse::<u64>().ok()).unwrap_or(0);
        let beside = own.is_some_and(|d| under(&file, d, false));
        let mine = base.is_some_and(|b| ids.iter().any(|i| i & !0xFFF == b || i & !0xFFF == b.wrapping_add(0x1000)));
        if archive {
            // What's inside an archive can't be read; its name can say how many DLC it holds
            if mine || (beside && TAG_DLC.is_match(&n)) {
                match DLC_COUNT.captures(&n).and_then(|c| c[1].parse::<u64>().ok()) {
                    Some(count) => archives.push((file, count)),
                    None if TAG_DLC.is_match(&n) || ids.iter().any(|i| base.is_some_and(|b| i & !0xFFF == b.wrapping_add(0x1000))) => archives.push((file, 1)),
                    None => {}
                }
            }
            continue;
        }
        let matched = base.and_then(|b| ids.iter().copied().find(|&i| i == b.wrapping_add(0x800) || i & !0xFFF == b.wrapping_add(0x1000)));
        match matched {
            Some(i) if Some(i) == base.map(|b| b.wrapping_add(0x800)) => updates.push((number, file)),
            Some(i) => add(&mut dlc, format!("{i:016X}"), file),
            None if beside && TAG_DLC.is_match(&n) => add(&mut dlc, n.to_lowercase(), file),
            None if beside && TAG_UPDATE.is_match(&n) => updates.push((number, file)),
            None => {}
        }
    }
    // The update that's installed, then a newer one that's waiting in the folder
    updates.sort_by_key(|(v, _)| *v);
    let updates: Vec<(u64, PathBuf, Option<bool>)> = updates.into_iter().map(|(v, f)| {
        let has = installed(data, &f);
        (v, f, has)
    }).collect();
    let current = updates.iter().rev().find(|u| u.2 == Some(true));
    let newer = updates.last().filter(|n| current.is_none_or(|c| n.0 > c.0));
    for (_, file, has) in current.into_iter().chain(newer) {
        let n = file_name(file);
        found.update(&switch_version(&n), &n, status_of(*has), *has == Some(true));
    }
    let have_files = !dlc.is_empty();
    for (i, (file, has)) in dlc.values().enumerate() {
        let n = file_name(file);
        found.dlc(&dlc_title(&n, i + 1), &n, status_of(*has), *has == Some(true), 1);
    }
    // An archive of DLC that are also there unpacked isn't counted twice
    if !have_files {
        for (file, count) in archives {
            let name = if count == 1 { "1 DLC in an archive".to_string() } else { format!("{count} DLC in an archive") };
            found.dlc(&name, &format!("{} · extract it, then install it in {emulator}", file_name(&file)), "Not extracted", false, count);
        }
    }
}

// ---------- Wii U (Cemu) ----------
fn meta(dir: &Path) -> Option<(Option<String>, u64)> {
    let xml = fs::read_to_string(dir.join("meta").join("meta.xml")).ok()?;
    let id = META_ID.captures(&xml).map(|c| c[1].to_lowercase());
    Some((id, TITLE_VERSION.captures(&xml).and_then(|c| c[1].parse().ok()).unwrap_or(0)))
}
fn wiiu(game: &Game, root: &str, mlc: &[PathBuf], found: &mut Found) {
    let path = Path::new(game.path().unwrap_or(""));
    let own = meta(path);
    found.base = match &own {
        Some((_, v)) if *v > 0 => format!("v{v}"),
        _ => name_version(&file_name(path)).unwrap_or_else(|| "1.0".into()),
    };
    let id = own.and_then(|(id, _)| id).or_else(|| HEX16.captures(&file_name(path)).map(|c| c[1].to_lowercase()));
    let Some(id) = id else { return };
    let low = &id[8..];
    for dir in mlc {
        let titles = dir.join("usr").join("title");
        let update = titles.join("0005000e").join(low);
        if update.is_dir() && found.updates.is_empty() {
            let version = meta(&update).map(|(_, v)| format!("v{v}")).unwrap_or_default();
            found.update(&version, "Cemu · title 0005000E", INSTALLED, true);
        }
        if titles.join("0005000c").join(low).is_dir() && found.dlc.is_empty() {
            found.dlc("DLC", "Cemu · title 0005000C", INSTALLED, true, 1);
            found.uncounted = true;
        }
    }
    // Update and DLC folders kept in the game folder
    if root.is_empty() {
        return;
    }
    for dir in entries(&Path::new(root).join("wiiu")).into_iter().filter(|d| d.is_dir() && d != path) {
        let name = file_name(&dir);
        let other = meta(&dir);
        let other_id = other.as_ref().and_then(|(id, _)| id.clone()).or_else(|| HEX16_BARE.find(&name).map(|m| m.as_str().to_lowercase()));
        let Some(other_id) = other_id.filter(|o| o.ends_with(low)) else { continue };
        if other_id.starts_with("0005000e") && found.updates.is_empty() {
            let version = other.map(|(_, v)| format!("v{v}")).unwrap_or_default();
            found.update(&version, &name, status_of((!mlc.is_empty()).then_some(false)), false);
        } else if other_id.starts_with("0005000c") && found.dlc.is_empty() {
            found.dlc("DLC", &name, status_of((!mlc.is_empty()).then_some(false)), false, 1);
            found.uncounted = true;
        }
    }
}

// ---------- 3DS (Azahar) ----------
/// The title version in a TMD file, e.g. "1.4.0".
fn tmd_version(file: &Path) -> Option<String> {
    let b = fs::read(file).ok()?;
    let signature = match u32::from_be_bytes(b.get(..4)?.try_into().ok()?) {
        0x10000 | 0x10003 => 0x200 + 0x3C,
        0x10001 | 0x10004 => 0x100 + 0x3C,
        0x10002 | 0x10005 => 0x3C + 0x40,
        _ => return None,
    };
    let at = 4 + signature + 0x9C;
    let v = u16::from_be_bytes(b.get(at..at + 2)?.try_into().ok()?);
    Some(format!("{}.{}.{}", v >> 10, (v >> 4) & 0x3F, v & 0xF))
}
fn n3ds(game: &Game, users: &[PathBuf], found: &mut Found) {
    let path = Path::new(game.path().unwrap_or(""));
    found.base = name_version(&file_name(path)).unwrap_or_else(|| "1.0".into());
    let Some(id) = playtime::game_id(game).filter(|i| i.len() == 16) else { return };
    let low = id[8..].to_lowercase();
    for user in users {
        for a in entries(&user.join("sdmc").join("Nintendo 3DS")) {
            for b in entries(&a) {
                let titles = b.join("title");
                let update = titles.join("0004000e").join(&low).join("content");
                if update.is_dir() && found.updates.is_empty() {
                    let version = entries(&update).iter().filter(|f| ext_of(f) == ".tmd").filter_map(|f| tmd_version(f)).next_back().unwrap_or_default();
                    found.update(&version, "Azahar · title 0004000E", INSTALLED, true);
                }
                if titles.join("0004008c").join(&low).is_dir() && found.dlc.is_empty() {
                    found.dlc("DLC", "Azahar · title 0004008C", INSTALLED, true, 1);
                    found.uncounted = true;
                }
            }
        }
    }
}

// ---------- PS3 (RPCS3) ----------
/// RPCS3's games.yml says where each game it knows is stored, which identifies disc images.
fn rpcs3_id(rpcs3: &Path, game: &Path) -> Option<String> {
    let key = |p: &str| p.replace('\\', "/").trim_end_matches('/').to_lowercase();
    let wanted = key(&game.to_string_lossy());
    [rpcs3.join("config").join("games.yml"), rpcs3.join("games.yml")].iter().find_map(|file| {
        fs::read_to_string(file).ok()?.lines().find_map(|l| {
            let (id, path) = l.split_once(": ")?;
            (key(path.trim().trim_matches('"')) == wanted).then(|| id.trim().trim_matches('"').to_uppercase())
        })
    })
}
fn ps3(game: &Game, rpcs3: &[PathBuf], found: &mut Found) {
    let path = Path::new(game.path().unwrap_or(""));
    let sfo = crate::library::sfo_values(path);
    found.base = ps3_version(&sfo).or_else(|| name_version(&file_name(path))).unwrap_or_else(|| "1.0".into());
    for dir in rpcs3 {
        ps3_in(dir, path, &sfo, found);
    }
}
fn ps3_version(m: &std::collections::HashMap<String, String>) -> Option<String> {
    m.get("APP_VER").or_else(|| m.get("VERSION")).filter(|v| !v.is_empty()).cloned()
}
/// What one RPCS3 has of a game. A second one with the same update or DLC adds nothing.
fn ps3_in(rpcs3: &Path, path: &Path, sfo: &std::collections::HashMap<String, String>, found: &mut Found) {
    let Some(id) = sfo.get("TITLE_ID").cloned().filter(|i| !i.is_empty()).or_else(|| rpcs3_id(rpcs3, path)) else { return };
    let hdd = rpcs3.join("dev_hdd0");
    let installed = hdd.join("game").join(&id);
    if installed.is_dir() && !path.starts_with(&installed) {
        if let Some(v) = ps3_version(&crate::library::sfo_values(&installed)).filter(|v| *v != found.base && found.updates.is_empty()) {
            found.update(&v, &format!("RPCS3 · dev_hdd0/game/{id}"), INSTALLED, true);
        }
    }
    // Each DLC comes with a licence file named after it
    let mut licences: BTreeMap<String, String> = BTreeMap::new();
    for user in entries(&hdd.join("home")) {
        for file in entries(&user.join("exdata")) {
            let name = file_name(&file);
            if matches!(ext_of(&file).as_str(), ".rap" | ".edat") && name.to_uppercase().contains(&id.to_uppercase()) {
                let stem = file.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
                licences.insert(stem, name);
            }
        }
    }
    for (stem, name) in &licences {
        if found.dlc.iter().any(|d| d["detail"] == name.as_str()) {
            continue;
        }
        let label = stem.rsplit('-').next().unwrap_or(stem);
        found.dlc(label, name, INSTALLED, true, 1);
    }
}

// ---------- Xbox 360 (Xenia) ----------
/// The title ID of a game: from a "Games on Demand" folder, the default.xex header, or the file name.
fn x360_id(path: &Path) -> Option<String> {
    let name = file_name(path);
    if path.parent().is_some_and(|p| file_name(p) == "00007000") {
        return path.ancestors().nth(2).map(|d| file_name(d).to_uppercase()).filter(|i| i.len() == 8);
    }
    if ext_of(path) != ".xex" {
        return None;
    }
    let mut head = vec![0u8; 0x10000];
    let mut f = fs::File::open(path).ok()?;
    let mut len = 0;
    while len < head.len() {
        match f.read(&mut head[len..]) {
            Ok(0) | Err(_) => break,
            Ok(n) => len += n,
        }
    }
    let b = &head[..len];
    let u32_at = |o: usize| b.get(o..o.checked_add(4)?).map(|x| u32::from_be_bytes(x.try_into().unwrap()));
    if b.get(..4) != Some(b"XEX2") || name.is_empty() {
        return None;
    }
    // Optional headers: (ID, value). 0x00040006 points to the execution info, which holds the title ID.
    for i in 0..u32_at(0x14)?.min(64) as usize {
        if u32_at(0x18 + i * 8)? == 0x0004_0006 {
            let at = u32_at(0x1C + i * 8)? as usize;
            return u32_at(at.checked_add(12)?).map(|id| format!("{id:08X}"));
        }
    }
    None
}
/// A downloaded package's own display name (UTF-16 in its header).
fn package_name(file: &Path) -> Option<String> {
    let mut f = fs::File::open(file).ok()?;
    let mut magic = [0u8; 4];
    f.read_exact(&mut magic).ok()?;
    if !matches!(&magic, b"CON " | b"LIVE" | b"PIRS") {
        return None;
    }
    f.seek(SeekFrom::Start(0x411)).ok()?;
    let mut raw = [0u8; 0x100];
    f.read_exact(&mut raw).ok()?;
    let units: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).take_while(|&u| u != 0).collect();
    Some(String::from_utf16_lossy(&units).trim().to_string()).filter(|n| !n.is_empty())
}
fn x360(game: &Game, content: &[PathBuf], found: &mut Found) {
    let path = Path::new(game.path().unwrap_or(""));
    found.base = name_version(&file_name(path)).unwrap_or_else(|| "1.0".into());
    let Some(id) = x360_id(path) else { return };
    let mut dlc: BTreeMap<String, PathBuf> = BTreeMap::new();
    for root in content {
        // content/<title>/<type> and content/<profile>/<title>/<type>
        let mut titles = vec![root.join(&id)];
        titles.extend(entries(root).into_iter().map(|profile| profile.join(&id)));
        for title in titles {
            for package in entries(&title.join("00000002")) {
                dlc.insert(file_name(&package), package);
            }
            if !entries(&title.join("000B0000")).is_empty() && found.updates.is_empty() {
                found.update("", "Xenia · title update", INSTALLED, true);
            }
        }
    }
    for (i, (name, package)) in dlc.iter().enumerate() {
        let label = package_name(package).unwrap_or_else(|| format!("DLC {}", i + 1));
        found.dlc(&label, name, INSTALLED, true, 1);
    }
}

// ---------- Disc and cartridge consoles ----------
/// GameCube, Wii and DS games carry their revision number in their header.
fn header_version(game: &Game) -> Option<String> {
    let path = Path::new(game.path()?);
    let offset = match (game.platform(), ext_of(path).as_str()) {
        ("DS", ".nds" | ".srl" | ".dsi") => 0x1E,
        ("GameCube" | "Wii" | "GameCube / Wii", ".iso" | ".gcm") => 7,
        ("GameCube" | "Wii" | "GameCube / Wii", ".ciso") => 0x8007,
        ("GameCube" | "Wii" | "GameCube / Wii", ".rvz") => 0x5F,
        ("GameCube" | "Wii" | "GameCube / Wii", ".wbfs") => 0x207,
        _ => return None,
    };
    byte_at(path, offset).filter(|&v| v < 100).map(|v| format!("1.{v}"))
}
fn wii_dlc(game: &Game, dolphin: &[PathBuf], found: &mut Found) {
    let Some(id) = playtime::game_id(game).filter(|i| i.len() == 6) else { return };
    // A game's DLC title is named after the first letters of its disc ID, in hex, the first one in lower case
    // ("SZA" is DLC title 735a41…); the upper-case form is accepted too
    let hex = |b: &[u8]| b.iter().map(|b| format!("{b:02x}")).collect::<String>();
    let Some(first) = id.bytes().next() else { return };
    let rest = hex(&id.as_bytes()[1..3]);
    let prefixes = [format!("{}{rest}", hex(&[first.to_ascii_lowercase()])), format!("{}{rest}", hex(&[first.to_ascii_uppercase()]))];
    for user in dolphin {
        for dir in entries(&user.join("Wii").join("title").join("00010005")) {
            let name = file_name(&dir).to_lowercase();
            if prefixes.iter().any(|p| name.starts_with(p)) && !entries(&dir.join("content")).is_empty() && found.dlc.is_empty() {
                found.dlc("DLC", "Dolphin · title 00010005", INSTALLED, true, 1);
                found.uncounted = true;
            }
        }
    }
}

/// Everything the game page shows about a game's version, updates and DLC. Takes copies of the settings, so
/// the library isn't locked while folders are read.
pub fn find(game: &Game, root: &str, emulators: &Map<String, Value>, app_data: &Path, documents: Option<&Path>) -> Value {
    // The folders of all a console's emulators: one None when it has none, as the per-user folders still count
    let exe_dirs = |keys: &[&str]| -> Vec<Option<PathBuf>> {
        let dirs: Vec<Option<PathBuf>> = keys.iter().flat_map(|k| crate::launchers::paths(emulators, k)).map(|e| Path::new(e).parent().map(Path::to_path_buf)).collect();
        if dirs.is_empty() { vec![None] } else { dirs }
    };
    let existing = |list: Vec<PathBuf>| playtime::existing_dirs(list.into_iter().map(Some));
    let platform = game.platform();
    let mut found = Found::default();
    let mut has_dlc = true;
    let mut note = String::new();
    match platform {
        "Switch" | "Switch 2" => {
            let exes = crate::launchers::paths(emulators, platform);
            let emulator = exes.first().map(|e| crate::library::emulator_name(e)).filter(|n| !n.is_empty()).unwrap_or_else(|| "your emulator".into());
            let data: Vec<SwitchData> = exes.iter().filter_map(|e| switch_data(Path::new(e), app_data)).collect();
            switch(game, root, &emulator, &data, &mut found);
            let any = |status: &str| found.updates.iter().chain(&found.dlc).any(|r| r["status"] == status);
            if any(NOT_INSTALLED) {
                note = format!("“Not installed” means you have the file but {emulator} doesn't have it yet. Install it in {emulator} for the game to use it.");
            } else if any(UNCHECKED) {
                note = format!("Arcade can't check whether {emulator} has these installed.");
            }
        }
        "Wii U" => {
            let mlc = exe_dirs(&["Wii U"]).into_iter().flat_map(|e| playtime::existing_dirs(playtime::cemu_mlc_dirs(&playtime::cemu_dirs(e, app_data)))).collect();
            wiiu(game, root, &existing(mlc), &mut found);
        }
        "3DS" => {
            n3ds(game, &existing(exe_dirs(&["3DS"]).into_iter().flat_map(|e| playtime::azahar_dirs(e, app_data)).collect()), &mut found);
        }
        "PS3" => ps3(game, &playtime::existing_dirs(exe_dirs(&["PS3"]).into_iter().chain(playtime::linux_dirs("config", "rpcs3", "net.rpcs3.RPCS3"))), &mut found),
        // The recomp's own version, as Recomp Launcher installed it; DLC is set up in the launcher
        crate::recomp::PLATFORM => {
            found.base = game.get("recomps").and_then(|r| r[0]["version"].as_str()).filter(|v| !v.is_empty()).unwrap_or("1.0").trim_start_matches('v').to_string();
            has_dlc = false;
        }
        "Xbox 360" => {
            let dirs = exe_dirs(&["Xbox 360"]).into_iter().map(|d| d.map(|d| d.join("content"))).chain([documents.map(|d| d.join("Xenia").join("content"))]);
            x360(game, &playtime::existing_dirs(dirs), &mut found);
            if game.path().is_some_and(|p| x360_id(Path::new(p)).is_none()) {
                note = "Arcade can't read this file's title ID, so it can't check Xenia for updates or DLC.".into();
            }
        }
        _ => {
            let name = game.path().map(|p| file_name(Path::new(p))).unwrap_or_default();
            found.base = name_version(&name).or_else(|| header_version(game)).unwrap_or_else(|| "1.0".into());
            has_dlc = platform == "Wii" || platform == "GameCube / Wii";
            if has_dlc {
                let dirs = exe_dirs(&["Wii", "GameCube"]).into_iter().flat_map(|e| playtime::dolphin_dirs(e, app_data, documents)).collect();
                wii_dlc(game, &existing(dirs), &mut found);
            }
        }
    }
    let version = [&found.newest, &found.base].into_iter().find(|v| !v.is_empty()).cloned().unwrap_or_else(|| "1.0".into());
    json!({
        "version": version, "base": found.base, "updates": found.updates, "dlc": found.dlc,
        "count": found.count, "uncounted": found.uncounted, "hasDlc": has_dlc, "note": note,
    })
}

/// find() for a game in the library, by title.
pub fn for_title(db: &Db, title: &str) -> Option<(Game, String, Map<String, Value>)> {
    Some((db.game(title)?.clone(), db.rom_root(), crate::launchers::by_console(db)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game(platform: &str, path: &Path) -> Game {
        let mut g = Map::new();
        g.set("title", "Test");
        g.set("platform", platform);
        g.set("path", path.to_string_lossy().into_owned());
        g
    }
    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("arcade-addons-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn touch(file: PathBuf) -> PathBuf {
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, b"x").unwrap();
        file
    }

    #[test]
    fn switch_update_and_dlc_by_title_id() {
        let root = folder("switch");
        let base = touch(root.join("switch").join("Zelda [01007EF00011E000][US][v0].nsp"));
        let extras = root.join("switch").join("updates and dlcs").join("Pack");
        touch(extras.join("Zelda [01007EF00011E800][v1114112][1.9.0].nsp"));
        touch(extras.join("Zelda - Zelda DLC Pack 1 [01007EF00011F001][v196608].nsp"));
        touch(extras.join("Zelda - Zelda DLC Pack 2 [01007EF00011F002][v196608].nsp"));
        // Another game's DLC, and an archive of the same DLC, aren't counted
        touch(extras.join("Other DLC [0100C2500FC21001][v0].nsp"));
        touch(root.join("switch").join("updates and dlcs").join("Zelda [01007EF00011E000][2 DLCs].rar"));
        let a = find(&game("Switch", &base), &root.to_string_lossy(), &Map::new(), &root, None);
        assert_eq!(a["version"], "1.9.0");
        assert_eq!(a["base"], "1.0");
        assert_eq!(a["count"], 2);
        assert_eq!(a["dlc"][0]["name"], "DLC Pack 1");
        assert_eq!(a["dlc"][1]["name"], "DLC Pack 2");
        let _ = fs::remove_dir_all(&root);
    }

    /// A package holding one meta file with this ID.
    fn nsp(file: PathBuf, id: &str) {
        let name = format!("{id}.cnmt.nca\0");
        let mut b = b"PFS0".to_vec();
        b.extend(1u32.to_le_bytes());
        b.extend((name.len() as u32).to_le_bytes());
        b.extend([0u8; 4 + 0x18]);
        b.extend(name.as_bytes());
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, b).unwrap();
    }

    #[test]
    fn switch_installed_or_only_in_folder() {
        let root = folder("nand");
        let base = touch(root.join("switch").join("Zelda [01007EF00011E000][v0].nsp"));
        let extras = root.join("switch").join("extras");
        nsp(extras.join("Zelda [01007EF00011E800][v65536][1.1.0].nsp"), "aa");
        nsp(extras.join("Zelda [01007EF00011E800][v131072][1.2.0].nsp"), "bb");
        nsp(extras.join("Zelda DLC Pack 1 [01007EF00011F001][v0].nsp"), "cc");
        nsp(extras.join("Zelda DLC Pack 2 [01007EF00011F002][v0].nsp"), "dd");
        let registered = root.join("eden").join("user").join("nand").join("user").join("Contents").join("registered");
        touch(registered.join("00000001").join("aa.cnmt.nca"));
        touch(registered.join("00000002").join("cc.cnmt.nca"));
        let exe = root.join("eden").join("eden.exe").to_string_lossy().into_owned();
        let emulators = Map::from_iter([("Switch".to_string(), Value::from(exe))]);
        let a = find(&game("Switch", &base), &root.to_string_lossy(), &emulators, &root, None);
        // The installed update gives the version; the newer one is only in the folder
        assert_eq!(a["version"], "1.1.0");
        assert_eq!(a["updates"][0]["status"], INSTALLED);
        assert_eq!(a["updates"][1]["status"], NOT_INSTALLED);
        assert_eq!(a["dlc"][0]["status"], INSTALLED);
        assert_eq!(a["dlc"][1]["status"], NOT_INSTALLED);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn switch_archive_and_names() {
        let root = folder("archive");
        let base = touch(root.join("switch").join("Splatoon 3 [0100C2500FC20000][v0][Base].xci"));
        touch(root.join("switch").join("updates and dlcs").join("Splatoon 3 [0100C2500FC20000][4 DLCs].rar.rar"));
        let a = find(&game("Switch", &base), &root.to_string_lossy(), &Map::new(), &root, None);
        assert_eq!(a["count"], 4);
        let two = touch(root.join("switch 2").join("Donkey Kong Bananza + Update 3.2.0 + DLC.nup"));
        let a = find(&game("Switch 2", &two), &root.to_string_lossy(), &Map::new(), &root, None);
        assert_eq!(a["version"], "3.2.0");
        assert_eq!(a["uncounted"], true);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn emulator_installs() {
        let root = folder("installs");
        let wiiu = root.join("wiiu").join("Kart [000500001010ec00]");
        fs::create_dir_all(&wiiu).unwrap();
        let cemu = root.join("cemu");
        let update = cemu.join("mlc01").join("usr").join("title").join("0005000e").join("1010ec00").join("meta");
        fs::create_dir_all(&update).unwrap();
        fs::write(update.join("meta.xml"), r#"<menu><title_version type="unsignedInt" length="4">64</title_version></menu>"#).unwrap();
        // Cemu second on the list: the first one has nothing
        let emulators = Map::from_iter([("Wii U".to_string(), serde_json::json!([root.join("other").join("x.exe"), cemu.join("Cemu.exe")]))]);
        let a = find(&game("Wii U", &wiiu), &root.to_string_lossy(), &emulators, &root, None);
        assert_eq!(a["version"], "v64");
        let retro = touch(root.join("snes").join("Game (USA) (Rev 1).sfc"));
        let a = find(&game("Super Nintendo", &retro), "", &Map::new(), &root, None);
        assert_eq!(a["version"], "Rev 1");
        assert_eq!(a["hasDlc"], false);
        let _ = fs::remove_dir_all(&root);
    }
}
