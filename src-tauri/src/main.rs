// Arcade Library: a Windows desktop library and launcher for emulator games.
// The interface is the HTML/CSS/JS in ../ui; this file connects it to the Rust side.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod addons;
mod boxart;
mod compat;
mod controller;
mod db;
mod discs;
mod igdb;
mod launchers;
mod library;
mod manuals;
mod media;
mod migrate;
mod playtime;
mod recomp;
mod retro;
mod secrets;
mod sgdb;
mod stores;
mod text;

use db::{as_int, iso_now, Db, GameExt};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder};

pub struct AppState {
    db: Mutex<Db>,
    db_file: PathBuf,
    pub media_dir: PathBuf,
    pub cache_dir: PathBuf,
    /// Windows' roaming AppData folder, where emulators keep their records.
    pub app_data: PathBuf,
    pub documents: Option<PathBuf>,
    pub http: reqwest::Client,
    /// Emulators started by Arcade that are still running, by process ID.
    pub running: Mutex<HashSet<u32>>,
    pub igdb: igdb::Session,
    igdb_busy: AtomicBool,
    /// Set by the Pause button while game info is being fetched
    igdb_paused: AtomicBool,
    pub sgdb_last: tokio::sync::Mutex<Option<Instant>>,
    pub azahar: tokio::sync::Mutex<Option<(i64, Value)>>,
    /// The LaunchBox box-scan index, once loaded. Held while it downloads, so it downloads once.
    pub lb_index: tokio::sync::Mutex<Option<Arc<boxart::LbIndex>>>,
    /// A newer version found by update_check, ready for update_install.
    update: tokio::sync::Mutex<Option<tauri_plugin_updater::Update>>,
    /// Set while an update downloads and installs: no second install, and no game started meanwhile.
    pub updating: AtomicBool,
}

impl AppState {
    pub fn db(&self) -> MutexGuard<'_, Db> {
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// Saves the library. Writes a new file and swaps it in, so a crash can't leave half a file.
    pub fn write(&self, db: &Db) {
        let result = (|| -> std::io::Result<()> {
            if let Some(dir) = self.db_file.parent() {
                std::fs::create_dir_all(dir)?;
            }
            let tmp = self.db_file.with_extension("json.tmp");
            let mut file = std::io::BufWriter::new(std::fs::File::create(&tmp)?);
            db.write_json(&mut file)?;
            std::io::Write::flush(&mut file)?;
            drop(file);
            std::fs::rename(&tmp, &self.db_file)
        })();
        if let Err(e) = result {
            eprintln!("[library] could not save {}: {e}", self.db_file.display());
        }
    }
}

/// Progress messages and per-game updates sent to the page while game info is fetched.
pub struct Hooks<'a> {
    app: &'a AppHandle,
    st: &'a AppState,
    /// When the library file was last written during this fetch
    last_write: Mutex<Instant>,
}
impl Hooks<'_> {
    pub fn progress(&self, p: Value) {
        let _ = self.app.emit("arcade:igdb-progress", p);
    }
    /// A game that needs a look: why is "match", "banner" or "download".
    pub fn problem(&self, title: &str, why: &str, detail: &str) {
        let platform = self.st.db().game(title).map(|g| g.platform().to_string()).unwrap_or_default();
        let _ = self.app.emit("arcade:igdb-problem", json!({ "title": title, "platform": platform, "why": why, "detail": detail }));
    }
    /// Waits while the fetch is paused. What was downloaded so far is saved first, so closing Arcade loses nothing.
    pub async fn wait_while_paused(&self) {
        if !self.st.igdb_paused.load(Ordering::SeqCst) {
            return;
        }
        {
            let db = self.st.db();
            self.st.write(&db);
        }
        while self.st.igdb_paused.load(Ordering::SeqCst) {
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        }
    }
    pub fn saved(&self, update: Value) {
        let _ = self.app.emit("arcade:game-updated", update);
        // Saved every 10 seconds (and once at the end), not after every game: a big library's file is large
        let mut last = self.last_write.lock().unwrap_or_else(|e| e.into_inner());
        if last.elapsed().as_secs() >= 10 {
            *last = Instant::now();
            drop(last);
            let db = self.st.db();
            self.st.write(&db);
        }
    }
}

type St<'a> = State<'a, Arc<AppState>>;
type Res<T> = Result<T, String>;

