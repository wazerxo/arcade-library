//! Consoles played through RetroArch: which ROM folders they live in, which files are games, and which core runs
//! them. A folder counts when its name matches one of a system's names ("Nintendo 64", "n64", …), so the usual
//! ROM-set layouts work without setting anything up. The core is the first of the system's cores that is
//! installed in RetroArch's "cores" folder, unless Settings names one ("RetroArch core · <console>").
use regex::Regex;
use std::{collections::HashMap, fs, path::{Path, PathBuf}, sync::LazyLock};

pub struct System {
    /// The console's name in Arcade
    pub platform: &'static str,
    /// Folder names it is found under (compared ignoring case)
    pub folders: &'static [&'static str],
    pub extensions: &'static [&'static str],
    /// libretro cores, best first ("mesen" is cores\mesen_libretro.dll)
    pub cores: &'static [&'static str],
    /// Arcade-style sets: games are .zip files with short names, named by a gamelist.xml when there is one
    pub arcade: bool,
}

const CART_ZIP: &str = ".zip";
macro_rules! sys {
    ($p:expr, [$($f:expr),*], [$($e:expr),*], [$($c:expr),*]) => {
        System { platform: $p, folders: &[$($f),*], extensions: &[$($e),* , CART_ZIP, ".7z"], cores: &[$($c),*], arcade: false }
    };
    (arcade $p:expr, [$($f:expr),*], [$($c:expr),*]) => {
        System { platform: $p, folders: &[$($f),*], extensions: &[".zip", ".7z"], cores: &[$($c),*], arcade: true }
    };
}

