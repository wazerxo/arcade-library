// Reads the playtime that each emulator records on its own, so games played outside Arcade
// still show their hours. Every reader is read-only.
use crate::db::{iso, iso_from_secs, Game, GameExt};
use crate::text::re;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

#[derive(Clone, Default)]
pub struct Rec {
    pub seconds: f64,
    pub last_played: Option<String>,
}
type Records = HashMap<String, Rec>;

fn read_bytes(file: &Path, offset: u64, len: usize) -> Option<Vec<u8>> {
    let mut f = fs::File::open(file).ok()?;
    f.seek(SeekFrom::Start(offset)).ok()?;
    let mut buf = vec![0; len];
    f.read_exact(&mut buf).ok()?;
    Some(buf)
}
fn hex64(b: &[u8]) -> String {
    format!("{:016X}", u64::from_le_bytes(b[..8].try_into().unwrap()))
}
fn ascii6(b: &[u8]) -> Option<String> {
    b.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()).then(|| String::from_utf8_lossy(b).into_owned())
}
/// ".xci" style extension, lower case, or "".
pub fn ext_of(path: &Path) -> String {
    path.extension().map(|e| format!(".{}", e.to_string_lossy().to_lowercase())).unwrap_or_default()
}

re!(NAME_ID, r"(?i)\[([0-9a-f]{16})\]");

// ---------- Game IDs from the ROM files ----------
// 3DS: title ID in the NCSD header. Switch 2 (.nup): title ID at 0xB0.
// GameCube/Wii: 6-character disc ID at the start of the disc image.
// Switch and Wii U: the title ID written in the file or folder name.
pub fn game_id(game: &Game) -> Option<String> {
    // Store games by their store's ID (Steam's playtime is kept by app ID)
    match game.platform() {
        crate::stores::STEAM => return Some(game.str("steamAppId").to_string()).filter(|id| !id.is_empty()),
        crate::stores::EPIC => return Some(game.str("epicApp").to_string()).filter(|id| !id.is_empty()),
        _ => {}
    }
    let path = Path::new(game.path()?);
    let ext = ext_of(path);
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let from_name = NAME_ID.captures(&name).map(|c| c[1].to_uppercase());
    match game.platform() {
        "3DS" if ext == ".cci" || ext == ".3ds" => read_bytes(path, 0x108, 8).map(|b| hex64(&b)),
        "Switch 2" => (if ext == ".nup" { read_bytes(path, 0xB0, 8).map(|b| hex64(&b)) } else { None }).or(from_name),
        "Switch" => from_name,
        // An unpacked Wii U game: the folder's name, else its meta.xml
        "Wii U" => from_name.or_else(|| {
            re!(META_ID, r"<title_id[^>]*>\s*([0-9A-Fa-f]{16})\s*<");
            let xml = fs::read_to_string(path.join("meta").join("meta.xml")).ok()?;
            META_ID.captures(&xml).map(|c| c[1].to_uppercase())
        }),
        "PS3" => crate::library::param_sfo(path).map(|(_, id)| id).filter(|id| !id.is_empty()),
        "DS" => crate::discs::ds_game_code(path),
        "PS2" if ext == ".iso" => crate::discs::ps2_serial(path),
        "Xbox" if ext == ".iso" || ext == ".xiso" => crate::discs::xbox_title_id(path),
        "GameCube" | "Wii" | "GameCube / Wii" => {
            let offset = match ext.as_str() {
                ".ciso" => 0x8000,
                ".rvz" | ".wia" => 0x58,
                ".wbfs" => 0x200,
                ".iso" | ".gcm" => 0,
                _ => return None,
            };
            read_bytes(path, offset, 6).and_then(|b| ascii6(&b))
        }
        _ => None,
    }
}