/// Runs file work off the async threads.
async fn blocking<T: Send + 'static>(st: &Arc<AppState>, f: impl FnOnce(&AppState) -> T + Send + 'static) -> Res<T> {
    let st = st.clone();
    tauri::async_runtime::spawn_blocking(move || f(&st)).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn initial_data(st: St<'_>) -> Res<tauri::ipc::Response> {
    // Sent as ready-made JSON text, written straight from the library, so a big library isn't copied first.
    // Each game without its description and with only its first screenshot (about 40% of a big library):
    // the game page asks for the rest with game_extras. "slim" tells the page something was left out.
    struct Slim<'a>(&'a db::Game);
    impl serde::Serialize for Slim<'_> {
        fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
            use serde::ser::SerializeMap;
            let mut m = s.serialize_map(None)?;
            let mut slim = false;
            for (k, v) in self.0 {
                match (k.as_str(), v) {
                    ("screenshots", Value::Array(list)) if list.len() > 1 => {
                        m.serialize_entry(k, &list[..1])?;
                        slim = true;
                    }
                    ("info", Value::Object(info)) if info.contains_key("summary") => {
                        m.serialize_entry(k, &NoSummary(info))?;
                        slim = true;
                    }
                    _ => m.serialize_entry(k, v)?,
                }
            }
            if slim {
                m.serialize_entry("slim", &true)?;
            }
            m.end()
        }
    }
    struct NoSummary<'a>(&'a serde_json::Map<String, Value>);
    impl serde::Serialize for NoSummary<'_> {
        fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
            s.collect_map(self.0.iter().filter(|(k, _)| *k != "summary"))
        }
    }
    struct SlimGames<'a>(&'a [db::Game]);
    impl serde::Serialize for SlimGames<'_> {
        fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
            s.collect_seq(self.0.iter().map(Slim))
        }
    }
    #[derive(serde::Serialize)]
    struct Initial<'a> {
        games: SlimGames<'a>,
        favorites: &'a [Value],
        recent: &'a [String],
        collections: &'a [Value],
        settings: &'a serde_json::Map<String, Value>,
        igdb: Value,
        removed: usize,
        pending: Value,
    }
    blocking(&st, |st| {
        let mut db = st.db();
        let mut pending = Vec::new();
        if db.games.is_empty() {
            pending = library::scan_roms(st, &mut db, library::Accept::Auto).pending;
        } else if library::import_playtime(st, &mut db) {
            // Saved only when the emulators' playtime changed something
            st.write(&db);
        }
        let initial = Initial {
            games: SlimGames(&db.games), favorites: &db.favorites, recent: &db.recent, collections: &db.collections, settings: &db.settings,
            igdb: igdb::status(&db), removed: library::removed_paths(&db).len(), pending: choices(pending),
        };
        serde_json::to_string(&initial).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
    })
    .await?
}

#[tauri::command]
async fn scan(st: St<'_>) -> Res<Value> {
    blocking(&st, |st| {
        let mut db = st.db();
        let root = db.rom_root();
        // Steam and Epic games, recomps and consoles with their own folder are found without a game folder
        if root.is_empty() && !library::finds_without_root(&db, &st.app_data) {
            return Err("Choose your game folder first.".to_string());
        }
        if !root.is_empty() && !std::path::Path::new(&root).is_dir() {
            return Err(format!("The game folder could not be found: {root}"));
        }
        Ok(scan_result(library::scan_roms(st, &mut db, library::Accept::Auto)))
    })
    .await?
}

/// A scan's answer: the library, and the new games held back for the player to pick from (more than
/// library::NEW_LIMIT were found at once).
fn scan_result(scan: library::Scan) -> Value {
    json!({ "games": scan.games, "pending": choices(scan.pending), "recent": scan.recent, "favorites": scan.favorites, "collections": scan.collections })
}
/// Games to pick from: just what the picker shows.
fn choices(games: Vec<db::Game>) -> Value {
    Value::Array(games.iter().map(|g| json!({ "title": g.title(), "platform": g.platform(), "path": g.path() })).collect())
}

/// Adds the games the player picked (by path), and remembers the others they were offered as skipped.
#[tauri::command]
async fn scan_add(st: St<'_>, add: Vec<String>, skip: Vec<String>) -> Res<Value> {
    blocking(&st, move |st| {
        let mut db = st.db();
        library::skip_paths(&mut db, &skip);
        // Games picked by hand that were skipped before aren't skipped any more (recomps can join them again)
        library::unskip_paths(&mut db, &add);
        let keys = library::key_set(&add);
        scan_result(library::scan_roms(st, &mut db, library::Accept::Paths(&keys)))
    })
    .await
}