pub static SYSTEMS: &[System] = &[
    sys!("NES", ["nintendo entertainment system", "nes", "famicom"], [".nes", ".unf", ".unif"], ["mesen", "nestopia", "fceumm", "quicknes"]),
    sys!("Famicom Disk System", ["nintendo family computer disk system", "famicom disk system", "fds"], [".fds"], ["mesen", "nestopia", "fceumm"]),
    sys!("SNES", ["super nintendo entertainment system", "super nintendo", "snes", "super famicom", "sfc"], [".sfc", ".smc", ".fig", ".swc"], ["snes9x", "bsnes", "mesen-s", "bsnes_hd_beta"]),
    sys!("Satellaview", ["nintendo satellaview", "satellaview"], [".bs", ".sfc", ".smc"], ["snes9x", "bsnes"]),
    sys!("N64", ["nintendo 64", "n64"], [".z64", ".n64", ".v64"], ["mupen64plus_next", "parallel_n64"]),
    sys!("Game Boy", ["nintendo game boy", "game boy", "gb"], [".gb"], ["gambatte", "sameboy", "mgba", "gearboy"]),
    sys!("Game Boy Color", ["nintendo game boy color", "game boy color", "gbc"], [".gbc", ".gb"], ["gambatte", "sameboy", "mgba"]),
    sys!("Game Boy Advance", ["nintendo game boy advance", "game boy advance", "gba"], [".gba"], ["mgba", "vba_next", "vbam", "gpsp"]),
    sys!("Virtual Boy", ["nintendo virtual boy", "virtual boy", "vb"], [".vb", ".vboy"], ["mednafen_vb"]),
    sys!("Pokémon Mini", ["pokémon mini", "pokemon mini", "pokemini"], [".min"], ["pokemini"]),
    sys!("Game & Watch", ["game & watch", "game and watch", "gw"], [".mgw"], ["gw"]),
    sys!("PS1", ["ps1", "psx", "playstation", "sony playstation"], [".cue", ".chd", ".pbp", ".m3u"], ["swanstation", "mednafen_psx_hw", "pcsx_rearmed", "mednafen_psx"]),
    sys!("Genesis", ["sega genesis", "genesis", "mega drive", "sega mega drive", "megadrive"], [".md", ".gen", ".smd", ".bin"], ["genesis_plus_gx", "picodrive", "blastem", "clownmdemu"]),
    sys!("Master System", ["sega master system", "master system", "sms"], [".sms"], ["genesis_plus_gx", "gearsystem", "picodrive", "smsplus"]),
    sys!("Game Gear", ["sega game gear", "game gear", "gamegear", "gg"], [".gg"], ["genesis_plus_gx", "gearsystem"]),
    sys!("SG-1000", ["sega sg-1000", "sg-1000", "sg1000"], [".sg"], ["genesis_plus_gx", "gearsystem", "bluemsx"]),
    sys!("Sega 32X", ["sega 32x", "32x"], [".32x"], ["picodrive"]),
    sys!("PC Engine", ["nec pc engine", "pc engine", "turbografx-16", "turbografx 16", "pce"], [".pce"], ["mednafen_pce_fast", "mednafen_pce", "geargrafx"]),
    sys!("Neo Geo Pocket", ["snk neo geo pocket", "neo geo pocket", "ngp"], [".ngp"], ["mednafen_ngp", "race"]),
    sys!("Neo Geo Pocket Color", ["snk neo geo pocket color", "neo geo pocket color", "ngpc"], [".ngc", ".ngpc"], ["mednafen_ngp", "race"]),
    sys!("WonderSwan", ["bandai wonderswan", "wonderswan", "ws"], [".ws"], ["mednafen_wswan"]),
    sys!("WonderSwan Color", ["bandai wonderswan color", "wonderswan color", "wsc"], [".wsc"], ["mednafen_wswan"]),
    sys!("Atari 2600", ["atari 2600", "atari2600", "a2600"], [".a26", ".bin"], ["stella", "stella2023", "stella2014"]),
    sys!("Atari 5200", ["atari 5200", "atari5200", "a5200"], [".a52", ".bin"], ["a5200", "atari800"]),
    sys!("Atari 7800", ["atari 7800", "atari7800", "a7800"], [".a78", ".bin"], ["prosystem"]),
    sys!("Atari Jaguar", ["atari jaguar", "jaguar"], [".j64", ".jag"], ["virtualjaguar"]),
    sys!("Atari Lynx", ["atari lynx", "lynx"], [".lnx"], ["handy", "mednafen_lynx", "holani", "gearlynx"]),
    sys!("Atari ST", ["atari st", "atarist"], [".st", ".msa", ".stx", ".ipf", ".dim"], ["hatari", "hatarib"]),
    sys!("Amstrad CPC", ["amstrad cpc", "cpc"], [".dsk", ".sna", ".cdt"], ["cap32", "crocods"]),
    sys!("Commodore 64", ["commodore 64", "c64"], [".d64", ".t64", ".prg", ".crt", ".tap"], ["vice_x64sc", "vice_x64"]),
    sys!("Amiga", ["commodore amiga", "amiga"], [".adf", ".ipf", ".hdf", ".lha", ".m3u"], ["puae", "puae2021"]),
    sys!("ColecoVision", ["colecovision", "coleco"], [".col"], ["gearcoleco", "bluemsx"]),
    sys!("Intellivision", ["mattel intellivision", "intellivision"], [".int"], ["freeintv"]),
    sys!("Odyssey 2", ["magnavox odyssey 2", "odyssey 2", "odyssey2", "videopac"], [".o2"], ["o2em"]),
    sys!("Channel F", ["fairchild channel f", "channel f", "channelf"], [".chf"], ["freechaf"]),
    sys!("Vectrex", ["vectrex"], [".vec"], ["vecx"]),
    sys!("Mega Duck", ["mega duck", "megaduck"], [".md1", ".bin"], ["sameduck"]),
    sys!("Supervision", ["watara supervision", "supervision"], [".sv"], ["potator"]),
    sys!("TIC-80", ["tic-80", "tic80"], [".tic"], ["tic80"]),
    sys!("Uzebox", ["uzebox"], [".uze"], ["uzem"]),
    sys!(arcade "Arcade", ["arcade", "mame", "fbneo", "fba"], ["fbneo", "mame2003_plus", "mame", "mame2010", "mame2003"]),
    sys!(arcade "Neo Geo", ["neo geo", "neogeo"], ["fbneo", "geolith", "mame2003_plus"]),
    sys!(arcade "Naomi", ["sega naomi", "naomi"], ["flycast"]),
    sys!(arcade "Naomi 2", ["sega naomi 2", "naomi 2", "naomi2"], ["flycast"]),
    sys!(arcade "Atomiswave", ["atomiswave"], ["flycast"]),
];