// ---------- Emulator record readers ----------
// Azahar and the Eden family (Eden, Fritchii, Lichii): pairs of u64 title ID + u64 seconds.
fn read_id_second_pairs(file: &Path) -> Records {
    let mut out = Records::new();
    let Ok(buf) = fs::read(file) else { return out };
    for chunk in buf.chunks_exact(16) {
        let seconds = u64::from_le_bytes(chunk[8..16].try_into().unwrap());
        out.insert(hex64(&chunk[..8]), Rec { seconds: seconds as f64, last_played: None });
    }
    out
}
// Eden family: cache/launched.json holds the last launch time of each title.
fn add_launch_times(records: &mut Records, file: &Path) {
    let Some(launched) = fs::read_to_string(file).ok().and_then(|t| serde_json::from_str::<Value>(t.trim_start_matches('\u{feff}')).ok()) else { return };
    let Some(map) = launched.as_object() else { return };
    for (id, info) in map {
        let ts = info.get("timestamp").and_then(|t| t.as_f64().or_else(|| t.as_str()?.trim().parse().ok())).unwrap_or(0.0);
        if let Some(record) = records.get_mut(&id.to_uppercase()) {
            if ts > 0.0 {
                record.last_played = iso_from_secs(ts);
            }
        }
    }
}
re!(DOLPHIN_LINE, r"(?im)^\s*([A-Z0-9]{6})\s*=\s*(0x[0-9a-f]+|\d+)\s*$");
// Dolphin: Config/TimePlayed.ini, one "GAMEID = 0x<milliseconds>" line per game.
fn read_dolphin(file: &Path) -> Records {
    let mut out = Records::new();
    let Ok(text) = fs::read_to_string(file) else { return out };
    for c in DOLPHIN_LINE.captures_iter(&text) {
        let v = &c[2];
        let ms = match v.strip_prefix("0x").or_else(|| v.strip_prefix("0X")) {
            Some(hex) => u128::from_str_radix(hex, 16).ok(),
            None => v.parse::<u128>().ok(),
        };
        if let Some(ms) = ms {
            out.insert(c[1].to_uppercase(), Rec { seconds: ms as f64 / 1000.0, last_played: None });
        }
    }
    out
}
// Cemu: the emulated Wii U's play statistics (PlayStats.dat). A u32 entry count, then 20-byte
// big-endian entries: title ID, minutes played, launch count, first and last launch day
// (days since 2000-01-01), padding.
fn read_cemu(file: &Path) -> Records {
    let mut out = Records::new();
    let Ok(buf) = fs::read(file) else { return out };
    if buf.len() < 4 {
        return out;
    }
    let u32be = |at: usize| u32::from_be_bytes(buf[at..at + 4].try_into().unwrap());
    let count = (u32be(0) as usize).min((buf.len() - 4) / 20);
    let epoch = chrono::NaiveDate::from_ymd_opt(2000, 1, 1).unwrap().and_hms_opt(0, 0, 0).unwrap().and_utc();
    for i in 0..count {
        let at = 4 + i * 20;
        let id = format!("{:08X}{:08X}", u32be(at), u32be(at + 4));
        let last_day = u16::from_be_bytes([buf[at + 16], buf[at + 17]]);
        out.insert(
            id,
            Rec {
                seconds: u32be(at + 8) as f64 * 60.0,
                last_played: (last_day > 0).then(|| iso(epoch + chrono::Duration::days(last_day as i64))),
            },
        );
    }
    out
}

// PCSX2: inis/playtime.dat, one line per disc: serial, seconds played, last played (Unix time).
fn read_pcsx2(file: &Path) -> Records {
    let mut out = Records::new();
    let Ok(text) = fs::read_to_string(file) else { return out };
    for line in text.lines() {
        let mut fields = line.split_whitespace();
        let (Some(serial), Some(seconds), Some(last)) = (fields.next(), fields.next(), fields.next()) else { continue };
        let (Ok(seconds), Ok(last)) = (seconds.parse::<u64>(), last.parse::<u64>()) else { continue };
        let last_played = if last > 0 { iso_from_secs(last as f64) } else { None };
        out.insert(serial.to_uppercase(), Rec { seconds: seconds as f64, last_played });
    }
    out
}

/// "2026-11-28T21:05:00" or "2026-11-28 21:05:00" in this PC's time zone, as the UTC form the library uses.
fn iso_from_local(text: &str) -> Option<String> {
    let text = text.trim().trim_matches('"').replace('T', " ");
    let time = chrono::NaiveDateTime::parse_from_str(text.get(..19)?, "%Y-%m-%d %H:%M:%S").ok()?;
    time.and_local_timezone(chrono::Local).earliest().map(|t| iso(t.with_timezone(&chrono::Utc)))
}