/// The Steam and Epic games on this PC (Settings, and the home page's offer to add them).
#[tauri::command]
async fn store_games(st: St<'_>) -> Res<Value> {
    blocking(&st, |st| library::store_games(&st.db())).await
}

/// Every game in the ROM folders that isn't in the library, skipped ones included, to pick from by hand.
#[tauri::command]
async fn scan_choices(st: St<'_>) -> Res<Value> {
    blocking(&st, |st| choices(library::not_in_library(&st.db(), &st.app_data))).await
}

/// Which of these files exist (Settings marks emulators that aren't found).
#[tauri::command]
async fn paths_exist(paths: Vec<String>) -> Res<Vec<bool>> {
    Ok(paths.iter().map(|p| std::path::Path::new(p.trim()).is_file()).collect())
}

#[tauri::command]
async fn get_settings(st: St<'_>) -> Res<Value> {
    Ok(Value::Object(st.db().settings.clone()))
}

#[tauri::command]
async fn save_settings(st: St<'_>, settings: Value) -> Res<Value> {
    let mut db = st.db();
    let incoming = settings.as_object().cloned().unwrap_or_default();
    let mut emulators = db.emulators();
    if let Some(Value::Object(e)) = incoming.get("emulators") {
        emulators.extend(e.clone());
    }
    for (k, v) in incoming {
        if k != "emulators" {
            db.settings.insert(k, v);
        }
    }
    db.settings.insert("emulators".into(), Value::Object(emulators));
    st.write(&db);
    Ok(Value::Object(db.settings.clone()))
}

#[tauri::command]
async fn browse_executable(window: tauri::WebviewWindow) -> Res<String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let dialog = window.dialog().file().set_parent(&window).set_title("Choose emulator executable");
    // Linux programs (AppImages, binaries) have no one extension to filter on.
    #[cfg(windows)]
    let dialog = dialog.add_filter("Programs", &["exe", "bat", "cmd"]);
    dialog
        .pick_file(move |picked| {
            let _ = tx.send(picked);
        });
    let picked = rx.await.ok().flatten().and_then(|p| p.into_path().ok());
    Ok(picked.map(|p| p.display().to_string()).unwrap_or_default())
}

/// A RetroArch core (.dll, or .so on Linux).
#[tauri::command]
async fn browse_core(window: tauri::WebviewWindow) -> Res<String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    window.dialog().file().set_parent(&window).set_title("Choose the RetroArch core").add_filter("RetroArch cores", &[std::env::consts::DLL_EXTENSION]).pick_file(move |picked| {
        let _ = tx.send(picked);
    });
    let picked = rx.await.ok().flatten().and_then(|p| p.into_path().ok());
    Ok(picked.map(|p| p.display().to_string()).unwrap_or_default())
}

#[tauri::command]
async fn browse_folder(window: tauri::WebviewWindow) -> Res<String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    window.dialog().file().set_parent(&window).set_title("Choose your game folder").pick_folder(move |picked| {
        let _ = tx.send(picked);
    });
    let picked = rx.await.ok().flatten().and_then(|p| p.into_path().ok());
    Ok(picked.map(|p| p.display().to_string()).unwrap_or_default())
}

#[tauri::command]
async fn save_library(st: St<'_>, data: Value) -> Res<()> {
    let mut db = st.db();
    let list = |k: &str| data.get(k).and_then(Value::as_array).cloned().unwrap_or_default();
    db.favorites = list("favorites");
    db.recent = list("recent").iter().filter_map(|v| v.as_str().map(String::from)).collect();
    db.collections = list("collections");
    if let Some(cleared) = data.get("recentClearedAt").filter(|v| db::truthy(v)) {
        db.extra.insert("recentClearedAt".into(), cleared.clone());
    }
    // Each game the page sends is matched to the stored one through an index (by path, or by title for games
    // without a file), not by searching the whole list: with 20,000 games that search took seconds on every save.
    let mut by_path: HashMap<String, usize> = HashMap::new();
    let mut by_title: HashMap<String, usize> = HashMap::new();
    for (i, g) in db.games.iter().enumerate() {
        match g.path() {
            Some(p) => { by_path.entry(p.to_string()).or_insert(i); }
            None => { by_title.entry(g.title().to_string()).or_insert(i); }
        }
    }
    for item in list("games") {
        let Value::Object(item) = item else { continue };
        let at = match item.path() {
            Some(p) => by_path.get(p).copied(),
            None => by_title.get(item.title()).copied(),
        };
        let stored = at.and_then(|i| db.games.get_mut(i));
        match stored {
            Some(stored) => {
                // Title and console are the scan's (the page never changes them), so an old copy can't undo a rename
                stored.set("favorite", item.flag("favorite"));
                // Covers too are the library's (game info downloads them): an older copy from the page can't undo a new one
                for key in ["notes", "runsRating", "runsNote"] {
                    if let Some(v) = item.get(key) {
                        stored.set(key, v.clone());
                    }
                }
                if let Some(p) = item.path() {
                    stored.set("path", p);
                }
            }
            // A game the library no longer has (a scan or a delete took it out while the page still showed it)
            // stays out: the page never adds games itself, scans do.
            None => {}
        }
    }
    st.write(&db);
    Ok(())
}

