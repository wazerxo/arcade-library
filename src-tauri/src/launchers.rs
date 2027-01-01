//! The emulators the player added in Settings: any program, for any consoles, kept in settings.launchers as
//! { id, exe, consoles: ["NES", …], args, cores: { "PSP": "….dll" } }. A console with several asks which one to use on each launch.
//! Consoles Arcade doesn't scan by itself are in settings.consoles as { name, folder, extensions }.
//!
//! Known programs are started the way each of them expects (by file name, whatever console they're used for);
//! any other gets the game's file, or the launch options typed in Settings.
use crate::{db::{Db, GameExt}, retro};
use serde_json::{json, Map, Value};
use std::path::Path;

pub struct Launcher {
    pub id: String,
    pub exe: String,
    pub consoles: Vec<String>,
    /// Extra launch options. With {game}, {name} or {folder} in them they are the whole command line.
    pub args: String,
    /// RetroArch only: the core for a console, instead of the best installed one (console -> file)
    pub cores: Map<String, Value>,
    /// Arcade 3.0.1 kept one core for all of an emulator's consoles
    pub core: String,
    /// Set for a RetroArch whose program goes by another name
    pub retroarch: bool,
}
impl Launcher {
    /// The core set for a console. 3.0.1's single one only counts where it can be meant: for an emulator with one
    /// console, or a console Arcade knows no core for. Otherwise a core picked for PSP would also run NES.
    fn core_for(&self, platform: &str) -> String {
        let own = self.cores.get(platform).and_then(Value::as_str).unwrap_or("").trim();
        if !own.is_empty() {
            return own.to_string();
        }
        let alone = self.consoles.iter().filter(|c| *c != "RetroArch").count() <= 1;
        if alone || retro::by_platform(platform).is_none() { self.core.clone() } else { String::new() }
    }
    fn kind(&self) -> Kind {
        if self.retroarch { Kind::RetroArch } else { kind(&self.exe) }
    }
}

fn text(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or("").trim().to_string()
}

pub fn all(db: &Db) -> Vec<Launcher> {
    let list = db.settings.get("launchers").and_then(Value::as_array);
    list.into_iter()
        .flatten()
        .map(|v| Launcher {
            id: text(v, "id"),
            exe: text(v, "exe"),
            consoles: v["consoles"].as_array().into_iter().flatten().filter_map(|c| c.as_str().map(String::from)).collect(),
            args: text(v, "args"),
            cores: v["cores"].as_object().cloned().unwrap_or_default(),
            core: text(v, "core"),
            retroarch: v["retroarch"] == true,
        })
        .filter(|l| !l.exe.is_empty())
        .collect()
}

/// The emulators for a console, in the order they were added. "GameCube / Wii" is how very old libraries
/// called Dolphin's games.
pub fn for_console(db: &Db, platform: &str) -> Vec<Launcher> {
    let plays = |l: &Launcher| l.consoles.iter().any(|c| c == platform || (platform == "GameCube / Wii" && (c == "GameCube" || c == "Wii")));
    all(db).into_iter().filter(plays).collect()
}

/// console -> its emulators' paths, as playtime.rs and addons.rs read them. RetroArch is also listed under its
/// own name, as its records don't tell consoles apart.
pub fn by_console(db: &Db) -> Map<String, Value> {
    let mut map: Map<String, Value> = Map::new();
    for l in all(db) {
        let own = (l.kind() == Kind::RetroArch).then(|| "RetroArch".to_string());
        for c in l.consoles.iter().cloned().chain(own) {
            if let Some(list) = map.entry(c).or_insert_with(|| json!([])).as_array_mut() {
                if !list.iter().any(|e| e == l.exe.as_str()) {
                    list.push(l.exe.clone().into());
                }
            }
        }
    }
    map
}
/// The paths kept for a console in by_console's map (a single path counts too).
pub fn paths<'a>(map: &'a Map<String, Value>, console: &str) -> Vec<&'a str> {
    let list = match map.get(console) {
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).collect(),
        Some(Value::String(s)) => vec![s.as_str()],
        _ => Vec::new(),
    };
    list.into_iter().filter(|p| !p.is_empty()).collect()
}

/// RetroArch's path, for its game databases.
pub fn retroarch(db: &Db) -> String {
    all(db).into_iter().find(|l| l.kind() == Kind::RetroArch).map(|l| l.exe).unwrap_or_default()
}

