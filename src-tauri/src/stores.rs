// Games installed through Steam and the Epic Games Store. They join the library like the ROMs, start through
// their store (steam://, com.epicgames.launcher://), and Steam's own playtime is read back like an emulator's.
use crate::db::{iso_from_secs, Game, GameExt};
use crate::playtime::Rec;
use crate::text::re;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

pub const STEAM: &str = "Steam";
pub const EPIC: &str = "Epic Games";

pub fn is_store(platform: &str) -> bool {
    platform == STEAM || platform == EPIC
}

// ---------- Steam ----------

re!(MARKS, "[™®©]");
re!(SPACES, r"\s+");
// Steam's own tools and runtimes, which are installed like games
re!(NOT_GAME, r"(?i)^(steamworks common redistributables|steam linux runtime.*|proton\b.*|steamvr.*|steam audio.*)$");

fn clean(name: &str) -> String {
    SPACES.replace_all(&MARKS.replace_all(name, ""), " ").trim().to_string()
}

#[derive(Debug, PartialEq)]
enum Tok {
    Open,
    Close,
    Str(String),
}

/// Tokens of a text VDF file (Steam's KeyValues): quoted strings, and { }. A quoted "{" stays a string.
fn vdf_tokens(text: &str) -> Vec<Tok> {
    let mut out = Vec::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '{' => out.push(Tok::Open),
            '}' => out.push(Tok::Close),
            '"' => {
                let mut s = String::new();
                while let Some(c) = chars.next() {
                    match c {
                        '\\' => match chars.next() {
                            Some('n') => s.push('\n'),
                            Some('t') => s.push('\t'),
                            Some(other) => s.push(other),
                            None => {}
                        },
                        '"' => break,
                        _ => s.push(c),
                    }
                }
                out.push(Tok::Str(s));
            }
            // A comment runs to the end of its line
            '/' if chars.peek() == Some(&'/') => {
                for c in chars.by_ref() {
                    if c == '\n' {
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// Calls `visit(path, key, value)` for every value in a text VDF file, `path` being the keys of the blocks it's in.
fn vdf_walk(text: &str, visit: &mut dyn FnMut(&[String], &str, &str)) {
    let tokens = vdf_tokens(text);
    let mut path: Vec<String> = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        match (&tokens[i], tokens.get(i + 1)) {
            (Tok::Close, _) => {
                path.pop();
                i += 1;
            }
            (Tok::Str(key), Some(Tok::Open)) => {
                path.push(key.clone());
                i += 2;
            }
            (Tok::Str(key), Some(Tok::Str(value))) => {
                visit(&path, key, value);
                i += 2;
            }
            // A stray "{" or a key with nothing after it: skip it and carry on
            _ => i += 1,
        }
    }
}

/// The top-level values of a VDF file (an appmanifest), keys in lower case.
fn vdf_values(text: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    vdf_walk(text, &mut |path, k, v| {
        if path.len() == 1 {
            out.entry(k.to_lowercase()).or_insert_with(|| v.to_string());
        }
    });
    out
}

/// Where Steam is installed: the folder it last ran from, else its usual places.
fn steam_roots() -> Vec<PathBuf> {
    let mut list: Vec<PathBuf> = Vec::new();
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Registry::HKEY_CURRENT_USER;
        list.extend(registry_string(HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath").map(PathBuf::from));
        for var in ["ProgramFiles(x86)", "ProgramFiles"] {
            list.extend(std::env::var_os(var).map(|p| PathBuf::from(p).join("Steam")));
        }
    }
    #[cfg(not(windows))]
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        list.push(home.join(".steam/steam"));
        list.push(home.join(".local/share/Steam"));
        list.push(home.join(".var/app/com.valvesoftware.Steam/.local/share/Steam"));
    }
    let mut seen = HashSet::new();
    list.into_iter().filter(|p| p.join("steamapps").is_dir()).filter(|p| seen.insert(fs::canonicalize(p).unwrap_or_else(|_| p.clone()))).collect()
}

/// A string from the registry ("" for a key's default value).
#[cfg(windows)]
fn registry_string(root: windows_sys::Win32::System::Registry::HKEY, key: &str, name: &str) -> Option<String> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ};
    let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (key, name) = (wide(key), wide(name));
    let mut buf = vec![0u16; 1024];
    let mut size = (buf.len() * 2) as u32;
    // SAFETY: the strings are NUL-terminated and `size` is the buffer's size in bytes
    let status = unsafe { RegGetValueW(root, key.as_ptr(), name.as_ptr(), RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size) };
    if status != 0 {
        return None;
    }
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    Some(String::from_utf16_lossy(&buf[..len])).filter(|s| !s.is_empty())
}

/// Every Steam library folder: the one inside Steam's folder, and those listed in libraryfolders.vdf.
fn steam_libraries(root: &Path) -> Vec<PathBuf> {
    let mut list = vec![root.to_path_buf()];
    if let Ok(text) = fs::read_to_string(root.join("steamapps").join("libraryfolders.vdf")) {
        vdf_walk(&text, &mut |_, k, v| {
            if k.eq_ignore_ascii_case("path") {
                list.push(PathBuf::from(v));
            }
        });
    }
    let mut seen = HashSet::new();
    list.into_iter().filter(|p| p.join("steamapps").is_dir()).filter(|p| seen.insert(fs::canonicalize(p).unwrap_or_else(|_| p.clone()))).collect()
}

/// A game from one appmanifest_<id>.acf, if it's an installed game.
fn steam_game(library: &Path, manifest: &str) -> Option<Game> {
    let v = vdf_values(manifest);
    let id = v.get("appid").filter(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))?;
    let flags: u64 = v.get("stateflags").and_then(|f| f.parse().ok()).unwrap_or(0);
    let installdir = v.get("installdir").filter(|d| !d.is_empty())?;
    // 4: fully installed (an update waiting still counts)
    if flags & 4 == 0 {
        return None;
    }
    let dir = library.join("steamapps").join("common").join(installdir);
    if !dir.is_dir() {
        return None;
    }
    // A game Steam hasn't named yet ("appid_977950") goes by its folder
    let name = v.get("name").map(|n| clean(n)).filter(|n| !n.is_empty() && !n.starts_with("appid_")).unwrap_or_else(|| clean(installdir));
    if NOT_GAME.is_match(&name) || id == "228980" {
        return None;
    }
    let mut g = crate::library::new_game(name, STEAM, &dir);
    g.set("steamAppId", id.as_str());
    if let Some(size) = v.get("sizeondisk").and_then(|s| s.parse::<u64>().ok()).filter(|s| *s > 0) {
        g.set("sizeOnDisk", size);
    }
    Some(g)
}

