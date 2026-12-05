//! Recomps: PC versions of console games rebuilt from the game's own code (static recompilations), installed and
//! kept up to date by Recomp Launcher (recomplauncher.com). Arcade lists them as the "Recomp" console and starts
//! them through the launcher, as the launcher's own shortcuts do (`recomplauncher --play <id>`), so the launcher
//! still prepares, updates and times them. Everything here only reads the launcher's files.
//!  - The launcher's library.json: each installed recomp's folder, program, playtime and the dump it was built from.
//!  - Its catalog cache (cache/pc-catalog.json): the original game's name and IGDB id, for the title and art.
//!  - recomplauncher.json in a recomp's folder: how to start it, for recomps the launcher doesn't list.
use crate::text::re;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

pub const PLATFORM: &str = "Recomp";
/// The launcher's app ID, the name of its data folder.
const APP_ID: &str = "com.recomplauncher.app";
const MANIFEST: &str = "recomplauncher.json";

/// One installed recomp.
pub struct Recomp {
    /// The launcher's ID for it (its folder name when the launcher doesn't list it)
    pub id: String,
    pub dir: PathBuf,
    /// The recomp's own name ("MKW Recomp"), for choosing it when the game is played
    pub name: String,
    /// The original game's name, from the launcher's catalog
    pub game: Option<String>,
    /// The console the original game is for, as Arcade names it ("Switch 2")
    pub origin: Option<String>,
    /// The recomp's own name, without "Recomp" ("MKW Recomp" -> "MKW")
    pub label: String,
    /// The dump it was built from, whose name names the game ("Mario Kart World + Update 1.8.0.nup")
    pub source: Option<PathBuf>,
    pub igdb: Option<i64>,
    pub version: String,
    /// The program the launcher runs, for starting it without the launcher
    pub program: Option<PathBuf>,
}

fn read_json(file: &Path) -> Option<Value> {
    serde_json::from_str(fs::read_to_string(file).ok()?.trim_start_matches('\u{feff}')).ok()
}
/// A folder as a comparison key: the same whichever slashes or letter case it was written with.
fn dir_key(p: &Path) -> String {
    std::path::absolute(p).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().replace('\\', "/").trim_end_matches('/').to_lowercase()
}

/// The launcher's library.json: in its app data folder (Windows: %APPDATA%; Linux: ~/.local/share or ~/.config).
pub fn library_file(app_data: &Path) -> Option<PathBuf> {
    [Some(app_data.join(APP_ID))]
        .into_iter()
        .chain(crate::playtime::linux_dirs("config", APP_ID, ""))
        .flatten()
        .map(|d| d.join("library.json"))
        .find(|f| f.is_file())
}
/// The installed recomps the launcher lists, by ID.
fn installed(app_data: &Path) -> (Option<PathBuf>, serde_json::Map<String, Value>) {
    let file = library_file(app_data);
    let mut library = file.as_deref().and_then(read_json).unwrap_or_default();
    let list = library.get_mut("installed").and_then(Value::as_object_mut).map(std::mem::take).unwrap_or_default();
    (file, list)
}

/// What the catalog says about a recomp's original game.
#[derive(Clone, Default)]
struct Original {
    name: Option<String>,
    igdb: Option<i64>,
    origin: Option<String>,
}

/// Recomps the launcher's catalog doesn't describe, by ID: the game, its IGDB id and its console.
const KNOWN: [(&str, &str, i64, &str); 1] = [("longshot", "The Legend of Zelda: Ocarina of Time", 405460, "Switch 2")];

/// Arcade's name for a console in the catalog ("switch2" -> "Switch 2").
fn console(origin: &str) -> Option<String> {
    let name = match origin.to_lowercase().replace([' ', '-', '_'], "").as_str() {
        "switch2" => "Switch 2",
        "switch" => "Switch",
        "wiiu" => "Wii U",
        "wii" => "Wii",
        "gamecube" | "gc" | "ngc" => "GameCube",
        "3ds" => "3DS",
        "ds" | "nds" => "DS",
        "ps1" | "psx" | "playstation" => "PS1",
        "ps2" => "PS2",
        "ps3" => "PS3",
        "xbox" => "Xbox",
        "xbox360" | "x360" => "Xbox 360",
        "n64" => "N64",
        "snes" => "SNES",
        "nes" => "NES",
        "gba" => "Game Boy Advance",
        "genesis" | "megadrive" => "Genesis",
        _ => return None,
    };
    Some(name.to_string())
}