/// Libraries from before 3.1 kept one path per console: those become the list, once.
pub fn from_old_settings(settings: &mut Map<String, Value>) {
    if settings.get("launchers").is_some_and(Value::is_array) {
        return;
    }
    let old = settings.get("emulators").and_then(Value::as_object).cloned().unwrap_or_default();
    let path = |key: &str| old.get(key).and_then(Value::as_str).unwrap_or("").trim().to_string();
    let mut list: Vec<Value> = Vec::new();
    for key in ["3DS", "DS", "GameCube", "Wii", "Wii U", "Switch", "Switch 2 · Fritchii", "Switch 2 · Lichii", "PS2", "PS3", "Xbox", "Xbox 360", "RetroArch"] {
        let exe = path(key);
        if exe.is_empty() {
            continue;
        }
        let consoles: Vec<&str> = match key {
            "RetroArch" => retro::SYSTEMS.iter().map(|s| s.platform).chain(["RetroArch"]).collect(),
            k => vec![k.split(" · ").next().unwrap_or(k)],
        };
        // These consoles' games were started with these options whatever the program was called
        let args = match (key, kind(&exe)) {
            ("RetroArch", Kind::RetroArch) | ("Wii U", Kind::Cemu) | ("PS2", Kind::Pcsx2) | ("PS3", Kind::Rpcs3) | ("Xbox", Kind::Xemu) => "",
            ("Wii U", _) => "-g {game}",
            ("PS2", _) => "-batch -- {game}",
            ("PS3", _) => "--no-gui {game}",
            ("Xbox", _) => "-dvd_path {game}",
            _ => "",
        };
        // One program set for two consoles (Dolphin) is one emulator
        // (a RetroArch under another name is started in its own way, so it stays an emulator of its own)
        let renamed = key == "RetroArch" && kind(&exe) != Kind::RetroArch;
        let same = list.iter_mut().filter(|_| !renamed).find(|l| l["exe"].as_str().is_some_and(|e| e.eq_ignore_ascii_case(&exe)) && l["args"] == args);
        if let Some(have) = same.and_then(|l| l["consoles"].as_array_mut()) {
            for c in consoles {
                if !have.iter().any(|h| h == c) {
                    have.push(c.into());
                }
            }
            continue;
        }
        list.push(json!({ "id": format!("e{}", list.len() + 1), "exe": exe, "consoles": consoles, "args": args, "core": "", "retroarch": key == "RetroArch" }));
    }
    settings.insert("launchers".into(), Value::Array(list));
}

#[derive(PartialEq, Clone, Copy, Debug)]
enum Kind {
    RetroArch,
    Cemu,
    Pcsx2,
    Rpcs3,
    Xemu,
    Mame,
    Other,
}
fn kind(exe: &str) -> Kind {
    // The file's name on either system ("net.pcsx2.PCSX2" is its Flatpak)
    let name = exe.rsplit(['/', '\\']).next().unwrap_or("").to_lowercase();
    let has = |n: &str| name.contains(n);
    // The name on its own, not the end of another one: "psxemu" isn't xemu
    let word = |n: &str| name.match_indices(n).any(|(at, _)| !name[..at].ends_with(|c: char| c.is_alphanumeric()));
    if has("retroarch") {
        Kind::RetroArch
    } else if word("cemu") {
        Kind::Cemu
    } else if has("pcsx2") {
        Kind::Pcsx2
    } else if has("rpcs3") {
        Kind::Rpcs3
    } else if word("xemu") {
        Kind::Xemu
    } else if name.starts_with("mame") {
        Kind::Mame
    } else {
        Kind::Other
    }
}

/// Words separated by spaces; "quotes" keep one together.
fn split(line: &str) -> Vec<String> {
    let (mut out, mut word, mut quoted, mut any) = (Vec::new(), String::new(), false, false);
    for c in line.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                any = true;
            }
            c if c.is_whitespace() && !quoted => {
                if any {
                    out.push(std::mem::take(&mut word));
                }
                any = false;
            }
            c => {
                word.push(c);
                any = true;
            }
        }
    }
    if any {
        out.push(word);
    }
    out
}