fn steam_games() -> Vec<Game> {
    let mut out: Vec<Game> = Vec::new();
    let mut ids = HashSet::new();
    for root in steam_roots() {
        for library in steam_libraries(&root) {
            let Ok(rd) = fs::read_dir(library.join("steamapps")) else { continue };
            let mut files: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
            files.sort();
            for file in files {
                let name = file.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
                if !(name.starts_with("appmanifest_") && name.ends_with(".acf")) {
                    continue;
                }
                let Some(g) = fs::read_to_string(&file).ok().and_then(|t| steam_game(&library, &t)) else { continue };
                if ids.insert(g.str("steamAppId").to_string()) {
                    out.push(g);
                }
            }
        }
    }
    out
}

/// Where Steam keeps each signed-in account's playtime (it saves the file when a game closes).
pub fn steam_playtime_files() -> Vec<PathBuf> {
    let users = steam_roots().into_iter().filter_map(|root| fs::read_dir(root.join("userdata")).ok()).flat_map(|rd| rd.flatten());
    users.map(|u| u.path().join("config").join("localconfig.vdf")).filter(|f| f.is_file()).collect()
}

/// Steam's playtime of each game (app ID -> record), the largest of the accounts that signed in on this PC.
pub fn steam_playtime() -> HashMap<String, Rec> {
    let mut out: HashMap<String, Rec> = HashMap::new();
    for file in steam_playtime_files() {
        if let Ok(text) = fs::read_to_string(file) {
            add_localconfig(&mut out, &text);
        }
    }
    out
}