/// A .NET TimeSpan as text, "d.hh:mm:ss.fffffff" (the day and fraction parts are optional), in seconds.
fn timespan_secs(text: &str) -> Option<f64> {
    let mut parts = text.trim().split(':');
    let (h, m, s) = (parts.next()?, parts.next()?, parts.next()?);
    let (days, hours) = match h.split_once('.') {
        Some((d, h)) => (d.parse::<f64>().ok()?, h.parse::<f64>().ok()?),
        None => (0.0, h.parse::<f64>().ok()?),
    };
    let secs = days * 86400.0 + hours * 3600.0 + m.parse::<f64>().ok()? * 60.0 + s.parse::<f64>().ok()?;
    (parts.next().is_none() && secs.is_finite() && secs >= 0.0).then_some(secs)
}

// Ryujinx: games/<title ID>/gui/metadata.json with "timespan_played" (older builds: "time_played" in
// seconds) and "last_played_utc" (older builds: "last_played" in local time).
fn read_ryujinx(dir: &Path) -> Records {
    let mut out = Records::new();
    let Ok(rd) = fs::read_dir(dir.join("games")) else { return out };
    for entry in rd.flatten() {
        let id = entry.file_name().to_string_lossy().to_uppercase();
        if id.len() != 16 || !id.chars().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        let file = entry.path().join("gui").join("metadata.json");
        let Some(json) = fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str::<Value>(t.trim_start_matches('\u{feff}')).ok()) else { continue };
        let seconds = json["timespan_played"].as_str().and_then(timespan_secs).or_else(|| json["time_played"].as_f64()).unwrap_or(0.0);
        let last_played = json["last_played_utc"]
            .as_str()
            .and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok())
            .map(|t| iso(t.with_timezone(&chrono::Utc)))
            .or_else(|| json["last_played"].as_str().and_then(iso_from_local));
        if seconds > 0.0 || last_played.is_some() {
            out.insert(id, Rec { seconds, last_played });
        }
    }
    out
}

// RPCS3: GuiConfigs/persistent_settings.dat, an INI file with [Playtime] (title ID = milliseconds)
// and [LastPlayed] (title ID = date and time).
fn read_rpcs3(file: &Path) -> Records {
    let mut out = Records::new();
    let Ok(text) = fs::read_to_string(file) else { return out };
    let mut section = "";
    for line in text.lines().map(str::trim) {
        if let Some(name) = line.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
            section = name;
            continue;
        }
        let Some((id, value)) = line.split_once('=') else { continue };
        let (id, value) = (id.trim().to_uppercase(), value.trim().trim_matches('"'));
        match section {
            "Playtime" => {
                if let Ok(ms) = value.parse::<u64>() {
                    out.entry(id).or_default().seconds = ms as f64 / 1000.0;
                }
            }
            "LastPlayed" => out.entry(id).or_default().last_played = iso_from_local(value),
            _ => {}
        }
    }
    out
}

/// A path as a record key: the same whichever slashes or letter case it was written with.
fn path_record_key(path: &str) -> String {
    format!("path:{}", path.replace('\\', "/").trim_end_matches('/').to_lowercase())
}

// RPCS3 lists where each game it knows is stored (games.yml, "TITLEID: path"). That identifies disc
// images, which have no PARAM.SFO to read.
fn add_rpcs3_paths(records: &mut Records, file: &Path) {
    let Ok(text) = fs::read_to_string(file) else { return };
    for line in text.lines() {
        let Some((id, path)) = line.split_once(": ") else { continue };
        let id = id.trim().trim_matches('"').to_uppercase();
        if let Some(record) = records.get(&id).cloned() {
            records.insert(path_record_key(path.trim().trim_matches('"')), record);
        }
    }
}

// RetroArch: runtime logs, <logs>/<core>/<game file name>.lrtl (and <logs>/<name>.lrtl when it keeps
// one total for all cores), with "runtime": "H:MM:SS" and "last_played".
fn read_lrtl(file: &Path) -> Option<Rec> {
    let json: Value = serde_json::from_str(fs::read_to_string(file).ok()?.trim_start_matches('\u{feff}')).ok()?;
    let mut seconds = 0u64;
    for part in json.get("runtime")?.as_str()?.split(':') {
        seconds = seconds.checked_mul(60)?.checked_add(part.trim().parse::<u64>().ok()?)?; // a broken log can't overflow
    }
    let last_played = json.get("last_played").and_then(Value::as_str).and_then(iso_from_local);
    Some(Rec { seconds: seconds as f64, last_played })
}
fn add_lrtl(records: &mut Records, file: &Path) {
    if ext_of(file) != ".lrtl" {
        return;
    }
    let (Some(stem), Some(r)) = (file.file_stem(), read_lrtl(file)) else { return };
    let record = records.entry(format!("file:{}", stem.to_string_lossy().to_lowercase())).or_default();
    record.seconds += r.seconds; // time with different cores adds up
    if r.last_played > record.last_played {
        record.last_played = r.last_played;
    }
}
fn read_retroarch(logs: &Path) -> Records {
    let (mut total, mut per_core) = (Records::new(), Records::new());
    for path in fs::read_dir(logs).into_iter().flatten().flatten().map(|e| e.path()) {
        if path.is_dir() {
            for file in fs::read_dir(&path).into_iter().flatten().flatten() {
                add_lrtl(&mut per_core, &file.path());
            }
        } else {
            add_lrtl(&mut total, &path);
        }
    }
    for (key, r) in per_core {
        let record = total.entry(key).or_default();
        record.seconds = record.seconds.max(r.seconds);
        if r.last_played > record.last_played {
            record.last_played = r.last_played;
        }
    }
    total
}