/// The command line that starts this game (`game` is its file or folder).
pub fn command(l: &Launcher, platform: &str, game: &str, old_core: impl Fn(&str) -> String) -> Result<Vec<String>, String> {
    let file = Path::new(game);
    let stem = || file.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let folder = || file.parent().map(|d| d.to_string_lossy().into_owned()).unwrap_or_default();
    let mut args = split(&l.args);
    if ["{game}", "{name}", "{folder}"].iter().any(|k| l.args.contains(k)) {
        // Filled in after splitting, so spaces in the path don't matter
        for a in &mut args {
            *a = fill(a, &[("{game}", game), ("{name}", &stem()), ("{folder}", &folder())]);
        }
        return Ok(args);
    }
    let own: Vec<String> = match l.kind() {
        Kind::Cemu => vec!["-g".into(), game.into()],
        // -batch: PCSX2 closes with the game, so the session ends when the player stops playing
        Kind::Pcsx2 => vec!["-batch".into(), "--".into(), game.into()],
        // --no-gui: RPCS3 boots straight into the game and closes with it
        Kind::Rpcs3 => vec!["--no-gui".into(), game.into()],
        Kind::Xemu => vec!["-dvd_path".into(), game.into()],
        // MAME knows its games by their short name, in a folder of sets
        Kind::Mame => vec!["-rompath".into(), folder(), stem()],
        Kind::RetroArch => {
            let own = l.core_for(platform);
            let core = if !own.is_empty() {
                own
            } else if platform == "RetroArch" {
                old_core("RetroArch core")
            } else {
                old_core(&format!("RetroArch core · {platform}"))
            };
            if core.is_empty() && retro::by_platform(platform).is_none() {
                return Err(format!("RetroArch needs to know which core plays {platform}. Choose one in Settings › Consoles and emulators."));
            }
            vec!["-L".into(), retro::core_path(&l.exe, platform, &core)?, game.into()]
        }
        Kind::Other => vec![game.into()],
    };
    args.extend(own);
    Ok(args)
}
/// Every key replaced in one pass, so a game called "{name}" stays as it is.
fn fill(s: &str, keys: &[(&str, &str)]) -> String {
    let (mut out, mut rest) = (String::new(), s);
    'next: while let Some(c) = rest.chars().next() {
        for (k, v) in keys {
            if let Some(after) = rest.strip_prefix(k) {
                out.push_str(v);
                rest = after;
                continue 'next;
            }
        }
        out.push(c);
        rest = &rest[c.len_utf8()..];
    }
    out
}

/// A console added by the player: where its games are, and which files are games.
pub struct Console {
    pub name: String,
    pub folder: String,
    pub extensions: Vec<String>,
}
pub fn consoles(db: &Db) -> Vec<Console> {
    let dotted = |e: &str| format!(".{}", e.trim().trim_start_matches(['*', '.']).to_lowercase());
    db.settings
        .get("consoles")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|v| Console {
            name: text(v, "name"),
            folder: text(v, "folder"),
            extensions: v["extensions"].as_array().into_iter().flatten().filter_map(Value::as_str).map(dotted).filter(|e| e.len() > 1).collect(),
        })
        .filter(|c| !c.name.is_empty())
        .collect()
}