fn add_localconfig(out: &mut HashMap<String, Rec>, text: &str) {
    vdf_walk(text, &mut |path, k, v| {
        let [.., apps, id] = path else { return };
        if !apps.eq_ignore_ascii_case("apps") || !id.bytes().all(|b| b.is_ascii_digit()) {
            return;
        }
        let rec = out.entry(id.clone()).or_default();
        if k.eq_ignore_ascii_case("Playtime") {
            rec.seconds = rec.seconds.max(v.parse::<f64>().unwrap_or(0.0) * 60.0);
        } else if k.eq_ignore_ascii_case("LastPlayed") {
            let last = v.parse::<f64>().ok().filter(|s| *s > 0.0).and_then(iso_from_secs);
            if last > rec.last_played {
                rec.last_played = last;
            }
        }
    });
}

/// Steam's pictures of a game, saved by the Steam client: its 600x900 cover and wide banner.
fn steam_art(appid: &str) -> (Option<PathBuf>, Option<PathBuf>) {
    let mut cover = None;
    let mut hero = None;
    for root in steam_roots() {
        let cache = root.join("appcache").join("librarycache");
        // Newer Steam: a folder per game, its pictures in it or in subfolders named after their checksum (the
        // newest wins). Older: <id>_library_600x900.jpg.
        let dir = cache.join(appid);
        let mut candidates: Vec<PathBuf> = fs::read_dir(&dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
        candidates.push(dir.clone());
        let pick = |names: &[&str]| {
            let newest = names.iter().find_map(|name| {
                candidates.iter().map(|d| d.join(name)).filter(|p| p.is_file()).max_by_key(|p| fs::metadata(p).and_then(|m| m.modified()).ok())
            });
            newest.or_else(|| names.iter().map(|name| cache.join(format!("{appid}_{name}"))).find(|p| p.is_file()))
        };
        cover = cover.or_else(|| pick(&["library_600x900.jpg", "library_capsule.jpg"]));
        hero = hero.or_else(|| pick(&["library_hero.jpg"]));
    }
    (cover, hero)
}

/// Gives Steam games without a cover or banner the ones the Steam client saved, copied into Arcade's media
/// folder. Returns true if any game changed.
pub fn add_steam_art(games: &mut [Game], media_dir: &Path) -> bool {
    let mut changed = false;
    for g in games.iter_mut().filter(|g| g.platform() == STEAM) {
        let id = g.str("steamAppId").to_string();
        let (need_cover, need_hero) = (g.str("cover").is_empty(), g.str("hero").is_empty());
        if id.is_empty() || !(need_cover || need_hero) {
            continue;
        }
        let (cover, hero) = steam_art(&id);
        let dir = media_dir.join("steam").join(&id);
        let copy = |from: &Path, name: &str| -> Option<String> {
            fs::create_dir_all(&dir).ok()?;
            let to = dir.join(name);
            fs::copy(from, &to).ok()?;
            Some(crate::media::url_for(media_dir, &to))
        };
        if let Some(url) = cover.filter(|_| need_cover).and_then(|c| copy(&c, "cover.jpg")) {
            g.set("cover", url);
            g.set("coverSource", STEAM);
            changed = true;
        }
        if let Some(url) = hero.filter(|_| need_hero).and_then(|h| copy(&h, "hero.jpg")) {
            g.set("hero", url);
            g.set("heroSource", STEAM);
            changed = true;
        }
    }
    changed
}

// ---------- Epic Games Store ----------

fn epic_manifests() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let data = std::env::var_os("ProgramData").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));
        Some(data.join("Epic").join("EpicGamesLauncher").join("Data").join("Manifests")).filter(|d| d.is_dir())
    }
    #[cfg(not(windows))]
    None
}

/// A game from one of the Epic launcher's .item manifests, if it's an installed game (not DLC or an app).
fn epic_game(item: &Map<String, Value>) -> Option<Game> {
    let s = |k: &str| item.get(k).and_then(Value::as_str).unwrap_or("");
    let (app, namespace, catalog) = (s("AppName"), s("CatalogNamespace"), s("CatalogItemId"));
    if app.is_empty() || item.get("bIsIncompleteInstall").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    // DLC is installed under its game's name
    if !s("MainGameAppName").is_empty() && s("MainGameAppName") != app {
        return None;
    }
    let categories: Vec<&str> = item.get("AppCategories").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
    if !categories.is_empty() && !categories.contains(&"games") {
        return None;
    }
    let dir = PathBuf::from(s("InstallLocation"));
    if dir.as_os_str().is_empty() || !dir.is_dir() {
        return None;
    }
    let name = clean(s("DisplayName"));
    let mut g = crate::library::new_game(if name.is_empty() { app.to_string() } else { name }, EPIC, &dir);
    g.set("epicApp", format!("{namespace}:{catalog}:{app}"));
    if let Some(size) = item.get("InstallSize").and_then(Value::as_u64).filter(|s| *s > 0) {
        g.set("sizeOnDisk", size);
    }
    Some(g)
}