/// The original game of each recomp in the launcher's catalog, by ID and by repository.
/// The built-in ones (KNOWN) count even without the launcher.
fn catalog(launcher_dir: Option<&Path>) -> HashMap<String, Original> {
    let mut out: HashMap<String, Original> = KNOWN
        .iter()
        .map(|(id, name, igdb, origin)| (id.to_string(), Original { name: Some(name.to_string()), igdb: Some(*igdb), origin: Some(origin.to_string()) }))
        .collect();
    let Some(catalog) = launcher_dir.and_then(|d| read_json(&d.join("cache").join("pc-catalog.json"))) else { return out };
    for app in catalog["apps"].as_array().into_iter().flatten() {
        let entry = Original {
            name: app["game"].as_str().or_else(|| app["about"]["name"].as_str()).filter(|n| !n.is_empty()).map(String::from),
            igdb: app["about"]["igdb"].as_i64(),
            origin: app["origin"].as_str().and_then(console),
        };
        for key in [app["id"].as_str(), app["repo"].as_str()].into_iter().flatten().filter(|k| !k.trim().is_empty()) {
            out.insert(key.to_lowercase(), entry.clone());
        }
    }
    out
}

re!(RECOMP_WORDS, r"(?i)[\s:-]*\b(recompiled|recompilation|recomp|pc port|native port|pc)\b");
fn label(name: &str) -> String {
    let t = RECOMP_WORDS.replace_all(name, "");
    let t = t.trim().trim_matches(['-', ':', '_']).trim();
    // A repository or folder name ("super-odyssey") reads as words
    if t.contains(char::is_whitespace) || !t.contains(['-', '_']) {
        return t.to_string();
    }
    let capital = |w: &str| {
        let mut c = w.chars();
        c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
    };
    t.split(['-', '_']).filter(|w| !w.is_empty()).map(capital).collect::<Vec<_>>().join(" ")
}

/// Every installed recomp: those Recomp Launcher lists, then folders in the ROM folder with a recomplauncher.json
/// that it doesn't.
pub fn find(root: &Path, app_data: &Path) -> Vec<Recomp> {
    let mut out: Vec<Recomp> = Vec::new();
    let (file, list) = installed(app_data);
    let known = catalog(file.as_deref().and_then(Path::parent));
    for (id, r) in &list {
        let Some(dir) = r["path"].as_str().map(PathBuf::from).filter(|d| d.is_dir()) else { continue };
        let manifest = read_json(&dir.join(MANIFEST)).unwrap_or_default();
        let repo = r["repo"].as_str().unwrap_or("").to_lowercase();
        let original = known.get(&id.to_lowercase()).or_else(|| known.get(&repo).filter(|_| !repo.is_empty())).cloned().unwrap_or_default();
        let name = r["name"].as_str().or(manifest["name"].as_str()).unwrap_or(id);
        let program = r["exe"].as_str().filter(|e| !e.is_empty()).map(|e| dir.join(e)); // join keeps an absolute path as it is
        out.push(Recomp {
            id: id.clone(),
            name: name.to_string(),
            game: original.name,
            origin: original.origin,
            label: label(name),
            source: r["setup_inputs"]["game"].as_str().map(PathBuf::from),
            igdb: original.igdb,
            version: r["version"].as_str().unwrap_or("").to_string(),
            program,
            dir,
        });
    }
    if root.as_os_str().is_empty() {
        return out;
    }
    let listed: Vec<String> = out.iter().map(|r| dir_key(&r.dir)).collect();
    let mut dirs: Vec<PathBuf> = fs::read_dir(root).into_iter().flatten().flatten().map(|e| e.path()).filter(|d| d.join(MANIFEST).is_file()).collect();
    dirs.sort();
    for dir in dirs {
        if listed.contains(&dir_key(&dir)) {
            continue;
        }
        let manifest = read_json(&dir.join(MANIFEST)).unwrap_or_default();
        let folder = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let repo_name = manifest["repo"].as_str().and_then(|r| r.rsplit('/').next()).map(String::from);
        let name = manifest["name"].as_str().map(String::from).or(repo_name).unwrap_or_else(|| folder.clone());
        // By its folder, else by the repository its manifest names ("owner/name", or just "name")
        let repo = manifest["repo"].as_str().unwrap_or("").to_lowercase();
        let original = [folder.to_lowercase(), repo.clone(), repo.rsplit('/').next().unwrap_or("").to_string()]
            .iter()
            .filter(|k| !k.is_empty())
            .find_map(|k| known.get(k))
            .cloned()
            .unwrap_or_default();
        out.push(Recomp {
            label: label(&name),
            name: if name.contains(char::is_whitespace) { name } else { label(&name) },
            game: original.name,
            origin: original.origin,
            igdb: original.igdb,
            id: folder,
            source: None,
            version: String::new(),
            program: None,
            dir,
        });
    }
    out
}

