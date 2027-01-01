// Real box scans for the Inspect view: front, back, spine and disc or cartridge.
//  - GameCube / Wii: GameTDB, picked by the disc ID read from the game file, so it is always the right game.
//    Its "full cover" is the whole printed sleeve (back | spine | front); the page cuts it into faces.
//  - Everything else (and GameCube / Wii games GameTDB doesn't have): the LaunchBox Games Database.
//    Its list is one ~110 MB download, read once into a small index of the Nintendo consoles Arcade scans.
use crate::db::{iso_now, Game, GameExt};
use crate::{media, text, AppState};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::{BufReader, Write};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

const LB_ZIP: &str = "https://gamesdb.launchbox-app.com/Metadata.zip";
const LB_IMAGES: &str = "https://images.launchbox-app.com/";
// 2: PlayStation 2 and 3, Xbox and Xbox 360 added. 3: Nintendo DS
const INDEX_VERSION: u32 = 3;
const INDEX_DAYS: u64 = 60;

/// LaunchBox platform names for each Arcade console.
fn lb_platforms(platform: &str) -> &'static [&'static str] {
    match platform {
        "3DS" => &["Nintendo 3DS"],
        "DS" => &["Nintendo DS"],
        "Switch" => &["Nintendo Switch"],
        "Switch 2" => &["Nintendo Switch 2", "Nintendo Switch"],
        "GameCube" => &["Nintendo GameCube"],
        "Wii" => &["Nintendo Wii"],
        "GameCube / Wii" => &["Nintendo GameCube", "Nintendo Wii"],
        "Wii U" => &["Nintendo Wii U"],
        "PS2" => &["Sony Playstation 2"],
        "PS3" => &["Sony Playstation 3"],
        "Xbox" => &["Microsoft Xbox"],
        "Xbox 360" => &["Microsoft Xbox 360"],
        _ => &[],
    }
}
const INDEXED: [&str; 11] = ["Nintendo 3DS", "Nintendo DS", "Nintendo Switch", "Nintendo Switch 2", "Nintendo GameCube", "Nintendo Wii", "Nintendo Wii U", "Sony Playstation 2", "Sony Playstation 3", "Microsoft Xbox", "Microsoft Xbox 360"];

/// The LaunchBox image types kept, and the part of the case each one is.
fn part_of(kind: &str) -> Option<(&'static str, bool)> {
    Some(match kind {
        "Box - Front" => ("front", false),
        "Box - Front - Reconstructed" => ("front", true),
        "Box - Back" => ("back", false),
        "Box - Back - Reconstructed" => ("back", true),
        "Box - Spine" => ("spine", false),
        "Disc" => ("disc", false),
        "Cart - Front" => ("cart", false),
        _ => return None,
    })
}

#[derive(Serialize, Deserialize, Default)]
pub struct LbIndex {
    version: u32,
    games: Vec<LbGame>,
}
#[derive(Serialize, Deserialize, Clone, Default)]
struct LbGame {
    id: u64,
    platform: String,
    name: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    alt: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    images: Vec<LbImage>,
}
#[derive(Serialize, Deserialize, Clone)]
struct LbImage {
    kind: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    region: String,
    file: String,
}