fn epic_games() -> Vec<Game> {
    let Some(dir) = epic_manifests() else { return Vec::new() };
    let Ok(rd) = fs::read_dir(dir) else { return Vec::new() };
    let mut files: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("item"))).collect();
    files.sort();
    let mut seen = HashSet::new();
    files
        .iter()
        .filter_map(|f| serde_json::from_slice::<Value>(&fs::read(f).ok()?).ok())
        .filter_map(|v| epic_game(v.as_object()?))
        .filter(|g| seen.insert(g.str("epicApp").to_string()))
        .collect()
}

// ---------- Both ----------

/// Every installed Steam and Epic game.
pub fn find() -> Vec<Game> {
    let mut list = steam_games();
    list.extend(epic_games());
    list
}

/// The store's own program, which starts its games (shown on the game page like an emulator).
pub fn client(platform: &str) -> Option<String> {
    let found = match platform {
        STEAM => steam_roots().into_iter().map(|r| r.join(if cfg!(windows) { "steam.exe" } else { "steam.sh" })).find(|p| p.is_file()),
        EPIC => epic_registered()
            .into_iter()
            .chain(["ProgramFiles(x86)", "ProgramFiles"].iter().filter_map(|v| std::env::var_os(v)).flat_map(|p| {
                ["Win64", "Win32"].map(|b| PathBuf::from(&p).join(r"Epic Games\Launcher\Portal\Binaries").join(b).join("EpicGamesLauncher.exe"))
            }))
            .find(|p| p.is_file()),
        _ => None,
    };
    // Not found: still named, so the page says which store starts it
    Some(found.map_or_else(|| if platform == STEAM { "steam".into() } else { "EpicGamesLauncher".into() }, |p| p.to_string_lossy().into_owned()))
}

/// The Epic launcher wherever it was installed: the program Windows opens com.epicgames.launcher:// links with.
fn epic_registered() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Registry::HKEY_CLASSES_ROOT;
        registry_string(HKEY_CLASSES_ROOT, r"com.epicgames.launcher\shell\open\command", "").and_then(|c| program_of(&c))
    }
    #[cfg(not(windows))]
    None
}

/// The program in a shell command: "C:\…\EpicGamesLauncher.exe" %1 -> C:\…\EpicGamesLauncher.exe
fn program_of(command: &str) -> Option<PathBuf> {
    let command = command.trim();
    let program = match command.strip_prefix('"') {
        Some(rest) => rest.split('"').next()?,
        None => command.to_ascii_lowercase().find(".exe").map(|at| &command[..at + 4]).unwrap_or(command),
    };
    Some(PathBuf::from(program)).filter(|p| !p.as_os_str().is_empty())
}