impl Recomp {
    /// What a game keeps about each of its recomps, to offer it and start it.
    pub fn to_value(&self) -> Value {
        let mut v = serde_json::json!({ "id": self.id, "name": self.name, "dir": self.dir.to_string_lossy() });
        if !self.version.is_empty() {
            v["version"] = self.version.clone().into();
        }
        if let Some(p) = &self.program {
            v["program"] = p.to_string_lossy().into_owned().into();
        }
        v
    }
}

/// The playtime the launcher recorded for each recomp, by ID: (seconds, last played as Unix seconds).
pub fn playtime(app_data: &Path) -> HashMap<String, (u64, u64)> {
    installed(app_data)
        .1
        .into_iter()
        .map(|(id, r)| (id, (r["played_secs"].as_u64().unwrap_or(0), r["last_played"].as_u64().unwrap_or(0))))
        .collect()
}

/// Where Recomp Launcher is: the path set in Settings, else where it's usually installed.
pub fn launcher(setting: &str) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = vec![PathBuf::from(setting)].into_iter().filter(|_| !setting.is_empty()).collect();
    if cfg!(windows) {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(PathBuf::from(local).join("RecompLauncher").join("recomplauncher.exe"));
        }
    } else {
        let home = std::env::var_os("HOME").map(PathBuf::from);
        // Installed programs on the PATH, and AppImages kept in ~/Applications or the home folder
        let path_dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
        candidates.extend(path_dirs.iter().map(|d| d.join("recomplauncher")));
        for dir in [home.as_ref().map(|h| h.join("Applications")), home.clone(), home.as_ref().map(|h| h.join("Downloads"))].into_iter().flatten() {
            let mut images: Vec<PathBuf> = fs::read_dir(&dir)
                .into_iter()
                .flatten()
                .flatten()
                .map(|e| e.path())
                .filter(|p| {
                    let n = p.file_name().map(|n| n.to_string_lossy().to_lowercase().replace(['-', '_', ' ', '.'], "")).unwrap_or_default();
                    n.starts_with("recomplauncher") && n.ends_with("appimage")
                })
                .collect();
            images.sort();
            candidates.extend(images.into_iter().rev()); // the newest version's name sorts last
        }
        candidates.extend(["/opt/RecompLauncher/recomplauncher", "/usr/bin/recomplauncher"].map(PathBuf::from));
    }
    candidates.into_iter().find(|p| p.is_file())
}

/// True when Recomp Launcher lists this recomp, so it can start it.
pub fn launcher_has(app_data: &Path, id: &str) -> bool {
    !id.is_empty() && installed(app_data).1.contains_key(id)
}