/// Reads Metadata.xml straight out of the zip, keeping only the consoles Arcade scans.
/// The file lists every game first, then alternate names, then images.
fn build_index(zip_file: &Path) -> Result<LbIndex, String> {
    use quick_xml::events::Event;
    let file = std::fs::File::open(zip_file).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(BufReader::new(file)).map_err(|e| format!("The LaunchBox download is damaged ({e})."))?;
    let entry = archive.by_name("Metadata.xml").map_err(|e| format!("The LaunchBox download has no game list ({e})."))?;
    let mut reader = quick_xml::Reader::from_reader(BufReader::with_capacity(1 << 16, entry));
    reader.config_mut().trim_text(true);

    #[derive(PartialEq)]
    enum Rec {
        None,
        Game,
        Alt,
        Image,
    }
    let mut games: Vec<LbGame> = Vec::new();
    let mut at: HashMap<u64, usize> = HashMap::new();
    let mut rec = Rec::None;
    let mut field: Vec<u8> = Vec::new();
    let mut vals: HashMap<&'static str, String> = HashMap::new();
    let mut buf = Vec::new();
    const KEEP: [&str; 7] = ["Name", "DatabaseID", "Platform", "AlternateName", "FileName", "Type", "Region"];
    loop {
        let event = reader.read_event_into(&mut buf).map_err(|e| format!("The LaunchBox game list could not be read ({e})."))?;
        match event {
            Event::Start(e) => match e.name().as_ref() {
                b"Game" => (rec, field) = (Rec::Game, Vec::new()),
                b"GameAlternateName" => (rec, field) = (Rec::Alt, Vec::new()),
                b"GameImage" => (rec, field) = (Rec::Image, Vec::new()),
                n if rec != Rec::None => field = n.to_vec(),
                _ => {}
            },
            Event::Text(t) if rec != Rec::None => {
                if let Some(key) = KEEP.iter().find(|k| k.as_bytes() == field.as_slice()) {
                    if let Ok(s) = t.unescape() {
                        vals.entry(key).or_default().push_str(&s);
                    }
                }
            }
            Event::End(e) => {
                let name = e.name();
                let done = match name.as_ref() {
                    b"Game" | b"GameAlternateName" | b"GameImage" => true,
                    _ => {
                        field.clear();
                        false
                    }
                };
                if done {
                    let id = vals.get("DatabaseID").and_then(|v| v.trim().parse::<u64>().ok());
                    let get = |k: &str| vals.get(k).cloned().unwrap_or_default();
                    match (&rec, id) {
                        (Rec::Game, Some(id)) => {
                            let platform = get("Platform");
                            if INDEXED.contains(&platform.as_str()) {
                                at.insert(id, games.len());
                                games.push(LbGame { id, platform, name: get("Name"), ..Default::default() });
                            }
                        }
                        (Rec::Alt, Some(id)) => {
                            if let Some(&i) = at.get(&id) {
                                let alt = get("AlternateName");
                                if !alt.is_empty() && !games[i].alt.contains(&alt) {
                                    games[i].alt.push(alt);
                                }
                            }
                        }
                        (Rec::Image, Some(id)) => {
                            let kind = get("Type");
                            if let (Some(&i), Some(_)) = (at.get(&id), part_of(&kind)) {
                                games[i].images.push(LbImage { kind, region: get("Region"), file: get("FileName") });
                            }
                        }
                        _ => {}
                    }
                    vals.clear();
                    rec = Rec::None;
                }
            }
            Event::Eof => break,
            _ => {}
        }
        buf.clear();
    }
    if games.is_empty() {
        return Err("The LaunchBox game list had no Nintendo games in it.".into());
    }
    Ok(LbIndex { version: INDEX_VERSION, games })
}

fn progress(app: &tauri::AppHandle, title: &str, stage: &str, done: u64, total: u64) {
    use tauri::Emitter;
    let _ = app.emit("arcade:case-progress", json!({ "title": title, "stage": stage, "done": done, "total": total }));
}

/// The LaunchBox index, downloading and building it first if there is none yet (or it's over 60 days old).
async fn index(st: &Arc<AppState>, app: &tauri::AppHandle, title: &str) -> Result<Arc<LbIndex>, String> {
    let mut slot = st.lb_index.lock().await;
    let file = st.cache_dir.join("launchbox-index.json");
    let age = crate::compat::cache_age(&file);
    let stale = age.is_none_or(|a| a > Duration::from_secs(INDEX_DAYS * 86400));
    if let Some(ix) = slot.as_ref().filter(|_| !stale) {
        return Ok(ix.clone());
    }
    let read_saved = || -> Option<LbIndex> {
        let ix: LbIndex = serde_json::from_slice(&std::fs::read(&file).ok()?).ok()?;
        (ix.version == INDEX_VERSION).then_some(ix)
    };
    if !stale {
        if let Some(ix) = read_saved() {
            let ix = Arc::new(ix);
            *slot = Some(ix.clone());
            return Ok(ix);
        }
    }
    match download_index(st, app, title).await {
        Ok(ix) => {
            let ix = Arc::new(ix);
            *slot = Some(ix.clone());
            Ok(ix)
        }
        // Couldn't refresh an old index: keep using it, and try again tomorrow rather than on every game
        // (the download is about 110 MB)
        Err(e) => match read_saved().inspect(|_| crate::compat::try_again_in(&file, Duration::from_secs(INDEX_DAYS * 86400), Duration::from_secs(86400))) {
            Some(ix) => {
                let ix = Arc::new(ix);
                *slot = Some(ix.clone());
                Ok(ix)
            }
            None => Err(e),
        },
    }
}