#[tauri::command]
async fn game_details(st: St<'_>, title: String) -> Res<Value> {
    blocking(&st, move |st| {
        let found = library::details_of(&st.db(), &title);
        found.map_or(Value::Null, |(game, emulators)| library::details(&game, &emulators))
    })
    .await
}

/// What initial_data leaves out of a game: its description and all its screenshots.
#[tauri::command]
async fn game_extras(st: St<'_>, title: String) -> Res<Value> {
    // Off the window's thread: a scan holding the library would otherwise freeze the window
    blocking(&st, move |st| {
        let db = st.db();
        let Some(game) = db.game(&title) else { return Value::Null };
        json!({
            "summary": game.get("info").and_then(|i| i.get("summary")).cloned().unwrap_or(Value::Null),
            "screenshots": game.get("screenshots").cloned().unwrap_or(Value::Null),
        })
    })
    .await
}

/// The game's version, updates and DLC, for its page.
#[tauri::command]
async fn game_addons(st: St<'_>, title: String) -> Res<Value> {
    blocking(&st, move |st| {
        let Some((game, root, emulators)) = addons::for_title(&st.db(), &title) else { return Value::Null };
        addons::find(&game, &root, &emulators, &st.app_data, st.documents.as_deref())
    })
    .await
}

#[tauri::command]
async fn show_in_folder(st: St<'_>, title: String) -> Res<bool> {
    let path = st.db().game(&title).and_then(|g| g.path().map(String::from));
    match path.filter(|p| std::path::Path::new(p).exists()) {
        Some(p) => Ok(tauri_plugin_opener::reveal_item_in_dir(p).is_ok()),
        None => Ok(false),
    }
}

/// Sends a game's files to the Recycle Bin and takes it out of the library.
#[tauri::command]
async fn delete_game(window: tauri::WebviewWindow, st: St<'_>, title: String, delete_files: bool) -> Res<usize> {
    let hwnd = window_handle(&window);
    blocking(&st, move |st| library::delete_game(st, &title, delete_files, hwnd)).await?
}

/// Takes several games out of the library at once (the Storage page), with or without their files.
#[tauri::command]
async fn delete_games(window: tauri::WebviewWindow, st: St<'_>, titles: Vec<String>, delete_files: bool) -> Res<usize> {
    let hwnd = window_handle(&window);
    blocking(&st, move |st| library::delete_games(st, &titles, delete_files, hwnd)).await?
}

/// The window's Windows handle, so the Recycle Bin's own questions sit on top of it (0 elsewhere).
#[cfg(windows)]
fn window_handle(window: &tauri::WebviewWindow) -> isize {
    window.hwnd().map(|h| h.0 as isize).unwrap_or(0)
}
#[cfg(not(windows))]
fn window_handle(_: &tauri::WebviewWindow) -> isize {
    0
}

/// Every game's size on disk, and the space on the ROM folder's drive.
#[tauri::command]
async fn storage(st: St<'_>) -> Res<Value> {
    blocking(&st, |st| {
        let (games, root) = {
            let db = st.db();
            (db.games.clone(), db.rom_root())
        };
        library::storage(&games, &root)
    })
    .await
}

/// Brings back the games removed with their files kept, then scans.
#[tauri::command]
async fn restore_removed(st: St<'_>) -> Res<Value> {
    blocking(&st, |st| {
        let mut db = st.db();
        db.extra.remove("removedGames");
        scan_result(library::scan_roms(st, &mut db, library::Accept::Auto))
    })
    .await
}