/// The log folder set in retroarch.cfg, or the default "logs" inside the playlists folder.
fn retroarch_log_dir(dir: &Path) -> PathBuf {
    let config = fs::read_to_string(dir.join("retroarch.cfg")).unwrap_or_default();
    let setting = |name: &str| -> Option<PathBuf> {
        let value = config.lines().find_map(|l| {
            let (key, value) = l.split_once('=')?;
            (key.trim() == name).then(|| value.trim().trim_matches('"'))
        })?;
        if value.is_empty() || value == "default" {
            return None;
        }
        // ":\folder" means a folder next to retroarch.exe; on Linux "~/folder" is in the home folder
        Some(match (value.strip_prefix(':'), value.strip_prefix("~/").zip(std::env::var_os("HOME"))) {
            (Some(rest), _) => dir.join(rest.trim_start_matches(['\\', '/'])),
            (None, Some((rest, home))) => PathBuf::from(home).join(rest),
            (None, None) => PathBuf::from(value),
        })
    };
    setting("runtime_log_directory").unwrap_or_else(|| setting("playlist_directory").unwrap_or_else(|| dir.join("playlists")).join("logs"))
}

// ---------- Where each emulator keeps its data ----------
/// Linux only (nothing elsewhere): an emulator's per-user folder of one kind ("config" for ~/.config, "data"
/// for ~/.local/share, "cache" for ~/.cache), then the same folder inside its Flatpak (~/.var/app/<id>/...).
pub fn linux_dirs(kind: &str, name: &str, flatpak: &str) -> [Option<PathBuf>; 2] {
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|_| cfg!(target_os = "linux"));
    let Some(home) = home else { return [None, None] };
    let (var, default) = match kind {
        "config" => ("XDG_CONFIG_HOME", ".config"),
        "cache" => ("XDG_CACHE_HOME", ".cache"),
        _ => ("XDG_DATA_HOME", ".local/share"),
    };
    // An empty XDG variable counts as unset, as the XDG spec says
    let base = std::env::var_os(var).filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.join(default));
    [Some(base.join(name)), (!flatpak.is_empty()).then(|| home.join(".var/app").join(flatpak).join(kind).join(name))]
}
/// Azahar, Lime3DS and Citra's user folders.
pub fn azahar_dirs(exe_dir: Option<PathBuf>, app_data: &Path) -> Vec<PathBuf> {
    let windows = ["Azahar", "Lime3DS", "Citra"].map(|n| Some(app_data.join(n)));
    let linux = [("azahar-emu", "org.azahar_emu.Azahar"), ("lime3ds-emu", "io.github.lime3ds.Lime3DS"), ("citra-emu", "org.citra_emu.citra")].into_iter().flat_map(|(n, f)| linux_dirs("data", n, f));
    existing_dirs([exe_dir.map(|d| d.join("user"))].into_iter().chain(windows).chain(linux))
}
/// Cemu's folders (settings.xml, and mlc01 by default). On Linux settings are in ~/.config, mlc01 in ~/.local/share.
pub fn cemu_dirs(exe_dir: Option<PathBuf>, app_data: &Path) -> Vec<PathBuf> {
    let linux = ["config", "data"].into_iter().flat_map(|kind| linux_dirs(kind, "Cemu", "info.cemu.Cemu"));
    existing_dirs([exe_dir.clone(), exe_dir.map(|d| d.join("portable")), Some(app_data.join("Cemu"))].into_iter().chain(linux))
}
/// Dolphin's user folders (with Config and Wii inside). Linux splits them: ~/.local/share/dolphin-emu holds Wii,
/// ~/.config/dolphin-emu holds what Windows keeps in Config.
pub fn dolphin_dirs(exe_dir: Option<PathBuf>, app_data: &Path, documents: Option<&Path>) -> Vec<PathBuf> {
    let home = std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".dolphin-emu")).filter(|_| cfg!(target_os = "linux"));
    existing_dirs([exe_dir.map(|d| d.join("User")), Some(app_data.join("Dolphin Emulator")), documents.map(|d| d.join("Dolphin Emulator")), home].into_iter().chain(linux_dirs("data", "dolphin-emu", "org.DolphinEmu.dolphin-emu")))
}