async fn download_index(st: &Arc<AppState>, app: &tauri::AppHandle, title: &str) -> Result<LbIndex, String> {
    std::fs::create_dir_all(&st.cache_dir).map_err(|e| e.to_string())?;
    let zip_file = st.cache_dir.join("launchbox-metadata.zip.part");
    let stage = "Downloading the LaunchBox game list (first time only)";
    progress(app, title, stage, 0, 0);
    let fail = |e: reqwest::Error| format!("The LaunchBox game list could not be downloaded ({e}).");
    let mut res = st.http.get(LB_ZIP).timeout(Duration::from_secs(1800)).send().await.map_err(fail)?;
    if !res.status().is_success() {
        return Err(format!("The LaunchBox game list could not be downloaded (error {}).", res.status().as_u16()));
    }
    let total = res.content_length().unwrap_or(0);
    let mut out = std::io::BufWriter::new(std::fs::File::create(&zip_file).map_err(|e| e.to_string())?);
    let (mut done, mut shown) = (0u64, 0u64);
    while let Some(chunk) = res.chunk().await.map_err(fail)? {
        out.write_all(&chunk).map_err(|e| e.to_string())?;
        done += chunk.len() as u64;
        if done - shown > 1 << 20 {
            shown = done;
            progress(app, title, stage, done, total);
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    drop(out);
    progress(app, title, "Reading the LaunchBox game list", 0, 0);
    let (zip, cache) = (zip_file.clone(), st.cache_dir.join("launchbox-index.json"));
    let built = tauri::async_runtime::spawn_blocking(move || -> Result<LbIndex, String> {
        let ix = build_index(&zip)?;
        let tmp = cache.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec(&ix).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &cache).map_err(|e| e.to_string())?;
        Ok(ix)
    })
    .await
    .map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&zip_file);
    built
}

/// The LaunchBox game whose name (or another-region name) best matches.
fn find<'a>(ix: &'a LbIndex, platforms: &[&str], names: &[String]) -> Option<&'a LbGame> {
    let wanted: Vec<String> = names.iter().map(|n| text::norm(n)).filter(|n| !n.is_empty()).collect();
    let mut best: Option<(f64, usize, &LbGame)> = None;
    for g in ix.games.iter().filter(|g| platforms.contains(&g.platform.as_str())) {
        let mut score: f64 = 0.0;
        for (i, name) in std::iter::once(&g.name).chain(&g.alt).enumerate() {
            let n = text::norm(name);
            for w in &wanted {
                let s = if &n == w { if i == 0 { 1.02 } else { 1.0 } } else { text::similarity(&n, w) };
                score = score.max(s);
            }
        }
        // The game's own console first (a Switch 2 game listed under Switch is a second choice), then the one with more scans.
        let own = if g.platform == platforms[0] { 0.005 } else { 0.0 };
        let score = score + own;
        let boxes = g.images.iter().filter(|m| m.kind.starts_with("Box")).count();
        if best.as_ref().is_none_or(|(s, b, _)| score > *s + 1e-9 || ((score - *s).abs() < 1e-9 && boxes > *b)) {
            best = Some((score, boxes, g));
        }
    }
    best.filter(|(s, _, _)| *s >= 0.75).map(|(_, _, g)| g)
}

const REGIONS: [&str; 12] = ["North America", "United States", "World", "Canada", "", "Europe", "United Kingdom", "Australia", "Germany", "France", "Spain", "Japan"];
fn region_rank(r: &str) -> usize {
    REGIONS.iter().position(|x| *x == r).unwrap_or(REGIONS.len() - 1)
}

/// The region of the player's copy, from the disc ID or the file name: "(Europe)", "[USA]"…
fn own_region(game: &Game, disc_id: Option<&str>) -> Option<&'static str> {
    text::re!(US, r"(?i)[(\[,\s](USA|US|NTSC-U)[)\],\s]");
    text::re!(EU, r"(?i)[(\[,\s](Europe|EUR|EU|PAL|UK)[)\],\s]");
    text::re!(JP, r"(?i)[(\[,\s](Japan|JPN|JP)[)\],\s]");
    if let Some(id) = disc_id {
        return match id.as_bytes().get(3) {
            Some(b'E' | b'N') => Some("North America"),
            Some(b'J') => Some("Japan"),
            Some(b'P' | b'D' | b'F' | b'S' | b'I' | b'H' | b'X' | b'Y' | b'Z' | b'U') => Some("Europe"),
            _ => None,
        };
    }
    let name = Path::new(game.path()?).file_name()?.to_string_lossy().into_owned();
    if US.is_match(&name) {
        Some("North America")
    } else if EU.is_match(&name) {
        Some("Europe")
    } else if JP.is_match(&name) {
        Some("Japan")
    } else {
        None
    }
}