/// Big Picture turns full screen on and off. Returns whether the window was full screen before.
#[tauri::command]
async fn set_fullscreen(window: tauri::WebviewWindow, full: bool) -> Res<bool> {
    let was = window.is_fullscreen().map_err(|e| e.to_string())?;
    if was != full {
        window.set_fullscreen(full).map_err(|e| e.to_string())?;
    }
    Ok(was)
}

/// F11: full screen on and off.
#[tauri::command]
async fn toggle_fullscreen(window: tauri::WebviewWindow) -> Res<bool> {
    let on = !window.is_fullscreen().map_err(|e| e.to_string())?;
    window.set_fullscreen(on).map_err(|e| e.to_string())?;
    Ok(on)
}

#[tauri::command]
async fn launch(app: AppHandle, st: St<'_>, title: String, emulator: Option<String>) -> Res<Value> {
    // Off the async thread: it waits for the library and reads the game's drive
    let st = st.inner().clone();
    tauri::async_runtime::spawn_blocking(move || library::launch(&app, &st, &title, emulator.as_deref())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn igdb_set_keys(st: St<'_>, client_id: Option<String>, client_secret: Option<String>) -> Res<Value> {
    {
        let mut db = st.db();
        let mut saved = db.obj("igdb");
        saved.set("clientId", client_id.unwrap_or_default().trim());
        let secret = client_secret.unwrap_or_default();
        let secret = secret.trim();
        // An emptied Client ID takes the saved secret away with it, so the keys can be cleared
        if saved.str("clientId").is_empty() {
            saved.remove("secretDpapi");
            saved.remove("secretPlain");
        } else if !secret.is_empty() {
            saved.remove("secretDpapi");
            saved.remove("secretPlain");
            match secrets::encrypt(secret) {
                Some(sealed) => saved.set("secretDpapi", sealed),
                None => saved.set("secretPlain", secret),
            }
        }
        db.extra.insert("igdb".into(), Value::Object(saved));
        st.write(&db);
    }
    let outcome = igdb::test(&st).await;
    Ok(with_status(&st, outcome))
}

#[tauri::command]
async fn sgdb_set_key(st: St<'_>, key: Option<String>) -> Res<Value> {
    let value = key.unwrap_or_default().trim().to_string();
    {
        let mut db = st.db();
        let mut saved = Map::new();
        if !value.is_empty() {
            match secrets::encrypt(&value) {
                Some(sealed) => saved.set("keyDpapi", sealed),
                None => saved.set("keyPlain", value.clone()),
            }
        }
        db.extra.insert("sgdb".into(), Value::Object(saved));
        st.write(&db);
    }
    let outcome = if value.is_empty() { Ok(()) } else { sgdb::test(&st).await };
    Ok(with_status(&st, outcome))
}

/// { ok, error?, clientId, hasSecret, hasSgdbKey } for Settings.
fn with_status(st: &AppState, outcome: Res<()>) -> Value {
    let mut v = igdb::status(&st.db());
    match outcome {
        Ok(()) => v["ok"] = true.into(),
        Err(e) => {
            v["ok"] = false.into();
            v["error"] = e.into();
        }
    }
    v
}

/// Clears the "busy" flag however the fetch ends.
struct Busy<'a>(&'a AtomicBool);
impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Pauses or resumes the game info fetch that is running.
#[tauri::command]
async fn igdb_pause(st: St<'_>, paused: bool) -> Res<()> {
    st.igdb_paused.store(paused, Ordering::SeqCst);
    Ok(())
}

/// Game info from IGDB first, then banners from SteamGridDB, for whichever keys are set.
/// titles limits it to those games (retrying failed downloads).
#[tauri::command]
async fn igdb_fetch(app: AppHandle, st: St<'_>, only_missing: Option<bool>, titles: Option<Vec<String>>) -> Res<Value> {
    if st.igdb_busy.load(Ordering::SeqCst) {
        return Err("Game info is already being fetched.".into());
    }
    let status = igdb::status(&st.db());
    let has_igdb = db::truthy(&status["clientId"]) && status["hasSecret"] == true;
    let has_sgdb = status["hasSgdbKey"] == true;
    if !has_igdb && !has_sgdb {
        return Err("Add your IGDB keys or SteamGridDB key in Settings first.".into());
    }
    if st.igdb_busy.swap(true, Ordering::SeqCst) {
        return Err("Game info is already being fetched.".into());
    }
    let _busy = Busy(&st.igdb_busy);
    st.igdb_paused.store(false, Ordering::SeqCst);
    let only: Option<HashSet<String>> = titles.map(|t| t.into_iter().collect());
    let hooks = Hooks { app: &app, st: &st, last_write: Mutex::new(Instant::now()) };
    let only_missing = only_missing.unwrap_or(true);
    let mut result = json!({ "matched": 0, "notFound": [], "failed": [], "banners": 0, "noBanner": [], "igdb": false, "sgdb": false });
    let outcome: Res<()> = async {
        if has_igdb {
            for (k, v) in igdb::fetch_all(&st, only_missing, only.as_ref(), &hooks).await? {
                result[k] = v;
            }
            result["igdb"] = true.into();
        }
        if has_sgdb {
            let banners = sgdb::fetch_all(&st, only_missing, only.as_ref(), &hooks).await?;
            let mut failed = result["failed"].as_array().cloned().unwrap_or_default();
            failed.extend(banners["failed"].as_array().cloned().unwrap_or_default());
            result["banners"] = banners["banners"].clone();
            result["noBanner"] = banners["noBanner"].clone();
            result["failed"] = failed.into();
            result["sgdb"] = true.into();
        }
        Ok(())
    }
    .await;
    st.write(&st.db());
    outcome.map(|_| result)
}

/// Bump when the sources change, so results saved by an older version are looked up again.
const COMPAT_VERSION: i64 = 4;

/// How well a game runs, from the emulator's public compatibility list. Saved per game and rechecked weekly.
#[tauri::command]
async fn compatibility(st: St<'_>, title: String, refresh: Option<bool>) -> Res<Value> {
    let Some(game) = st.db().game(&title).cloned() else { return Ok(Value::Null) };
    let saved = game.get("compat").cloned().filter(|c| c.is_object());
    if let Some(c) = &saved {
        let checked = c["checkedAt"].as_str().and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok());
        let fresh = as_int(&c["v"]) == Some(COMPAT_VERSION) && checked.is_some_and(|t| chrono::Utc::now().signed_duration_since(t) < chrono::Duration::days(7));
        if fresh && !refresh.unwrap_or(false) {
            return Ok(c.clone());
        }
    }
    let id = {
        let game = game.clone();
        blocking(&st, move |_| playtime::game_id(&game)).await?
    };
    let name = game.get("info").and_then(|i| i["name"].as_str()).filter(|n| !n.is_empty()).map(String::from).unwrap_or_else(|| text::search_title(text::game_name(game.title(), game.platform())));
    let sgdb_id = game.get("sgdbId").filter(|v| db::truthy(v)).and_then(as_int);
    match compat::lookup(&st, game.platform(), id.as_deref(), &name, sgdb_id).await {
        Ok(result) => {
            let mut c = match result {
                Some(Value::Object(m)) => m,
                _ => Map::from_iter([("none".to_string(), Value::Bool(true))]),
            };
            c.set("v", COMPAT_VERSION);
            c.set("checkedAt", iso_now());
            let c = Value::Object(c);
            let mut db = st.db();
            if let Some(g) = db.game_mut(&title) {
                g.set("compat", c.clone());
            }
            st.write(&db);
            Ok(c)
        }
        // Offline or the site is down: keep showing the last result we had.
        Err(e) => match saved {
            Some(mut c) => {
                c["stale"] = true.into();
                Ok(c)
            }
            None => Err(e),
        },
    }
}

