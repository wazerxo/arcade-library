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
    let stem = file.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let t = BRACKETS.replace_all(&stem, "");
    let t = PARENS.replace_all(&t, "");
    let t = MARKS.replace_all(&t, "");
    let t = EXTRA.replace_all(&t, "");
    SPACES.replace_all(&t, " ").trim().to_string()
}

fn supported(platform: &str, ext: &str) -> bool {
    let list: &[&str] = match platform {
        "3DS" => &[".cci", ".3ds", ".cia"],
        "GameCube" => &[".iso", ".ciso", ".gcm", ".rvz", ".gcz"],
        "Wii" => &[".iso", ".wbfs", ".rvz", ".gcz"],
        "Switch" => &[".xci", ".nsp"],
        "Switch 2" => &[".nup"],
        "Wii U" => &[".wud", ".wux"],
        _ => &[],
    };
    list.contains(&ext)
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

pub fn scan_roms(st: &AppState, db: &mut Db) -> Vec<Game> {
    let root = PathBuf::from(db.rom_root());
    let folders = [("3DS", "3DS"), ("GameCube", "gamecube"), ("Wii", "wii"), ("Switch", "switch"), ("Switch 2", "switch 2"), ("Wii U", "wiiu")];
    let mut found: Vec<Game> = Vec::new();
    for (platform, folder) in folders {
        let base = root.join(folder);
        if !base.exists() {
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
        walk(&base, &mut |file| {
            if !supported(platform, &ext_of(file)) {
                return;
            }
            let title = clean_title(file);
            if title.is_empty() || SKIP_TITLE.is_match(&title) {
                return;
            }
            found.push(new_game(title, platform, file));
        });
    }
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
    // Keep games added by hand which are not in the scanned ROM folders.
    let found_keys: HashSet<String> = found.iter().filter_map(|g| g.path().map(path_key)).collect();
    for old in &db.games {
        if old.path().is_none_or(|p| !found_keys.contains(&path_key(p))) {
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
            let skip = sessions.len().saturating_sub(100);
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