/// The scan to use for each part: the player's region first, then the other parts from the same region as the front.
fn pick_images<'a>(g: &'a LbGame, prefer: Option<&str>) -> Vec<(&'static str, &'a LbImage)> {
    let best = |part: &str, home: Option<&str>| {
        g.images
            .iter()
            .filter_map(|m| part_of(&m.kind).filter(|(p, _)| *p == part).map(|(_, recon)| (m, recon)))
            .min_by_key(|(m, recon)| (home.is_some_and(|h| h != m.region), region_rank(&m.region), *recon))
            .map(|(m, _)| m)
    };
    let front = best("front", prefer);
    let home = front.map(|m| m.region.as_str());
    let mut out = Vec::new();
    if let Some(f) = front {
        out.push(("front", f));
    }
    for part in ["back", "spine", "disc", "cart"] {
        if let Some(m) = best(part, home) {
            out.push((part, m));
        }
    }
    out
}

/// Saves a picture once; later games or lookups reuse the saved file.
/// A scan saved as `file`: the one there, or downloaded. `refresh` ("Look again") downloads it again, keeping
/// the old one only when the download fails, so a broken or lower-quality file is replaced.
async fn keep(st: &AppState, url: &str, file: &Path, refresh: bool) -> Option<String> {
    if file.exists() && !refresh {
        return Some(media::url_for(&st.media_dir, file));
    }
    match media::download(st, url, file, "Image").await {
        Ok(u) => Some(u),
        Err(_) if file.exists() => Some(media::url_for(&st.media_dir, file)),
        Err(_) => None,
    }
}

/// The first of these addresses that has the picture. Looking again tries them all before settling for the saved one.
async fn keep_first(st: &AppState, urls: Vec<String>, file: &Path, refresh: bool) -> Option<String> {
    if file.exists() && !refresh {
        return Some(media::url_for(&st.media_dir, file));
    }
    for url in urls {
        if let Ok(u) = media::download(st, &url, file, "Image").await {
            return Some(u);
        }
    }
    file.exists().then(|| media::url_for(&st.media_dir, file))
}

fn tdb_regions(id: &str) -> Vec<&'static str> {
    let own: &[&str] = match id.as_bytes().get(3) {
        Some(b'E' | b'N') => &["US"],
        Some(b'J') => &["JA"],
        Some(b'K') => &["KO"],
        Some(b'P' | b'X' | b'Y' | b'Z' | b'U') => &["EN", "AU"],
        Some(b'D') => &["DE", "EN"],
        Some(b'F') => &["FR", "EN"],
        Some(b'S') => &["ES", "EN"],
        Some(b'I') => &["IT", "EN"],
        Some(b'H') => &["NL", "EN"],
        _ => &["US", "EN"],
    };
    let mut v = own.to_vec();
    for r in ["US", "EN"] {
        if !v.contains(&r) {
            v.push(r);
        }
    }
    v
}

/// GameTDB scans by game code: the full printed sleeve, and for GameCube / Wii the disc.
/// `system` is "wii" (GameCube and Wii, PNG sleeves) or "ds" (DS game codes like ADAE, JPEG sleeves).
async fn from_gametdb(st: &AppState, system: &str, id: &str, refresh: bool) -> Option<Map<String, Value>> {
    let ext = if system == "ds" { "jpg" } else { "png" };
    let dir = st.media_dir.join("case").join(format!("tdb-{id}"));
    let mut found = Map::new();
    let covers = tdb_regions(id).into_iter().flat_map(|r| ["coverfullHQ", "coverfull"].map(|kind| format!("https://art.gametdb.com/{system}/{kind}/{r}/{id}.{ext}"))).collect();
    found.set("full", keep_first(st, covers, &dir.join(format!("full.{ext}")), refresh).await?);
    if system == "wii" {
        let discs = tdb_regions(id).into_iter().map(|r| format!("https://art.gametdb.com/wii/disc/{r}/{id}.png")).collect();
        if let Some(u) = keep_first(st, discs, &dir.join("disc.png"), refresh).await {
            found.set("disc", u);
        }
    }
    found.set("source", "GameTDB");
    found.set("sourceUrl", format!("https://www.gametdb.com/{}/{id}", if system == "ds" { "DS" } else { "Wii" }));
    Some(found)
}