/// Emulators of a game's console, for its page and the error when there is none.
pub fn paths_for(db: &Db, game: &crate::db::Game) -> Vec<String> {
    for_console(db, game.platform()).into_iter().map(|l| l.exe).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn emu(exe: &str, args: &str) -> Launcher {
        Launcher { id: "e1".into(), exe: exe.into(), consoles: vec![], args: args.into(), cores: Map::new(), core: String::new(), retroarch: false }
    }
    fn line(exe: &str, args: &str, platform: &str, game: &str) -> Vec<String> {
        command(&emu(exe, args), platform, game, |_| String::new()).unwrap()
    }

    #[test]
    fn starts_each_program_its_own_way() {
        let game = "/games/My Game.iso";
        assert_eq!(line("/x/anything.exe", "", "3DS", game), [game]);
        assert_eq!(line("/x/Cemu.exe", "-f", "Wii U", game), ["-f", "-g", game]);
        assert_eq!(line("/x/pcsx2-qt.exe", "", "PS2", game), ["-batch", "--", game]);
        assert_eq!(line("/x/mame.exe", "", "Arcade", "/roms/sf2.zip"), ["-rompath", "/roms", "sf2"]);
        assert_eq!(line("/x/emu", "--run \"{game}\" --title={name} \"two words\"", "PSP", game), ["--run", game, "--title=My Game", "two words"]);
        assert_eq!(line("/x/emu", "{game}", "PSP", "/g/{name}.iso"), ["/g/{name}.iso"]);
        assert!(command(&emu("/x/retroarch.exe", ""), "PSP", game, |_| String::new()).is_err());
    }

    #[test]
    fn old_paths_become_the_list() {
        let mut s = json!({ "emulators": { "3DS": "/e/azahar", "GameCube": "/e/Dolphin", "Wii": "/e/dolphin", "DS": "", "PS2": "/e/play",
            "Switch 2 · Fritchii": "/e/fritchii", "Switch 2 · Lichii": "/e/lichii", "RetroArch": "/e/retroarch" } }).as_object().unwrap().clone();
        from_old_settings(&mut s);
        let once = s.clone();
        from_old_settings(&mut s);
        assert_eq!(once, s);
        let db = Db::from_value(json!({ "settings": s, "pathsChecked": true }));
        assert_eq!(all(&db).len(), 6);
        assert_eq!(for_console(&db, "Wii")[0].exe, "/e/Dolphin");
        assert_eq!(for_console(&db, "Switch 2").len(), 2);
        assert_eq!(for_console(&db, "NES")[0].exe, "/e/retroarch");
        assert_eq!(for_console(&db, "PS2")[0].args, "-batch -- {game}");
        assert!(for_console(&db, "DS").is_empty());
        assert_eq!(paths(&by_console(&db), "RetroArch"), ["/e/retroarch"]);
    }

    #[test]
    fn a_core_stays_with_its_console() {
        let dir = std::env::temp_dir().join(format!("arcade-cores-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("cores")).unwrap();
        let core = |n: &str| dir.join("cores").join(format!("{n}_libretro.{}", std::env::consts::DLL_EXTENSION)).to_string_lossy().into_owned();
        for n in ["mesen", "ppsspp"] {
            std::fs::write(core(n), "").unwrap();
        }
        let exe = dir.join("retroarch.exe").to_string_lossy().into_owned();
        let same = |a: &str, b: &str| assert_eq!(Path::new(a), Path::new(b));
        let run = |l: &Launcher, p: &str| command(l, p, "/g/x", |_| String::new()).unwrap()[1].clone();
        let mut l = Launcher { consoles: vec!["NES".into(), "PSP".into()], ..emu(&exe, "") };
        l.cores.insert("PSP".into(), core("ppsspp").into());
        same(&run(&l, "PSP"), &core("ppsspp"));
        same(&run(&l, "NES"), &core("mesen"));
        // 3.0.1's one core for everything
        l.cores.clear();
        l.core = core("ppsspp");
        same(&run(&l, "PSP"), &core("ppsspp"));
        same(&run(&l, "NES"), &core("mesen"));
        l.consoles = vec!["NES".into()];
        same(&run(&l, "NES"), &core("ppsspp"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_the_program_itself_is_recognised() {
        for (exe, is) in [("psxemu.exe", Kind::Other), ("dcemu.exe", Kind::Other), ("msxemu", Kind::Other), ("Cemu_2.6.exe", Kind::Cemu), ("xemu-lightgun.exe", Kind::Xemu), ("info.cemu.Cemu", Kind::Cemu), ("app.xemu.xemu", Kind::Xemu)] {
            assert_eq!(kind(exe), is, "{exe}");
        }
    }

    #[test]
    fn a_renamed_retroarch_keeps_its_way_of_starting() {
        let mut s = json!({ "emulators": { "DS": "/e/ra.exe", "RetroArch": "/e/ra.exe" } }).as_object().unwrap().clone();
        from_old_settings(&mut s);
        let db = Db::from_value(json!({ "settings": s, "pathsChecked": true }));
        assert!(for_console(&db, "NES")[0].retroarch && !for_console(&db, "DS")[0].retroarch);
    }

    #[test]
    fn removed_emulators_stay_removed() {
        // An emptied list isn't filled again from the old paths
        let db = Db::from_value(json!({ "settings": { "launchers": [], "emulators": { "3DS": "/e/azahar" } }, "pathsChecked": true }));
        assert!(all(&db).is_empty());
    }
}