#[tauri::command]
async fn sgdb_choices(st: St<'_>, title: String) -> Res<Vec<Value>> {
    if st.db().game(&title).is_none() {
        return Err("Game not found in library.".into());
    }
    let list = sgdb::choices(&st, &title).await?;
    st.write(&st.db());
    Ok(list)
}

#[tauri::command]
async fn sgdb_pick(st: St<'_>, title: String, hero_id: Value) -> Res<Value> {
    let update = sgdb::pick(&st, &title, &hero_id).await?;
    st.write(&st.db());
    Ok(update)
}

#[tauri::command]
async fn igdb_candidates(st: St<'_>, query: Option<String>, title: Option<String>) -> Res<Vec<Value>> {
    let title = title.unwrap_or_default();
    let platform = st.db().game(&title).map(|g| g.platform().to_string());
    let text = query.filter(|q| !q.is_empty()).unwrap_or_else(|| title.clone());
    igdb::candidates(&st, &text, platform.as_deref()).await
}

#[tauri::command]
async fn igdb_apply(st: St<'_>, title: String, igdb_id: Value) -> Res<Value> {
    if st.db().game(&title).is_none() {
        return Err("Game not found in library.".into());
    }
    let id = as_int(&igdb_id).ok_or("That IGDB game could not be found.")?;
    let update = igdb::apply_id(&st, &title, id).await?;
    st.write(&st.db());
    Ok(update)
}