pub fn by_platform(platform: &str) -> Option<&'static System> {
    SYSTEMS.iter().find(|s| s.platform == platform)
}
/// The system a ROM folder holds, from its name.
pub fn by_folder(name: &str) -> Option<&'static System> {
    let name = name.trim().to_lowercase();
    SYSTEMS.iter().find(|s| s.folders.contains(&name.as_str()))
}

/// BIOS and device sets that sit next to arcade games but aren't games.
const ARCADE_BIOS: &[&str] = &[
    "neogeo", "naomi", "naomi2", "naomigd", "awbios", "hod2bios", "f355bios", "f355dlx", "airlbios", "pgm", "skns", "stvbios",
    "cpzn1", "cpzn2", "tps", "decocass", "qsound", "qsound_hle", "isgsm", "nmk004", "ym2608", "konamigx", "megaplay",
    "megatech", "playch10", "sys246", "sys256", "taitofx1", "coh1000a", "coh1000c", "coh1000t", "coh3002c", "crysbios",
    "bubsys", "cchip", "hng64", "segasp", "triforce", "chihiro", "lindbergh", "kvs", "acpsx", "atarisy1", "gts1", "pgm2",
];

/// Names from an EmulationStation gamelist.xml: file name (as in <path>) -> game name.
pub fn gamelist(dir: &Path) -> HashMap<String, String> {
    static GAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)<game\b.*?</game>").unwrap());
    static PATH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)<path>(.*?)</path>").unwrap());
    static NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)<name>(.*?)</name>").unwrap());
    let Ok(text) = fs::read_to_string(dir.join("gamelist.xml")) else { return HashMap::new() };
    let unescape = |s: &str| quick_xml::escape::unescape(s).map(|c| c.into_owned()).unwrap_or_else(|_| s.to_string());
    GAME.find_iter(&text)
        .filter_map(|m| {
            let block = m.as_str();
            let path = unescape(PATH.captures(block)?.get(1)?.as_str().trim());
            let name = unescape(NAME.captures(block)?.get(1)?.as_str().trim());
            // Its last part after / or \ (a list written on Windows still matches on Linux)
            let file = path.rsplit(['/', '\\']).next().filter(|f| !f.is_empty())?.to_lowercase();
            (!name.is_empty()).then_some((file, name))
        })
        .collect()
}


/// RetroArch's game databases (database\rdb\*.rdb next to retroarch.exe) that name an arcade folder's games.
pub fn databases(platform: &str) -> &'static [&'static str] {
    match platform {
        "Arcade" => &["FBNeo - Arcade Games", "MAME 2003-Plus", "MAME"],
        "Neo Geo" => &["SNK - Neo Geo", "FBNeo - Arcade Games"],
        "Naomi" => &["MAME", "Sega - Naomi"],
        "Naomi 2" => &["MAME", "Sega - Naomi 2"],
        "Atomiswave" => &["MAME", "Atomiswave"],
        _ => &[],
    }
}

/// Names from a RetroArch database: ROM file name (lower case) -> game name. An .rdb file is "RARCHDB\0", an
/// 8-byte offset, then one MessagePack map per game ({ name, rom_name, crc, … }) until a nil.
pub fn rdb_names(file: &Path) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let Ok(data) = fs::read(file) else { return out };
    if !data.starts_with(b"RARCHDB\0") || data.len() < 16 {
        return out;
    }
    let mut r = Msgpack { data: &data, at: 16, depth: 0 };
    while let Some(Mp::Map(fields)) = r.value() {
        let get = |k: &str| fields.iter().find(|(key, _)| key == k).and_then(|(_, v)| if let Mp::Str(s) = v { Some(s.clone()) } else { None });
        if let (Some(name), Some(rom)) = (get("name"), get("rom_name")) {
            let file = Path::new(&rom).file_name().map(|f| f.to_string_lossy().to_lowercase()).unwrap_or_default();
            if !file.is_empty() && !name.is_empty() {
                out.entry(file).or_insert(name);
            }
        }
    }
    out
}

