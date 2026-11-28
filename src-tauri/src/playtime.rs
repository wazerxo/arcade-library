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
    let path = Path::new(game.path()?);
    let ext = ext_of(path);
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let from_name = NAME_ID.captures(&name).map(|c| c[1].to_uppercase());
    match game.platform() {
        "3DS" if ext == ".cci" || ext == ".3ds" => read_bytes(path, 0x108, 8).map(|b| hex64(&b)),
        "Switch 2" => (if ext == ".nup" { read_bytes(path, 0xB0, 8).map(|b| hex64(&b)) } else { None }).or(from_name),
        "Switch" | "Wii U" => from_name,
        "PS3" => crate::library::param_sfo(path).map(|(_, id)| id).filter(|id| !id.is_empty()),
        "DS" => crate::discs::ds_game_code(path),
        "PS2" if ext == ".iso" => crate::discs::ps2_serial(path),
        "Xbox" if ext == ".iso" || ext == ".xiso" => crate::discs::xbox_title_id(path),
        "GameCube" | "Wii" => {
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

// ---------- Where each emulator keeps its data ----------
// Portable folders next to the emulator first, then the usual per-user folders.
fn existing_dirs(candidates: impl IntoIterator<Item = Option<PathBuf>>) -> Vec<PathBuf> {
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
fn cemu_mlc_dirs(dirs: &[PathBuf]) -> Vec<Option<PathBuf>> {
    let mut out = Vec::new();
    for dir in dirs {
        if let Ok(xml) = fs::read_to_string(dir.join("settings.xml")) {
            if let Some(c) = MLC_PATH.captures(&xml) {
                out.push(Some(PathBuf::from(c[1].trim())));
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
    let exe_dir = |key: &str| -> Option<PathBuf> {
        let exe = emulators.get(key)?.as_str().filter(|s| !s.is_empty())?;
        Path::new(exe).parent().map(Path::to_path_buf)
    };
    let mut sources: Vec<(&[&'static str], Records)> = Vec::new();

    let azahar = [exe_dir("3DS").map(|d| d.join("user"))]
        .into_iter()
        .chain(["Azahar", "Lime3DS", "Citra"].map(|n| Some(app_data.join(n))));
    for dir in existing_dirs(azahar) {
        sources.push((&["3DS"], read_id_second_pairs(&dir.join("sysdata").join("play_time.bin"))));
    }
    let dolphin_exe = exe_dir("GameCube").or_else(|| exe_dir("Wii"));
    let dolphin = [dolphin_exe.map(|d| d.join("User")), Some(app_data.join("Dolphin Emulator")), documents.map(|d| d.join("Dolphin Emulator"))];
    for dir in existing_dirs(dolphin) {
        sources.push((&["GameCube", "Wii"], read_dolphin(&dir.join("Config").join("TimePlayed.ini"))));
    }
    let cemu_dirs = existing_dirs([exe_dir("Wii U"), exe_dir("Wii U").map(|d| d.join("portable")), Some(app_data.join("Cemu"))]);
    for mlc in existing_dirs(cemu_mlc_dirs(&cemu_dirs)) {
        let file = ["usr", "save", "system", "pdm", "80000001", "PlayStats.dat"].iter().fold(mlc, |p, s| p.join(s));
        sources.push((&["Wii U"], read_cemu(&file)));
    }
    let switch = ["Switch", "Switch 2 · Fritchii", "Switch 2 · Lichii"]
        .map(|k| exe_dir(k).map(|d| d.join("user")))
        .into_iter()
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
        sources.push((&["Switch", "Switch 2"], records));
    }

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

/// Writes emulatorSeconds (and a newer lastPlayed) onto each game. Returns true if anything changed.
pub fn apply(games: &mut [Game], app_data: &Path, documents: Option<&Path>, emulators: &Map<String, Value>) -> bool {
    let by_platform = collect(app_data, documents, emulators);
    let mut changed = false;
    for game in games.iter_mut() {
        let record = game_id(game).and_then(|id| by_platform.get(game.platform())?.get(&id).cloned());
        let seconds = record.as_ref().map_or(0.0, |r| r.seconds.round());
        if game.num("emulatorSeconds") != seconds {
            game.set("emulatorSeconds", seconds as u64);
            changed = true;
        }
        if let Some(last) = record.and_then(|r| r.last_played) {
            if game.str("lastPlayed").is_empty() || last.as_str() > game.str("lastPlayed") {
                game.set("lastPlayed", last);
                changed = true;
            }
        }
    }
    changed
}