/// Box scans for the Inspect view. Saved ones are returned unless `refresh` asks to look again.
#[tauri::command]
async fn case_art(app: AppHandle, st: St<'_>, title: String, refresh: Option<bool>) -> Res<Value> {
    let saved = st.db().game(&title).and_then(|g| g.get("caseArt").cloned()).filter(|c| c.is_object());
    match saved {
        Some(c) if !refresh.unwrap_or(false) => Ok(c),
        _ => boxart::fetch(&st, &app, &title, refresh.unwrap_or(false)).await,
    }
}

#[tauri::command]
async fn manual_search(st: St<'_>, title: String, query: Option<String>) -> Res<Vec<Value>> {
    manuals::search(&st, &title, query.as_deref()).await
}

#[tauri::command]
async fn manual_get(app: AppHandle, st: St<'_>, title: String, id: String, label: Option<String>) -> Res<Value> {
    manuals::download(&st, &app, &title, &id, label.as_deref().unwrap_or(&id)).await
}

#[tauri::command]
async fn manual_clear(st: St<'_>, title: String) -> Res<()> {
    manuals::clear(&st, &title);
    Ok(())
}

/// Looks for a newer version on GitHub (the latest release's latest.json). ARCADE_UPDATE_URL points it
/// elsewhere, to try an update before publishing it. Returns null when this is the newest version.
#[tauri::command]
async fn update_check(app: AppHandle, st: St<'_>) -> Res<Value> {
    use tauri_plugin_updater::UpdaterExt;
    let mut builder = app.updater_builder();
    if let Ok(url) = std::env::var("ARCADE_UPDATE_URL") {
        let url = url::Url::parse(&url).map_err(|e| e.to_string())?;
        builder = builder.endpoints(vec![url]).map_err(|e| e.to_string())?;
    }
    let found = match builder.build().map_err(|e| e.to_string())?.check().await {
        Ok(found) => found,
        // A new release lists its Linux AppImage some minutes after the Windows installer, once GitHub has built it.
        Err(tauri_plugin_updater::Error::TargetNotFound(_)) => None,
        Err(e) => return Err(format!("Couldn't check for updates ({e}).")),
    };
    let info = found.as_ref().map(|u| json!({ "version": u.version, "current": u.current_version, "notes": u.body, "date": u.date.map(|d| d.to_string()) }));
    *st.update.lock().await = found;
    Ok(info.unwrap_or(Value::Null))
}

/// Downloads the update found by update_check, checks its signature, installs it and restarts Arcade.
#[tauri::command]
async fn update_install(app: AppHandle, st: St<'_>) -> Res<()> {
    let update = st.update.lock().await.clone().ok_or("Check for updates first.")?;
    if st.updating.swap(true, Ordering::SeqCst) {
        return Err("The update is already downloading.".into());
    }
    // From here no game starts (library::launch looks at `updating`). One starting right now holds the library
    // until it counts as running.
    drop(st.db());
    if !st.running.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
        st.updating.store(false, Ordering::SeqCst);
        return Err("Close your game first: updating restarts Arcade, and the session's playtime would be lost.".into());
    }
    let (mut done, emitter) = (0u64, app.clone());
    let installed = update
        .download_and_install(
            move |chunk, total| {
                done += chunk as u64;
                let _ = emitter.emit("arcade:update-progress", json!({ "done": done, "total": total }));
            },
            || {},
        )
        .await;
    if let Err(e) = installed {
        st.updating.store(false, Ordering::SeqCst);
        return Err(format!("The update couldn't be installed ({e})."));
    }
    // Game info fetched in the last few seconds is still only in memory
    st.write(&st.db());
    app.restart();
}