// Portable folders next to the emulator first, then the usual per-user folders.
pub fn existing_dirs(candidates: impl IntoIterator<Item = Option<PathBuf>>) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for d in candidates.into_iter().flatten() {
        let d = std::path::absolute(&d).unwrap_or(d);
        if d.exists() && seen.insert(d.to_string_lossy().to_lowercase()) {
            out.push(d);
        }
    }
    out
}
re!(MLC_PATH, r"<mlc_path>([^<]+)</mlc_path>");
pub fn cemu_mlc_dirs(dirs: &[PathBuf]) -> Vec<Option<PathBuf>> {
    let mut out = Vec::new();
    for dir in dirs {
        if let Ok(xml) = fs::read_to_string(dir.join("settings.xml")) {
            if let Some(c) = MLC_PATH.captures(&xml) {
                // XML entities (&amp;) decoded, and a relative path is relative to Cemu's folder
                let raw = c[1].trim();
                let path = PathBuf::from(quick_xml::escape::unescape(raw).map(|s| s.into_owned()).unwrap_or_else(|_| raw.to_string()));
                out.push(Some(if path.is_relative() { dir.join(path) } else { path }));
            }
        }
        out.push(Some(dir.join("mlc01")));
    }
    out
}

/// platform -> (game ID -> record). When several emulators know the same game, the largest
/// playtime wins: Fritchii and Lichii start from a copy of Eden's data, so adding them up
/// would count the copied hours twice.
pub fn collect(app_data: &Path, documents: Option<&Path>, emulators: &Map<String, Value>) -> HashMap<&'static str, Records> {
    // The folders of a console's emulators: one None when it has none, as the usual per-user folders still count
    let exe_dirs = |keys: &[&str]| -> Vec<Option<PathBuf>> {
        let mut dirs: Vec<Option<PathBuf>> = Vec::new();
        for exe in keys.iter().flat_map(|k| crate::launchers::paths(emulators, k)) {
            let dir = Path::new(exe).parent().map(Path::to_path_buf);
            if dir.is_some() && !dirs.contains(&dir) {
                dirs.push(dir);
            }
        }
        if dirs.is_empty() { vec![None] } else { dirs }
    };
    // Folders looked at once, however many emulators lead to them
    let unique = |list: Vec<PathBuf>| {
        let mut seen = std::collections::HashSet::new();
        list.into_iter().filter(|d| seen.insert(d.clone())).collect::<Vec<_>>()
    };
    let mut sources: Vec<(&[&'static str], Records)> = Vec::new();

    for dir in unique(exe_dirs(&["3DS"]).into_iter().flat_map(|e| azahar_dirs(e, app_data)).collect()) {
        sources.push((&["3DS"], read_id_second_pairs(&dir.join("sysdata").join("play_time.bin"))));
    }
    for dir in unique(exe_dirs(&["GameCube", "Wii"]).into_iter().flat_map(|e| dolphin_dirs(e, app_data, documents)).collect()) {
        sources.push((&["GameCube", "Wii", "GameCube / Wii"], read_dolphin(&dir.join("Config").join("TimePlayed.ini"))));
    }
    // Linux Dolphin keeps TimePlayed.ini straight in ~/.config/dolphin-emu
    for dir in existing_dirs(linux_dirs("config", "dolphin-emu", "org.DolphinEmu.dolphin-emu")) {
        sources.push((&["GameCube", "Wii", "GameCube / Wii"], read_dolphin(&dir.join("TimePlayed.ini"))));
    }
    for mlc in unique(exe_dirs(&["Wii U"]).into_iter().flat_map(|e| existing_dirs(cemu_mlc_dirs(&cemu_dirs(e, app_data)))).collect()) {
        let file = ["usr", "save", "system", "pdm", "80000001", "PlayStats.dat"].iter().fold(mlc, |p, s| p.join(s));
        sources.push((&["Wii U"], read_cemu(&file)));
    }
    let switch = exe_dirs(&["Switch", "Switch 2"])
        .into_iter()
        .map(|d| d.map(|d| d.join("user")))
        .chain(["eden", "fritchii", "lichii", "yuzu", "sudachi", "citron"].map(|n| Some(app_data.join(n))));
    for dir in existing_dirs(switch) {
        let mut records = Records::new();
        let mut files: Vec<PathBuf> = fs::read_dir(dir.join("play_time"))
            .map(|rd| rd.flatten().map(|e| e.path()).filter(|p| ext_of(p) == ".bin").collect())
            .unwrap_or_default();
        files.sort();
        for f in files {
            // Separate .bin files are separate user profiles, so their time adds up.
            for (id, r) in read_id_second_pairs(&f) {
                records.entry(id).or_default().seconds += r.seconds;
            }
        }
        add_launch_times(&mut records, &dir.join("cache").join("launched.json"));
        // On Linux the cache is in ~/.cache/<name>
        if let Some(name) = dir.file_name().map(|n| n.to_string_lossy().into_owned()) {
            for cache in linux_dirs("cache", &name, "").into_iter().flatten() {
                add_launch_times(&mut records, &cache.join("launched.json"));
            }
        }
        sources.push((&["Switch", "Switch 2"], records));
    }
    // Ryujinx: portable folder beside the program, else its AppData or ~/.config folder
    let ryujinx = exe_dirs(&["Switch"])
        .into_iter()
        .map(|d| d.map(|d| d.join("portable")))
        .chain([Some(app_data.join("Ryujinx"))])
        .chain(linux_dirs("config", "Ryujinx", "io.github.ryubing.Ryujinx"));
    for dir in existing_dirs(ryujinx) {
        if dir.join("games").is_dir() {
            sources.push((&["Switch"], read_ryujinx(&dir)));
        }
    }

    // PCSX2 keeps its data in Documents, or next to the program in portable mode (portable.txt can name
    // a folder there).
    let portable = exe_dirs(&["PS2"]).into_iter().map(|d| {
        d.map(|d| match fs::read_to_string(d.join("portable.txt")) {
            Ok(folder) => d.join(folder.trim()),
            Err(_) => d,
        })
    });
    // On Linux PCSX2, RPCS3 and RetroArch keep it all in ~/.config (or their Flatpak's)
    for dir in existing_dirs(portable.chain([documents.map(|d| d.join("PCSX2"))]).chain(linux_dirs("config", "PCSX2", "net.pcsx2.PCSX2"))) {
        sources.push((&["PS2"], read_pcsx2(&dir.join("inis").join("playtime.dat"))));
    }
    for dir in existing_dirs(exe_dirs(&["PS3"]).into_iter().chain(linux_dirs("config", "rpcs3", "net.rpcs3.RPCS3"))) {
        let mut records = read_rpcs3(&dir.join("GuiConfigs").join("persistent_settings.dat"));
        for list in [dir.join("config").join("games.yml"), dir.join("games.yml")] {
            add_rpcs3_paths(&mut records, &list);
        }
        sources.push((&["PS3"], records));
    }
    let snap = std::env::var_os("HOME").map(|h| PathBuf::from(h).join("snap/retroarch/current/.config/retroarch")).filter(|_| cfg!(target_os = "linux"));
    let retroarch = exe_dirs(&["RetroArch"]).into_iter().chain([Some(app_data.join("RetroArch")), snap]).chain(linux_dirs("config", "retroarch", "org.libretro.RetroArch"));
    for dir in existing_dirs(retroarch) {
        sources.push((&["RetroArch"], read_retroarch(&retroarch_log_dir(&dir))));
    }

    // Steam times its own games
    sources.push((&[crate::stores::STEAM], crate::stores::steam_playtime()));

    // Recomp Launcher times every recomp it starts
    let recomps: Records = crate::recomp::playtime(app_data)
        .into_iter()
        .map(|(id, (seconds, last))| (format!("recomp:{id}"), Rec { seconds: seconds as f64, last_played: (last > 0).then(|| iso_from_secs(last as f64)).flatten() }))
        .collect();
    sources.push((&[crate::recomp::PLATFORM], recomps));

    let mut by_platform: HashMap<&'static str, Records> = HashMap::new();
    for (platforms, records) in sources {
        for &platform in platforms {
            let merged = by_platform.entry(platform).or_default();
            for (id, r) in &records {
                let old = merged.entry(id.clone()).or_default();
                old.seconds = old.seconds.max(r.seconds);
                if r.last_played > old.last_played {
                    old.last_played = r.last_played.clone();
                }
            }
        }
    }
    by_platform
}

/// A game's record: by the ID inside its file, else (PS3 disc images, RetroArch) by where the file is.
fn find_record(records: &Records, game: &Game) -> Option<Rec> {
    if let Some(record) = game_id(game).and_then(|id| records.get(&id)) {
        return Some(record.clone());
    }
    let path = game.path()?;
    let key = match game.platform() {
        "PS3" => path_record_key(path),
        p if p == "RetroArch" || crate::retro::by_platform(p).is_some() => format!("file:{}", Path::new(path).file_stem()?.to_string_lossy().to_lowercase()),
        _ => return None,
    };
    records.get(&key).cloned()
}

/// Writes emulatorSeconds, recompSeconds (what Recomp Launcher timed, added on top: Arcade never times those
/// sessions) and a newer lastPlayed onto each game. Returns true if anything changed.
pub fn apply(games: &mut [Game], app_data: &Path, documents: Option<&Path>, emulators: &Map<String, Value>) -> bool {
    let by_platform = collect(app_data, documents, emulators);
    let launcher = by_platform.get(crate::recomp::PLATFORM);
    let retroarch = crate::launchers::paths(emulators, "RetroArch");
    let mut changed = false;
    for game in games.iter_mut() {
        // RetroArch's games carry their console ("NES"), its logs are kept under RetroArch
        let source = if crate::retro::by_platform(game.platform()).is_some() { "RetroArch" } else { game.platform() };
        let mut record = by_platform.get(source).and_then(|records| find_record(records, game));
        // Any other console set to run in RetroArch (PS2, or one the player added): its log by the game's file name
        if source != "RetroArch" && crate::launchers::paths(emulators, source).iter().any(|e| retroarch.contains(e)) {
            let log = game.path().and_then(|p| Path::new(p).file_stem()).map(|s| format!("file:{}", s.to_string_lossy().to_lowercase()));
            if let Some(r) = log.and_then(|k| by_platform.get("RetroArch")?.get(&k)) {
                let own = record.get_or_insert_with(Rec::default);
                own.seconds = own.seconds.max(r.seconds);
                own.last_played = own.last_played.take().max(r.last_played.clone());
            }
        }
        // No record (the ROM drive unplugged, the emulator's folder away): the saved time stays
        // (so does it with a record that only says when the game was played, not how long)
        let seconds = record.as_ref().map(|r| r.seconds.round()).filter(|s| *s > 0.0).unwrap_or(game.num("emulatorSeconds"));
        if game.num("emulatorSeconds") != seconds {
            game.set("emulatorSeconds", seconds as u64);
            changed = true;
        }
        let mut last = record.and_then(|r| r.last_played);
        // A recomp's own game (Arcade 2.2.8) knew it as recompId
        let mut ids: Vec<String> = game.get("recomps").and_then(Value::as_array).into_iter().flatten().filter_map(|r| r["id"].as_str().map(String::from)).collect();
        if ids.is_empty() && game.platform() == crate::recomp::PLATFORM && !game.str("recompId").is_empty() {
            ids.push(game.str("recompId").to_string());
        }
        // Only while Recomp Launcher's library can be read, so a missing one doesn't wipe the time
        if launcher.is_some_and(|l| !l.is_empty()) && (!ids.is_empty() || game.contains_key("recompSeconds")) {
            let records: Vec<&Rec> = ids.iter().filter_map(|id| launcher?.get(&format!("recomp:{id}"))).collect();
            let recomp_seconds = records.iter().map(|r| r.seconds.round()).sum::<f64>();
            if game.num("recompSeconds") != recomp_seconds {
                game.set("recompSeconds", recomp_seconds as u64);
                changed = true;
            }
            last = records.iter().filter_map(|r| r.last_played.clone()).chain(last).max();
        }
        if let Some(last) = last {
            if game.str("lastPlayed").is_empty() || last.as_str() > game.str("lastPlayed") {
                game.set("lastPlayed", last);
                changed = true;
            }
        }
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("arcade-playtime-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn ryujinx_metadata() {
        assert_eq!(timespan_secs("1.02:03:04.5000000"), Some(93784.5));
        assert_eq!(timespan_secs("00:10:00"), Some(600.0));
        let dir = folder("ryujinx");
        let gui = dir.join("games").join("0100f2c0115b6000").join("gui");
        fs::create_dir_all(&gui).unwrap();
        fs::write(gui.join("metadata.json"), r#"{"timespan_played":"02:00:00","last_played_utc":"2026-11-28T21:05:00.123Z"}"#).unwrap();
        let r = read_ryujinx(&dir);
        assert_eq!(r["0100F2C0115B6000"].seconds, 7200.0);
        assert!(r["0100F2C0115B6000"].last_played.is_some());
    }

    #[test]
    fn pcsx2_lines() {
        let file = folder("pcsx2").join("playtime.dat");
        fs::write(&file, format!("{:<32} {:<20} {:<20}\n", "SLES-50967", 5400, 1_790_000_000u64)).unwrap();
        let r = read_pcsx2(&file);
        assert_eq!(r["SLES-50967"].seconds, 5400.0);
        assert!(r["SLES-50967"].last_played.is_some());
    }

    #[test]
    fn rpcs3_by_id_and_path() {
        let dir = folder("rpcs3");
        fs::write(dir.join("p.dat"), "[Playtime]\nBLES01807=7200000\n\n[LastPlayed]\nBLES01807=2026-11-20T18:30:00\n").unwrap();
        fs::write(dir.join("games.yml"), "BLES01807: E:/roms/ps3/Game.iso\n").unwrap();
        let mut r = read_rpcs3(&dir.join("p.dat"));
        add_rpcs3_paths(&mut r, &dir.join("games.yml"));
        assert_eq!(r["BLES01807"].seconds, 7200.0);
        let found = &r[&path_record_key(r"E:\roms\ps3\Game.iso")];
        assert_eq!(found.seconds, 7200.0);
        assert!(found.last_played.is_some());
    }

    #[test]
    fn retroarch_logs_add_up_across_cores() {
        let dir = folder("retroarch");
        for (core, runtime) in [("Snes9x", "1:00:00"), ("bsnes", "0:30:05")] {
            let logs = dir.join("playlists").join("logs").join(core);
            fs::create_dir_all(&logs).unwrap();
            let log = format!(r#"{{"version":"1.0","runtime":"{runtime}","last_played":"2026-11-20 18:30:00"}}"#);
            fs::write(logs.join("Chrono Trigger.lrtl"), log).unwrap();
        }
        fs::write(dir.join("retroarch.cfg"), "playlist_directory = \":\\playlists\"\nruntime_log_directory = \"default\"\n").unwrap();
        let r = read_retroarch(&retroarch_log_dir(&dir));
        assert_eq!(r["file:chrono trigger"].seconds, 5405.0);
    }

    #[test]
    fn retroarch_time_reaches_any_console_it_plays() {
        let dir = folder("ra-any");
        let logs = dir.join("playlists").join("logs");
        fs::create_dir_all(&logs).unwrap();
        fs::write(logs.join("Zed.lrtl"), r#"{ "version": "1.0", "runtime": "1:00:00", "last_played": "2026-11-28 21:05:00" }"#).unwrap();
        let exe = Value::from(dir.join("retroarch.exe").to_string_lossy().into_owned());
        let emulators = Map::from_iter([("PSP".to_string(), exe.clone()), ("RetroArch".to_string(), exe)]);
        let game = |platform: &str, saved: u64| {
            let mut g = Map::new();
            g.set("title", "Zed");
            g.set("platform", platform);
            g.set("path", "/roms/Zed.iso");
            g.set("emulatorSeconds", saved);
            g
        };
        let mut games = vec![game("PSP", 0), game("MSX", 50)];
        apply(&mut games, &dir, None, &emulators);
        assert_eq!(games.iter().map(|g| g.num("emulatorSeconds")).collect::<Vec<_>>(), [3600.0, 50.0]);
        // A record with a date but no time leaves the saved time
        fs::write(logs.join("Zed.lrtl"), r#"{ "version": "1.0", "runtime": "0:00:00", "last_played": "2026-11-29 21:05:00" }"#).unwrap();
        apply(&mut games, &dir, None, &emulators);
        assert_eq!(games[0].num("emulatorSeconds"), 3600.0);
        let _ = fs::remove_dir_all(&dir);
    }
}