/// The few MessagePack values an .rdb holds; numbers and binary data are read past.
enum Mp {
    Nil,
    Str(String),
    Map(Vec<(String, Mp)>),
    Other,
}
struct Msgpack<'a> {
    data: &'a [u8],
    at: usize,
    /// How deep in maps and arrays: a broken file can't nest them deep enough to overflow the stack
    depth: usize,
}
impl Msgpack<'_> {
    fn take(&mut self, n: usize) -> Option<&[u8]> {
        let end = self.at.checked_add(n)?;
        let s = self.data.get(self.at..end)?;
        self.at = end;
        Some(s)
    }
    fn uint(&mut self, n: usize) -> Option<usize> {
        Some(self.take(n)?.iter().fold(0usize, |a, b| (a << 8) | *b as usize))
    }
    fn items(&mut self, n: usize, map: bool) -> Option<Mp> {
        if self.depth >= 16 {
            return None;
        }
        self.depth += 1;
        let fields = self.fields(n, map);
        self.depth -= 1;
        Some(if map { Mp::Map(fields?) } else { fields.map(|_| Mp::Other)? })
    }
    fn fields(&mut self, n: usize, map: bool) -> Option<Vec<(String, Mp)>> {
        let mut fields = Vec::new();
        for _ in 0..n {
            if map {
                let key = match self.value()? { Mp::Str(s) => s, _ => String::new() };
                fields.push((key, self.value()?));
            } else {
                self.value()?;
            }
        }
        Some(fields)
    }
    fn string(&mut self, n: usize) -> Option<Mp> {
        Some(Mp::Str(String::from_utf8_lossy(self.take(n)?).into_owned()))
    }
    /// The next value, or None at the end (a nil ends the list of games too).
    fn value(&mut self) -> Option<Mp> {
        let t = *self.take(1)?.first()?;
        match t {
            0x00..=0x7f | 0xe0..=0xff | 0xc2 | 0xc3 => Some(Mp::Other),
            0x80..=0x8f => self.items((t & 0x0f) as usize, true),
            0x90..=0x9f => self.items((t & 0x0f) as usize, false),
            0xa0..=0xbf => self.string((t & 0x1f) as usize),
            0xc0 => Some(Mp::Nil), // a field with no value; a nil between games still ends the loop below
            0xc4 | 0xc5 | 0xc6 => { let n = self.uint(1 << (t - 0xc4))?; self.take(n).map(|_| Mp::Other) }
            0xcc..=0xcf => self.take(1 << (t - 0xcc)).map(|_| Mp::Other),
            0xd0..=0xd3 => self.take(1 << (t - 0xd0)).map(|_| Mp::Other),
            0xca => self.take(4).map(|_| Mp::Other),
            // ext types: a type byte and their data, read past
            0xd4..=0xd8 => self.take(1 + (1 << (t - 0xd4))).map(|_| Mp::Other),
            0xc7..=0xc9 => { let n = self.uint(1 << (t - 0xc7))?; self.take(n.checked_add(1)?).map(|_| Mp::Other) }
            0xcb => self.take(8).map(|_| Mp::Other),
            0xd9 | 0xda | 0xdb => { let n = self.uint(1 << (t - 0xd9))?; self.string(n) }
            0xdc | 0xdd => { let n = self.uint(if t == 0xdc { 2 } else { 4 })?; self.items(n, false) }
            0xde | 0xdf => { let n = self.uint(if t == 0xde { 2 } else { 4 })?; self.items(n, true) }
            _ => None,
        }
    }
}

/// Whether a file in an arcade folder is a game, and not a BIOS or device set.
pub fn arcade_game(file: &Path) -> bool {
    let stem = file.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    !ARCADE_BIOS.contains(&stem.as_str())
}