/// Opens only the sites the app links to.
#[tauri::command]
async fn open_external(url: String) -> Res<bool> {
    const ALLOWED: [&str; 18] = ["rpcs3.net", "pcsx2.net", "xemu.app", "github.com", "melonds.kuribo64.net", "forums.rpcs3.net", "dev.twitch.tv", "www.igdb.com", "igdb.com", "api-docs.igdb.com", "www.steamgriddb.com", "steamgriddb.com", "wiki.dolphin-emu.org", "wiki.cemu.info", "lichii.zortos.me", "archive.org", "gamesdb.launchbox-app.com", "www.gametdb.com"];
    let Ok(u) = url::Url::parse(&url) else { return Ok(false) };
    if u.scheme() != "https" || !u.host_str().is_some_and(|h| ALLOWED.contains(&h)) {
        return Ok(false);
    }
    Ok(tauri_plugin_opener::open_url(u.as_str(), None::<&str>).is_ok())
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let paths = app.path();
    let data_dir = paths.app_data_dir()?;
    let app_data = paths.data_dir()?;
    let db_file = data_dir.join("library.json");
    let media_dir = data_dir.join("media");
    secrets::init(&data_dir);
    if let Some(note) = migrate::from_electron(&app_data, &db_file, &media_dir) {
        eprintln!("[migrate] {note}");
    }
    let db = match std::fs::read_to_string(&db_file) {
        Ok(text) => match serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')) {
            Ok(v) => Db::from_value(v),
            Err(e) => {
                // Keep the unreadable file instead of overwriting it with an empty library.
                let backup = db_file.with_extension(format!("unreadable-{}.json", chrono::Utc::now().format("%Y%m%d-%H%M%S")));
                let _ = std::fs::copy(&db_file, &backup);
                eprintln!("[library] {} could not be read ({e}); a copy was kept at {}", db_file.display(), backup.display());
                Db::default()
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Db::default(),
        // There but unreadable (not UTF-8, locked): kept aside the same way
        Err(e) => {
            let backup = db_file.with_extension(format!("unreadable-{}.json", chrono::Utc::now().format("%Y%m%d-%H%M%S")));
            let _ = std::fs::copy(&db_file, &backup);
            eprintln!("[library] {} could not be read ({e}); a copy was kept at {}", db_file.display(), backup.display());
            Db::default()
        }
    };
    let http = reqwest::Client::builder()
        .user_agent(compat::USER_AGENT)
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(60))
        .build()?;
    app.manage(Arc::new(AppState {
        db: Mutex::new(db),
        db_file,
        media_dir,
        cache_dir: data_dir.join("cache"),
        app_data,
        documents: paths.document_dir().ok(),
        http,
        running: Mutex::new(HashSet::new()),
        igdb: igdb::Session::default(),
        igdb_busy: AtomicBool::new(false),
        igdb_paused: AtomicBool::new(false),
        sgdb_last: tokio::sync::Mutex::new(None),
        azahar: tokio::sync::Mutex::new(None),
        lb_index: tokio::sync::Mutex::new(None),
        update: tokio::sync::Mutex::new(None),
        updating: AtomicBool::new(false),
    }));
    WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Arcade Library")
        .inner_size(1480.0, 940.0)
        .min_inner_size(900.0, 650.0)
        .background_color(tauri::window::Color(17, 17, 20, 255))
        .build()?;
    controller::watch(app.handle().clone());
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_uri_scheme_protocol("media", media::handle)
        .setup(setup)
        .invoke_handler(tauri::generate_handler![
            initial_data,
            scan_add,
            scan_choices,
            store_games,
            scan,
            get_settings,
            save_settings,
            browse_executable,
            browse_core,
            browse_folder,
            save_library,
            game_details,
            game_extras,
            game_addons,
            show_in_folder,
            delete_game,
            delete_games,
            paths_exist,
            storage,
            toggle_fullscreen,
            set_fullscreen,
            restore_removed,
            launch,
            igdb_set_keys,
            sgdb_set_key,
            igdb_fetch,
            igdb_pause,
            compatibility,
            sgdb_choices,
            sgdb_pick,
            igdb_candidates,
            igdb_apply,
            case_art,
            manual_search,
            manual_get,
            manual_clear,
            update_check,
            update_install,
            open_external
        ])
        .build(tauri::generate_context!())
        .expect("Arcade Library could not start")
        .run(|app, event| {
            // Closing the window while a game runs keeps Arcade open in the background until the
            // emulator closes, so that session's playtime is still saved.
            match event {
                RunEvent::ExitRequested { api, code: None, .. } => {
                    let st = app.state::<Arc<AppState>>();
                    if !st.running.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
                        api.prevent_exit();
                    }
                }
                // Game info is written every 10 seconds while it downloads: the last few are written here
                RunEvent::Exit => {
                    let st = app.state::<Arc<AppState>>();
                    st.write(&st.db());
                }
                _ => {}
            }
        });
}