/// How to start a recomp without the launcher: its program for this system, with the arguments and settings its
/// recomplauncher.json gives, when they only need the recomp's own folders.
pub struct Direct {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}
fn runs_here(file: &Path) -> bool {
    let ext = file.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let windows = matches!(ext.as_str(), "exe" | "bat" | "cmd");
    file.is_file() && if cfg!(windows) { windows } else { !windows && ext != "app" && ext != "dll" }
}
pub fn direct(dir: &Path, program: Option<&Path>) -> Result<Direct, String> {
    const NEEDS_LAUNCHER: &str = "Arcade starts this recomp through Recomp Launcher. Install it from recomplauncher.com, or set where it is in Settings.";
    let manifest = read_json(&dir.join(MANIFEST)).unwrap_or_default();
    let start = &manifest["start"];
    let listed: Vec<PathBuf> = match &start["program"] {
        Value::String(p) => vec![dir.join(p)],
        Value::Array(list) => list.iter().filter_map(Value::as_str).map(|p| dir.join(p)).collect(),
        _ => Vec::new(),
    };
    let program = listed.into_iter().chain(program.map(Path::to_path_buf)).find(|p| runs_here(p)).ok_or(NEEDS_LAUNCHER)?;
    let fill = |text: &str| -> Result<String, String> {
        let out = text.replace("{install}", &dir.to_string_lossy()).replace("{data}", &dir.join("recompdata").to_string_lossy());
        // Other places ({config}, {local}, the game dump...) are the launcher's to fill in
        if out.contains('{') { Err(NEEDS_LAUNCHER.to_string()) } else { Ok(out) }
    };
    let args = start["args"].as_array().into_iter().flatten().filter_map(Value::as_str).map(fill).collect::<Result<Vec<_>, _>>()?;
    let mut env = Vec::new();
    for (key, value) in start["env"].as_object().into_iter().flatten() {
        if let Some(v) = value.as_str() {
            env.push((key.clone(), fill(v)?));
        }
    }
    Ok(Direct { program, args, env })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels() {
        assert_eq!(label("MKW Recomp"), "MKW");
        assert_eq!(label("Mario Kart World Recompiled"), "Mario Kart World");
        assert_eq!(label("Super Odyssey PC Recomp"), "Super Odyssey");
        assert_eq!(label("Savage Wind"), "Savage Wind");
        assert_eq!(label("super-odyssey-pc-recomp"), "Super Odyssey");
    }

    #[test]
    fn finds_recomps() {
        let base = std::env::temp_dir().join(format!("arcade-recomp-{}", std::process::id()));
        let (app_data, roms) = (base.join("appdata"), base.join("roms"));
        let launcher = app_data.join(APP_ID);
        let (listed, loose) = (roms.join("mkw-recomp"), roms.join("odyssey"));
        for d in [launcher.join("cache"), listed.clone(), loose.clone(), roms.join("switch")] {
            fs::create_dir_all(d).unwrap();
        }
        let library = serde_json::json!({ "installed": { "mkw-recomp": {
            "name": "MKW Recomp", "repo": "a/mkw-recomp", "path": listed, "exe": "mkw.exe", "version": "0.1.22",
            "played_secs": 294, "last_played": 1796166450u64, "setup_inputs": { "game": "E:\\roms\\Mario Kart World + Update 1.8.0.nup" },
        } } });
        fs::write(launcher.join("library.json"), library.to_string()).unwrap();
        fs::write(launcher.join("cache").join("pc-catalog.json"), r#"{"apps":[{"id":"mkw-recomp","repo":"a/mkw-recomp","game":"Mario Kart World","about":{"igdb":338067}}]}"#).unwrap();
        fs::write(loose.join(MANIFEST), r#"{"name":"Super Odyssey PC Recomp","start":{"program":["Odyssey.exe","Odyssey.AppImage"],"args":["--play","{data}/x"],"env":{"A":"1"}}}"#).unwrap();

        let found = find(&roms, &app_data);
        assert_eq!(found.len(), 2);
        assert_eq!((found[0].id.as_str(), found[0].game.as_deref(), found[0].igdb, found[0].version.as_str()), ("mkw-recomp", Some("Mario Kart World"), Some(338067), "0.1.22"));
        assert_eq!((found[1].id.as_str(), found[1].label.as_str(), found[1].game.as_deref()), ("odyssey", "Super Odyssey", None));
        assert_eq!(playtime(&app_data)["mkw-recomp"], (294, 1796166450));
        assert!(launcher_has(&app_data, "mkw-recomp") && !launcher_has(&app_data, "odyssey"));

        // Without the launcher: the program for this system, with the manifest's arguments filled in
        assert!(direct(&loose, None).is_err());
        let program = if cfg!(windows) { "Odyssey.exe" } else { "Odyssey.AppImage" };
        fs::write(loose.join(program), "").unwrap();
        let d = direct(&loose, None).unwrap();
        assert_eq!(d.program, loose.join(program));
        assert_eq!(d.args, vec!["--play".to_string(), format!("{}/x", loose.join("recompdata").display())]);
        assert_eq!(d.env, vec![("A".to_string(), "1".to_string())]);
        fs::write(loose.join(MANIFEST), r#"{"start":{"program":"Odyssey.exe","args":["--profile","{config}/x"]}}"#).unwrap();
        assert!(direct(&loose, Some(&loose.join(program))).is_err());
        let _ = fs::remove_dir_all(&base);
    }
}
