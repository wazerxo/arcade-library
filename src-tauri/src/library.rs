// Scanning the ROM folders, launching games and timing how long they run.
use crate::db::{iso, iso_now, Db, Game, GameExt};
use crate::playtime::{self, ext_of};
use crate::text::re;
use crate::AppState;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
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

/// The title and title ID in a PS3 game's PARAM.SFO (a small key/value table).
pub fn param_sfo(dir: &Path) -> Option<(String, String)> {
    let file = [dir.join("PS3_GAME").join("PARAM.SFO"), dir.join("PARAM.SFO")].into_iter().find(|p| p.is_file())?;
    let b = fs::read(file).ok()?;
    let u32_at = |o: usize| b.get(o..o + 4).map(|x| u32::from_le_bytes(x.try_into().unwrap()) as usize);
    let u16_at = |o: usize| b.get(o..o + 2).map(|x| u16::from_le_bytes(x.try_into().unwrap()) as usize);
    if b.get(..4) != Some(b"\0PSF") {
        return None;
    }
    let (keys, data, count) = (u32_at(0x08)?, u32_at(0x0C)?, u32_at(0x10)?);
    let (mut title, mut id) = (String::new(), String::new());
    for i in 0..count.min(64) {
        let e = 0x14 + i * 16;
        let (key_off, len, data_off) = (u16_at(e)?, u32_at(e + 4)?, u32_at(e + 12)?);
        let key_start = keys + key_off;
        let key_end = b[key_start..].iter().position(|&c| c == 0).map(|n| key_start + n)?;
        let value = b.get(data + data_off..data + data_off + len)?;
        let text = String::from_utf8_lossy(value).trim_end_matches('\0').trim().to_string();
        match &b[key_start..key_end] {
            b"TITLE" => title = text,
            b"TITLE_ID" => id = text,
            _ => {}
        }
    }
    (!title.is_empty()).then_some((title, id))
}

fn sorted_entries(dir: &Path) -> Vec<fs::DirEntry> {
    let mut entries: Vec<_> = fs::read_dir(dir).map(|rd| rd.flatten().collect()).unwrap_or_default();
    entries.sort_by_key(|e| e.file_name().to_string_lossy().to_lowercase());
    entries
}

fn walk(dir: &Path, visit: &mut dyn FnMut(&Path)) {
    for entry in sorted_entries(dir) {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || SKIP_DIR.is_match(&name) {
            continue;
        }
        let full = entry.path();
        if full.is_dir() {
            walk(&full, visit);
        } else {
            visit(&full);
        }
    }
}

/// A path in the form used to tell whether two saved paths are the same file.
fn path_key(p: &str) -> String {
    std::path::absolute(p).map(|a| a.to_string_lossy().to_lowercase()).unwrap_or_else(|_| p.to_lowercase())
}

fn new_game(title: String, platform: &str, path: &Path) -> Game {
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
fn file_deleted(path: &Path) -> bool {
    !path.exists() && path.ancestors().last().is_some_and(|drive| !drive.as_os_str().is_empty() && drive.exists())
}

pub fn scan_roms(st: &AppState, db: &mut Db) -> Vec<Game> {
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
                if has_rpx {
                    let title = BRACKETS.replace_all(&dir.file_name().to_string_lossy(), "").trim().to_string();
                    found.push(new_game(title, platform, &game_dir));
                }
            }
            continue;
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
            let title = clean_title(file);
            if title.is_empty() || SKIP_TITLE.is_match(&title) {
                return;
            }
            found.push(new_game(title, platform, file));
        });
    }
    // Skip games removed from the library with their files kept.
    let removed: HashSet<String> = removed_paths(db).into_iter().collect();
    found.retain(|g| g.path().is_none_or(|p| !removed.contains(&path_key(p))));
    // Keep what was saved about games that were already in the library.
    let old_by_path: HashMap<String, &Game> = db.games.iter().filter_map(|g| Some((path_key(g.path()?), g))).collect();
    let mut result: Vec<Game> = found
        .iter()
        .map(|g| match g.path().and_then(|p| old_by_path.get(&path_key(p))) {
            Some(old) => {
                let mut m = (*old).clone();
                for key in ["title", "platform", "path"] {
                    m.set(key, g[key].clone());
                }
                m
            }
            None => g.clone(),
        })
        .collect();
    // Keep games added by hand which are not in the scanned ROM folders, unless their file was deleted.
    let found_keys: HashSet<String> = found.iter().filter_map(|g| g.path().map(path_key)).collect();
    for old in &db.games {
        if old.path().is_none_or(|p| !found_keys.contains(&path_key(p)) && !file_deleted(Path::new(p))) {
            result.push(old.clone());
        }
    }
    db.games = result;
    import_playtime(st, db);
    st.write(db);
    db.games.clone()
}