/// How good a copy a No-Intro / Redump file name is, so one copy of each game is kept: higher is better.
/// Released USA / World / Europe copies first; betas, demos, prototypes, pirate copies and hacks last.
pub fn copy_score(file_name: &str) -> i32 {
    let n = file_name.to_lowercase();
    let mut score = 0;
    let has = |tag: &str| n.contains(tag);
    if has("(usa") || has(", usa") || has("(world") { score += 40; }
    else if has("(europe") || has(", europe") || has("(en") { score += 30; }
    else if has("(japan") { score += 10; }
    for bad in ["beta", "proto", "demo", "sample", "kiosk", "pirate", "(unl", "hack", "aftermarket", "program", "test", "(debug", "bootleg"] {
        if has(bad) { score -= 50; }
    }
    if has("[b]") || has("(bad") { score -= 80; }
    if has("(rev") || has("(v1.1") || has("(v1.2") { score += 2; }
    score - (n.len() as i32 / 40) // fewer tags is a little better
}

/// Where RetroArch keeps its cores and databases: next to retroarch.exe on Windows. On Linux they're in the
/// user's config folder (the AppImage, Flatpak and Snap each have their own), or the system's libretro folders.
fn retroarch_dirs(retroarch: &str, sub: &str) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Path::new(retroarch).parent().map(|d| d.join(sub)).into_iter().collect();
    if cfg!(target_os = "linux") {
        if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
            let config = std::env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.join(".config"));
            for d in [config.join("retroarch"), home.join(".var/app/org.libretro.RetroArch/config/retroarch"), home.join("snap/retroarch/current/.config/retroarch")] {
                dirs.push(d.join(sub));
            }
        }
        if sub == "cores" {
            dirs.extend(["/usr/lib/libretro", "/usr/lib/x86_64-linux-gnu/libretro", "/usr/lib64/libretro"].map(PathBuf::from));
        } else {
            dirs.push(Path::new("/usr/share/libretro").join(sub));
        }
    }
    dirs
}

/// The folder of RetroArch's game databases (database/rdb).
pub fn rdb_dir(retroarch: &str) -> Option<PathBuf> {
    let all = retroarch_dirs(retroarch, "database/rdb");
    all.iter().find(|d| d.is_dir()).or(all.first()).cloned()
}

/// RetroArch's folder of cores, next to retroarch.exe.
pub fn core_path(retroarch: &str, platform: &str, chosen: &str) -> Result<String, String> {
    if !chosen.is_empty() {
        return if Path::new(chosen).is_file() { Ok(chosen.to_string()) } else { Err(format!("The RetroArch core set for {platform} in Settings could not be found:\n{chosen}")) };
    }
    let system = by_platform(platform).ok_or_else(|| format!("{platform} has no RetroArch core."))?;
    let dirs = retroarch_dirs(retroarch, "cores");
    // cores\mesen_libretro.dll on Windows, cores/mesen_libretro.so on Linux
    system
        .cores
        .iter()
        .flat_map(|c| dirs.iter().map(move |d| d.join(format!("{c}_libretro.{}", std::env::consts::DLL_EXTENSION))))
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
        .ok_or_else(|| {
            format!(
                "No RetroArch core for {platform} is installed. In RetroArch, open Online Updater → Core Downloader and get {} (or set a core for {platform} in Settings).",
                system.cores.iter().take(2).map(|c| format!("\"{c}\"")).collect::<Vec<_>>().join(" or ")
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn finds_systems_by_folder() {
        assert_eq!(by_folder("Nintendo 64").map(|s| s.platform), Some("N64"));
        assert_eq!(by_folder("Super Nintendo Entertainment System").map(|s| s.platform), Some("SNES"));
        assert_eq!(by_folder("Sega Naomi 2").map(|s| s.platform), Some("Naomi 2"));
        assert!(by_folder("wiiu").is_none());
        assert!(SYSTEMS.iter().all(|s| !s.cores.is_empty()));
    }
    #[test]
    fn prefers_released_copies() {
        let usa = copy_score("007 - The World Is Not Enough (USA).z64");
        let beta = copy_score("007 - The World Is Not Enough (USA) (v21) (Beta).z64");
        let eu = copy_score("007 - The World Is Not Enough (Europe) (En,Fr,De).z64");
        assert!(usa > eu && eu > beta);
    }
}