async fn from_launchbox(st: &Arc<AppState>, app: &tauri::AppHandle, game: &Game, parts: &[&str], prefer: Option<&str>, refresh: bool) -> Result<Option<Map<String, Value>>, String> {
    let platforms = lb_platforms(game.platform());
    if platforms.is_empty() {
        return Ok(None);
    }
    let ix = index(st, app, game.title()).await?;
    let mut names = vec![text::search_title(text::game_name(game.title(), game.platform()))];
    if let Some(n) = game.get("info").and_then(|i| i["name"].as_str()).filter(|n| !n.is_empty()) {
        names.insert(0, n.to_string());
    }
    let Some(g) = find(&ix, platforms, &names) else { return Ok(None) };
    let picks: Vec<(&str, LbImage)> = pick_images(g, prefer).into_iter().filter(|(p, _)| parts.contains(p)).map(|(p, m)| (p, m.clone())).collect();
    if picks.is_empty() {
        return Ok(None);
    }
    progress(app, game.title(), "Downloading the box scans", 0, 0);
    let dir = st.media_dir.join("case").join(format!("lb-{}", g.id));
    let mut found = Map::new();
    for (part, m) in picks {
        let ext = crate::playtime::ext_of(Path::new(&m.file));
        let ext = if ext.is_empty() { ".jpg".to_string() } else { ext };
        let url = format!("{LB_IMAGES}{}", text::enc(&m.file));
        // Named after the scan, so another region's scan of the same part never reuses this file.
        let stem: String = m.file.chars().filter(|c| c.is_ascii_alphanumeric()).take(12).collect();
        if let Some(u) = keep(st, &url, &dir.join(format!("{part}-{stem}{ext}")), refresh).await {
            found.set(part, u);
        }
    }
    if found.is_empty() {
        return Err("The box scans could not be downloaded.".into());
    }
    found.set("source", "LaunchBox");
    found.set("sourceUrl", format!("https://gamesdb.launchbox-app.com/games/details/{}", g.id));
    found.set("name", g.name.clone());
    Ok(Some(found))
}