/// Pulls in the playtime each emulator records itself, and adds games played there to Recent.
pub fn import_playtime(st: &AppState, db: &mut Db) {
    let emulators = db.emulators();
    playtime::apply(&mut db.games, &st.app_data, st.documents.as_deref(), &emulators);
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
    db.recent = titles;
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
    let keys: Vec<&str> = if game.platform() == "Switch 2" { vec!["Switch 2 · Fritchii", "Switch 2 · Lichii"] } else { vec![game.platform()] };
    keys.into_iter().map(|k| db.emulator(k)).filter(|p| !p.is_empty()).collect()
}

fn path_size(target: &Path) -> std::io::Result<u64> {
    let info = fs::metadata(target)?;
    if !info.is_dir() {
        return Ok(info.len());
    }
    let mut total = 0;
    for entry in fs::read_dir(target)?.flatten() {
        total += path_size(&entry.path()).unwrap_or(0);
    }
    Ok(total)
}

/// File facts for the game page.
pub fn details(db: &Db, title: &str) -> Value {
    let Some(game) = db.game(title).cloned() else { return Value::Null };
    let emulators = emulator_paths(db, &game);
    let mut d = json!({
        "exists": false, "size": null, "isFolder": false, "titleId": null,
        "emulator": emulators.iter().map(|e| emulator_name(e)).collect::<Vec<_>>().join(" or "),
        "emulatorFound": emulators.iter().any(|p| Path::new(p).exists()),
    });
    let Some(path) = game.path() else { return d };
    if let Ok(info) = fs::metadata(path) {
        d["exists"] = true.into();
        d["isFolder"] = info.is_dir().into();
        d["size"] = path_size(Path::new(path)).map(Value::from).unwrap_or(Value::Null);
        d["titleId"] = playtime::game_id(&game).map(Value::from).unwrap_or(Value::Null);
    }
    d
}