/// The address that has the store start a game.
pub fn launch_url(game: &Game) -> Result<String, String> {
    match game.platform() {
        STEAM if !game.str("steamAppId").is_empty() => Ok(format!("steam://rungameid/{}", game.str("steamAppId"))),
        EPIC if !game.str("epicApp").is_empty() => {
            let id = percent_encoding::utf8_percent_encode(game.str("epicApp"), percent_encoding::NON_ALPHANUMERIC).to_string();
            Ok(format!("com.epicgames.launcher://apps/{id}?action=launch&silent=true"))
        }
        p => Err(format!("This {p} game is missing its store ID. Scan your games again.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steam_manifests() {
        let dir = std::env::temp_dir().join("arcade-stores-test");
        let _ = fs::create_dir_all(dir.join("steamapps/common/Game Folder"));
        let acf = |id: &str, name: &str, flags: &str| format!("\"AppState\"\n{{\n\t\"appid\"\t\t\"{id}\"\n\t\"name\"\t\t\"{name}\"\n\t\"StateFlags\"\t\t\"{flags}\"\n\t\"installdir\"\t\t\"Game Folder\"\n\t\"UserConfig\"\n\t{{\n\t\t\"name\"\t\t\"inner\"\n\t}}\n}}\n");
        let g = steam_game(&dir, &acf("413150", "Stardew Valley™", "4")).unwrap();
        assert_eq!((g.title(), g.platform(), g.str("steamAppId")), ("Stardew Valley", STEAM, "413150"));
        assert_eq!(steam_game(&dir, &acf("977950", "appid_977950", "6")).unwrap().title(), "Game Folder");
        assert!(steam_game(&dir, &acf("228980", "Steamworks Common Redistributables", "4")).is_none());
        assert!(steam_game(&dir, &acf("1493710", "Proton Experimental", "4")).is_none());
        assert!(steam_game(&dir, &acf("10", "Downloading", "1026")).is_none());
        assert_eq!(launch_url(&g).unwrap(), "steam://rungameid/413150");

        let mut rec = HashMap::new();
        add_localconfig(&mut rec, "\"UserLocalConfigStore\"\n{\n\"Software\"\n{\n\"Valve\"\n{\n\"Steam\"\n{\n\"apps\"\n{\n\"413150\"\n{\n\"LastPlayed\"\t\t\"1656544469\"\n\"Playtime\"\t\t\"806\"\n}\n}\n}\n}\n}\n}\n");
        assert_eq!(rec["413150"].seconds, 806.0 * 60.0);
        assert!(rec["413150"].last_played.as_deref().is_some_and(|l| l.starts_with("2022-06-29")));

        // A quoted brace is a value, not a block: the records after it are still read
        let mut rec = HashMap::new();
        add_localconfig(&mut rec, r#""S" { "apps" { "10" { "LaunchOptions" "}" "Web" "{" "Playtime" "5" } "20" { "Playtime" "7" } } }"#);
        assert_eq!((rec["10"].seconds, rec["20"].seconds), (300.0, 420.0));
        assert_eq!(program_of(r#""D:\Epic\Launcher\EpicGamesLauncher.exe" %1"#), Some(PathBuf::from(r"D:\Epic\Launcher\EpicGamesLauncher.exe")));
        assert_eq!(program_of(r"D:\Epic\EpicGamesLauncher.exe %1"), Some(PathBuf::from(r"D:\Epic\EpicGamesLauncher.exe")));

        let lib = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"E:\\\\Steam\"\n\t}\n}";
        let mut paths = Vec::new();
        vdf_walk(lib, &mut |_, k, v| if k == "path" { paths.push(v.to_string()) });
        assert_eq!(paths, vec![r"E:\Steam"]);
    }

    #[test]
    fn epic_items() {
        let dir = std::env::temp_dir();
        let item = |app: &str, main: &str, cats: &[&str]| {
            serde_json::json!({ "DisplayName": "Hades®", "AppName": app, "MainGameAppName": main, "CatalogNamespace": "min", "CatalogItemId": "abc123",
                "InstallLocation": dir.to_string_lossy(), "AppCategories": cats, "bIsIncompleteInstall": false })
        };
        let g = epic_game(item("Min", "Min", &["public", "games", "applications"]).as_object().unwrap()).unwrap();
        assert_eq!((g.title(), g.platform()), ("Hades", EPIC));
        assert_eq!(launch_url(&g).unwrap(), "com.epicgames.launcher://apps/min%3Aabc123%3AMin?action=launch&silent=true");
        assert!(epic_game(item("MinDlc", "Min", &["games"]).as_object().unwrap()).is_none());
        assert!(epic_game(item("UE", "UE", &["engines"]).as_object().unwrap()).is_none());
    }

    /// Lists this PC's installed store games: cargo test real_installs -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_installs() {
        let time = steam_playtime();
        for g in find() {
            let id = g.str("steamAppId");
            let (cover, hero) = steam_art(id);
            println!("{} | {} | {} | {} MB | {}h | cover {} hero {} | {}", g.platform(), g.title(), id, g.num("sizeOnDisk") as u64 / 1_000_000, time.get(id).map_or(0.0, |r| (r.seconds / 360.0).round() / 10.0), cover.is_some(), hero.is_some(), launch_url(&g).unwrap());
        }
        println!("clients: {:?} {:?}", client(STEAM), client(EPIC));
    }
}