/// Finds and saves the box scans for one game. Returns the caseArt saved on it ({ none: true } when nothing was found).
pub async fn fetch(st: &Arc<AppState>, app: &tauri::AppHandle, title: &str, refresh: bool) -> Result<Value, String> {
    let game = st.db().game(title).cloned().ok_or("Game not found in library.")?;
    let mut found = None;
    let mut disc_id = None;
    let system = match game.platform() {
        "GameCube" | "Wii" | "GameCube / Wii" => Some("wii"),
        "DS" => Some("ds"),
        _ => None,
    };
    if let Some(system) = system {
        let g = game.clone();
        disc_id = tauri::async_runtime::spawn_blocking(move || crate::playtime::game_id(&g)).await.ok().flatten();
        if let Some(id) = &disc_id {
            progress(app, title, "Looking on GameTDB", 0, 0);
            found = from_gametdb(st, system, id, refresh).await;
        }
    }
    let prefer = own_region(&game, disc_id.as_deref());
    match &mut found {
        None => found = from_launchbox(st, app, &game, &["front", "back", "spine", "disc", "cart"], prefer, refresh).await?,
        // GameTDB's disc pictures are only 160 px and it has no DS cartridges: LaunchBox's, when it has one.
        Some(tdb) => {
            let part = if system == Some("ds") { "cart" } else { "disc" };
            if let Ok(Some(lb)) = from_launchbox(st, app, &game, &[part], prefer, refresh).await {
                if let Some(pic) = lb.get(part) {
                    tdb.set(part, pic.clone());
                }
            }
        }
    }
    let mut art = found.unwrap_or_else(|| Map::from_iter([("none".to_string(), Value::Bool(true))]));
    art.set("checkedAt", iso_now());
    let art = Value::Object(art);
    let mut db = st.db();
    if let Some(g) = db.game_mut(title) {
        g.set("caseArt", art.clone());
    }
    st.write(&db);
    Ok(art)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game(id: u64, platform: &str, name: &str, alt: &[&str]) -> LbGame {
        LbGame { id, platform: platform.into(), name: name.into(), alt: alt.iter().map(|s| s.to_string()).collect(), images: Vec::new() }
    }

    #[test]
    fn matching() {
        let ix = LbIndex {
            version: INDEX_VERSION,
            games: vec![
                game(1, "Nintendo Switch", "Kirby and the Forgotten Land", &[]),
                game(2, "Nintendo Switch", "Kirby's Return to Dream Land Deluxe", &[]),
                game(3, "Nintendo 3DS", "Pokémon X", &["Pocket Monsters X"]),
                game(4, "Nintendo Switch 2", "Kirby and the Forgotten Land + Star-Crossed World", &[]),
            ],
        };
        let f = |p, n: &str| find(&ix, lb_platforms(p), &[n.to_string()]).map(|g| g.id);
        assert_eq!(f("Switch", "Kirby™ and the Forgotten Land"), Some(1));
        assert_eq!(f("3DS", "Pokemon X"), Some(3));
        assert_eq!(f("3DS", "Pocket Monsters X"), Some(3));
        assert_eq!(f("Switch", "Mario Kart 8 Deluxe"), None);
        assert_eq!(f("Wii", "Kirby and the Forgotten Land"), None);
    }

    #[test]
    fn picks_one_region() {
        let img = |kind: &str, region: &str, file: &str| LbImage { kind: kind.into(), region: region.into(), file: file.into() };
        let mut g = game(1, "Nintendo Switch", "X", &[]);
        g.images = vec![
            img("Box - Back", "Europe", "eb.jpg"),
            img("Box - Front", "Europe", "ef.jpg"),
            img("Box - Front", "North America", "nf.jpg"),
            img("Box - Back", "North America", "nb.jpg"),
            img("Box - Spine", "Europe", "es.jpg"),
            img("Cart - Front", "Japan", "jc.jpg"),
        ];
        let picks: Vec<(&str, &str)> = pick_images(&g, None).into_iter().map(|(p, m)| (p, m.file.as_str())).collect();
        assert_eq!(picks, vec![("front", "nf.jpg"), ("back", "nb.jpg"), ("spine", "es.jpg"), ("cart", "jc.jpg")]);
        let picks: Vec<(&str, &str)> = pick_images(&g, Some("Europe")).into_iter().map(|(p, m)| (p, m.file.as_str())).collect();
        assert_eq!(picks, vec![("front", "ef.jpg"), ("back", "eb.jpg"), ("spine", "es.jpg"), ("cart", "jc.jpg")]);
        let rom = |path: &str| Game::from_iter([("path".to_string(), Value::from(path))]);
        assert_eq!(own_region(&rom(r"E:\roms\Pokemon X (Europe) (En,Fr).3ds"), None), Some("Europe"));
        assert_eq!(own_region(&rom(r"E:\roms\Zelda [USA].wua"), None), Some("North America"));
        assert_eq!(own_region(&rom(r"E:\roms\Kirby [0100227010460000][v0].nsp"), None), None);
        assert_eq!(own_region(&rom(""), Some("GMSP01")), Some("Europe"));
        assert_eq!(tdb_regions("GALE01"), vec!["US", "EN"]);
        assert_eq!(tdb_regions("GALP01"), vec!["EN", "AU", "US"]);
    }

    /// Builds the index from a real Metadata.zip: cargo test real_index -- --ignored (set LB_ZIP to its path).
    #[test]
    #[ignore]
    fn real_index() {
        let zip = std::env::var("LB_ZIP").expect("LB_ZIP");
        let t = std::time::Instant::now();
        let ix = build_index(Path::new(&zip)).unwrap();
        let k = find(&ix, lb_platforms("Switch"), &["Kirby and the Forgotten Land".into()]).unwrap();
        println!("{} games in {:?}; Kirby = {} with {:?}", ix.games.len(), t.elapsed(), k.id, pick_images(k, None).iter().map(|(p, m)| (*p, m.file.as_str())).collect::<Vec<_>>());
        println!("index json: {} bytes", serde_json::to_vec(&ix).unwrap().len());
    }
}