/// Starts the emulator, then waits for it on its own thread to add the session's playtime.
pub fn launch(app: &AppHandle, st: &Arc<AppState>, title: &str, choice: Option<&str>) -> Result<Value, String> {
    let mut db = st.db();
    let game = db.game(title).ok_or("Game not found in library.")?;
    let path = match game.path() {
        Some(p) if Path::new(p).exists() => p.to_string(),
        other => return Err(format!("Game file could not be found:\n{}", other.unwrap_or("No game path saved"))),
    };
    let platform = game.platform().to_string();
    let key = match platform.as_str() {
        "Switch 2" if choice == Some("Lichii") => "Switch 2 · Lichii".to_string(),
        "Switch 2" => "Switch 2 · Fritchii".to_string(),
        p => p.to_string(),
    };
    let executable = db.emulator(&key);
    if executable.is_empty() || !Path::new(&executable).exists() {
        return Err(format!("Set a valid {key} executable in Settings first."));
    }
    let args = match platform.as_str() {
        "Wii U" => vec!["-g".to_string(), path.clone()],
        // -batch: PCSX2 closes with the game, so the session ends when the player stops playing
        "PS2" => vec!["-batch".to_string(), "--".to_string(), path.clone()],
        // --no-gui: RPCS3 boots straight into the game and closes with it. A disc folder boots from its EBOOT.BIN.
        "PS3" => vec!["--no-gui".to_string(), ps3_eboot(Path::new(&path)).map(|e| e.to_string_lossy().into_owned()).unwrap_or_else(|| path.clone())],
        "Xbox" => vec!["-dvd_path".to_string(), path.clone()],
        "RetroArch" => {
            let core = db.emulator("RetroArch core");
            if core.is_empty() || !Path::new(&core).exists() {
                return Err("Choose a RetroArch core DLL in Settings before launching this game.".into());
            }
            vec!["-L".to_string(), core, path.clone()]
        }
        _ => vec![path.clone()],
    };
    let mut command = Command::new(&executable);
    command.args(&args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    if let Some(dir) = Path::new(&executable).parent() {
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
    drop(db);
    st.running.lock().unwrap_or_else(|e| e.into_inner()).insert(pid);

    let (app, st, title, emulator) = (app.clone(), st.clone(), title.to_string(), emulator_name(&executable));
    std::thread::spawn(move || {
        let _ = child.wait();
        let elapsed = started.elapsed().as_secs();
        let mut db = st.db();
        st.running.lock().unwrap_or_else(|e| e.into_inner()).remove(&pid);
        // Find the game by its file, in case its title changed while it was running.
        let index = db.games.iter().position(|g| g.path() == Some(path.as_str())).or_else(|| db.games.iter().position(|g| g.title() == title));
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
            let g = &db.games[i];
            let update = json!({
                "title": g.title(), "hours": g.get("hours"), "seconds": g.get("playSeconds"),
                "emulatorSeconds": g.num("emulatorSeconds"), "lastPlayed": g.get("lastPlayed"),
                "sessions": g.get("sessions"), "recent": db.recent,
            });
            let _ = app.emit("arcade:playtime", update);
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
        let inside = !root.as_os_str().is_empty() && path_key(&dir.to_string_lossy()).starts_with(&(path_key(&root.to_string_lossy()).trim_end_matches(['\\', '/']).to_string() + "\\"));
        let depth = dir.strip_prefix(root).map(|r| r.components().count()).unwrap_or(0);
        if !inside || depth < 2 {
            return Err("This game's folder is outside your game folder, so Arcade won't delete it. Use Show in folder to delete it yourself.".into());
        }
        return Ok(vec![dir]);
    }
    let mut out = vec![path.to_path_buf()];
    if ext_of(path) == ".cue" {
        let dir = path.parent().unwrap_or(Path::new(""));
        for line in fs::read_to_string(path).unwrap_or_default().lines() {
            let line = line.trim();
            if !line.to_uppercase().starts_with("FILE ") {
                continue;
            }
            let rest = line[5..].trim();
            let file = if let Some(q) = rest.strip_prefix('"') { q.split('"').next().unwrap_or("") } else { rest.split_whitespace().next().unwrap_or("") };
            let bin = dir.join(file);
            // Only a plain file name next to the .cue
            if !file.is_empty() && Path::new(file).file_name() == Some(std::ffi::OsStr::new(file)) && bin.is_file() && !out.contains(&bin) {
                out.push(bin);
            }
        }
    }
    Ok(out)
}

/// Sends files and folders to the Recycle Bin. Windows asks first when one is too big for it.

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

/// Deletes a game's files (to the Recycle Bin) and takes it out of the library.
/// Takes a game out of the library and returns how many removed games scans now skip. With delete_files
/// its files go to the Recycle Bin; without, they stay and later scans skip the game until it's brought back.
pub fn delete_game(st: &AppState, title: &str, delete_files: bool, hwnd: isize) -> Result<usize, String> {
    let (path, root) = {
        let db = st.db();
        let game = db.game(title).ok_or("This game is not in your library.")?;
        (game.path().map(PathBuf::from), PathBuf::from(db.rom_root()))
    };
    if !delete_files {
        let mut db = st.db();
        let mut list = removed_paths(&db);
        if let Some(p) = &path {
            list.push(path_key(&p.to_string_lossy()));
        }
        db.extra.insert("removedGames".into(), json!(list));
        db.games.retain(|g| g.title() != title);
        db.recent.retain(|t| t != title);
        st.write(&db);
        return Ok(list.len());
    }
    if let Some(path) = path.filter(|p| p.exists()) {
        let targets = delete_targets(&path, &root)?;
        recycle(&targets, hwnd)?;
        // A game kept in its own folder: remove that folder too once it's empty.
        if let Some(dir) = path.parent().filter(|d| d.strip_prefix(&root).is_ok_and(|r| r.components().count() >= 2)) {
            let _ = fs::remove_dir(dir);
        }
    }
    let mut db = st.db();
    db.games.retain(|g| g.title() != title);
    db.recent.retain(|t| t != title);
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
        assert_eq!(delete_targets(&wiiu, &root).unwrap(), vec![wiiu.clone()]);
        // A console's own folder, or a folder outside the ROM folder, is never removed.
        assert!(delete_targets(&ps2, &root).is_err());
        assert!(delete_targets(&wiiu, &root.join("ps2")).is_err());
        assert!(delete_targets(&wiiu, Path::new("")).is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
