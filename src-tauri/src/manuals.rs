// Game manuals from the Internet Archive, saved as page pictures for the manual reader.
// Searching only lists uploads; nothing is downloaded until a manual is picked.
use crate::db::{iso_now, GameExt};
use crate::{media, text, AppState};
use serde_json::{json, Map, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::Emitter;

const MAX_PAGES: usize = 120;
const PAGE_WIDTH: u32 = 1100;
const WORKERS: usize = 6;

text::re!(MANUAL_WORD, r"(?i)\b(manual|instructions?|instruction booklet|booklet|handbook)\b");
text::re!(FOREIGN, r"(?i)\b(manual de instrucciones|manuel|mode d.emploi|spielanleitung|anleitung|istruzioni|handleiding|japan(ese)?|japon|korean|chinese|brasileiro|portugu[eê]s|espa[nñ]ol|fran[cç]ais|deutsch|italiano|nederlands|informations importantes)\b");
text::re!(NOT_MANUAL, r"(?i)\b(cover art|poster|strategy guide|player'?s guide|prima|bradygames|soundtrack|ost|artbook|art book|magazine|valentine|cards?|insert|flyer|catalog(ue)?)\b");
text::re!(NOISE, r"(?i)\b(manual|instructions?|booklet|handbook|nintendo|game ?cube|gamecube|wii u|wii|switch 2|switch|3ds|ds|ntsc|pal|usa|us|eur|europe|english|en|uk|gc|ngc|dol|rvl|ctr|hac|wup|playstation ?2|playstation ?3|playstation|ps2|ps3|xbox ?360|xbox|x360|microsoft|sony|scan|scans|game|games|the|a|of|for|and|official|original|complete)\b|\b[A-Z]{2,3}-[A-Z0-9]{3,4}(-[A-Z0-9]{3,4})*\b|\(.*?\)|\[.*?\]");

/// Words archive.org uploaders use for each console.
fn platform_words(platform: &str) -> &'static [&'static str] {
    match platform {
        "3DS" => &["3ds", "nintendo 3ds", "ctr"],
        "DS" => &["nintendo ds", "nds", "ds", "ntr"],
        "Switch" | "Switch 2" => &["switch", "hac"],
        "GameCube" => &["gamecube", "game cube", "dol", "ngc"],
        "Wii" => &["wii", "rvl"],
        "GameCube / Wii" => &["gamecube", "game cube", "wii", "dol", "rvl"],
        "Wii U" => &["wii u", "wup"],
        "PS2" => &["ps2", "playstation 2", "playstation2"],
        "PS3" => &["ps3", "playstation 3", "playstation3"],
        "Xbox" => &["xbox"],
        "Xbox 360" => &["xbox 360", "x360", "xbox360"],
        _ => &[],
    }
}

fn plain_name(name: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    let s: String = name.nfd().filter(|c| !('\u{300}'..='\u{36f}').contains(c) && !"™®©\"".contains(*c)).collect();
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

text::re!(ENGLISH, r"(?i)\b(en|eng|english)\b");
text::re!(C_WIIU, r"\bwii ?u\b");
text::re!(C_WII, r"\bwii\b");
text::re!(C_3DS, r"\b3ds\b");
text::re!(C_DS, r"\b(nds|ds)\b");
text::re!(C_SWITCH, r"\bswitch\b");
text::re!(C_GC, r"\b(game ?cube|gcn|ngc)\b");
text::re!(C_N64, r"\b(n64|nintendo 64)\b");
text::re!(C_X360, r"\b(xbox ?360|x360)\b");
text::re!(C_XBOX, r"\bxbox\b");
text::re!(C_PS2, r"\b(ps2|playstation ?2)\b");
text::re!(C_PS3, r"\b(ps3|playstation ?3)\b");
text::re!(C_OTHER, r"\b(snes|super nintendo|nes|gba|game ?boy|playstation|ps[145]|psx|psp|vita|xbox one|series x|sega|genesis)\b");
text::re!(C_PC, r"\b(pc|windows|steam)\b");

/// The consoles a title names ("Wii U" is not "Wii", "3DS" is not "DS").
fn consoles_in(lower: &str) -> Vec<&'static str> {
    let mut out = Vec::new();
    let mut t = lower.to_string();
    for (re, name) in [(&*C_WIIU, "Wii U"), (&*C_3DS, "3DS"), (&*C_X360, "Xbox 360"), (&*C_PS2, "PS2"), (&*C_PS3, "PS3")] {
        if re.is_match(&t) {
            out.push(name);
            t = re.replace_all(&t, " ").into_owned();
        }
    }
    for (re, name) in [(&*C_WII, "Wii"), (&*C_DS, "DS"), (&*C_SWITCH, "Switch"), (&*C_GC, "GameCube"), (&*C_N64, "N64"), (&*C_XBOX, "Xbox"), (&*C_PC, "PC"), (&*C_OTHER, "Other")] {
        if re.is_match(&t) {
            out.push(name);
        }
    }
    out
}
fn own_consoles(platform: &str) -> &'static [&'static str] {
    match platform {
        "GameCube / Wii" => &["GameCube", "Wii"],
        "Switch 2" | "Switch" => &["Switch"],
        "GameCube" => &["GameCube"],
        "Wii" => &["Wii"],
        "Wii U" => &["Wii U"],
        "3DS" => &["3DS"],
        "DS" => &["DS"],
        "PS2" => &["PS2"],
        "PS3" => &["PS3"],
        "Xbox" => &["Xbox"],
        "Xbox 360" => &["Xbox 360"],
        "N64" => &["N64"],
        "Steam" | "Epic Games" | "Recomp" => &["PC"],
        // The older consoles aren't told apart
        _ => &["Other"],
    }
}
text::re!(DUMP,r"(?i)\[[0-9a-f]{16}\]|^[0-9a-f]{16}$");
/// archive.org collections that hold scanned game manuals.
const MANUAL_COLLECTIONS: [&str; 6] = ["consolemanuals", "consolemanuals_unsorted", "manuals", "manuals_contributions", "gamemanuals", "videogamemanuals"];
/// Collections whose uploads are never a downloadable manual: let's plays, strategy guides, comics, lending-library books.
fn excluded(collection: &str) -> bool {
    ["lparchive", "strategyguides", "comics", "printdisabled", "inlibrary", "internetarchivebooks", "lendinglibrary", "magazine"].iter().any(|c| collection.contains(c))
}

/// The words of a game's name worth searching for.
fn search_words(name: &str) -> Vec<String> {
    const SKIP: [&str; 9] = ["the", "of", "a", "an", "and", "to", "in", "on", "for"];
    let mut words: Vec<String> = text::norm(name).split(' ').filter(|w| !w.is_empty() && !SKIP.contains(w)).map(String::from).collect();
    words.dedup();
    words.truncate(8);
    words
}

/// How likely an upload is this game's English manual (below 0.45 isn't shown), or None when it can't be one.
fn score(name: &str, platform: &str, title: &str, language: &str, collections: &[String]) -> Option<f64> {
    if DUMP.is_match(title.trim()) || collections.iter().any(|c| excluded(c)) {
        return None;
    }
    let in_manuals = collections.iter().any(|c| MANUAL_COLLECTIONS.contains(&c.as_str()));
    let lower = title.to_lowercase();
    let core = NOISE.replace_all(title, " ");
    let wanted = NOISE.replace_all(name, " ");
    // Most of the name has to be there: "Animal Crossing: New Leaf" is not "Animal Crossing".
    let mut s = text::similarity(&core, &wanted);
    if s < 0.6 {
        return None;
    }
    // A remake or remaster ("HD", "3D", "Deluxe") is another game's manual, or the other way round.
    let (have, want) = (text::norm(&core), text::norm(&wanted));
    let words = |t: &str| t.split(' ').map(String::from).collect::<std::collections::HashSet<_>>();
    let (have, want) = (words(&have), words(&want));
    if ["hd", "3d", "deluxe", "dx", "remastered", "remaster", "plus", "ultimate", "definitive"].iter().any(|v| have.contains(*v) != want.contains(*v)) {
        s -= 0.35;
    }
    // An upload for another console.
    let theirs = consoles_in(&lower);
    if !theirs.is_empty() && !theirs.iter().any(|c| own_consoles(platform).contains(c)) {
        s -= 0.35;
    }
    // An upload named after the game alone is often its manual; one that adds other words (cards, egg holders) isn't.
    if MANUAL_WORD.is_match(title) || in_manuals {
        s += 0.25;
    } else if text::norm(&core) != text::norm(&wanted) {
        s -= 0.4;
    }
    if in_manuals {
        s += 0.2;
    }
    // Whole words only: "ds" isn't in "legends", "hac" isn't in "hack"
    let padded = format!(" {} ", text::norm(title));
    if platform_words(platform).iter().any(|w| padded.contains(&format!(" {w} "))) {
        s += 0.15;
    }
    let lang = language.to_lowercase();
    let says_english = ENGLISH.is_match(title);
    if FOREIGN.is_match(title) || (!says_english && !lang.is_empty() && !lang.starts_with("en")) {
        s -= 0.4;
    }
    if NOT_MANUAL.is_match(title) {
        s -= 0.6;
    }
    Some(s)
}

async fn get_json(st: &AppState, url: &str) -> Result<Value, String> {
    let res = st.http.get(url).timeout(Duration::from_secs(45)).send().await.map_err(|e| format!("The Internet Archive could not be reached ({e})."))?;
    if !res.status().is_success() {
        return Err(format!("The Internet Archive answered with error {}.", res.status().as_u16()));
    }
    res.json().await.map_err(|e| format!("The Internet Archive sent something unexpected ({e})."))
}

fn first(v: &Value) -> String {
    match v {
        Value::Array(a) => a.first().map(first).unwrap_or_default(),
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

/// Manual uploads for one game, best first.
pub async fn search(st: &AppState, title: &str, query: Option<&str>) -> Result<Vec<Value>, String> {
    let game = st.db().game(title).cloned().ok_or("Game not found in library.")?;
    let name = query.map(str::trim).filter(|q| !q.is_empty()).map(String::from).unwrap_or_else(|| {
        let n = game.get("info").and_then(|i| i["name"].as_str()).filter(|n| !n.is_empty()).map(String::from);
        n.unwrap_or_else(|| text::search_title(text::game_name(game.title(), game.platform())))
    });
    let name = plain_name(&name);
    let words = search_words(&name);
    if words.is_empty() {
        return Ok(Vec::new());
    }
    // Every word of the name in the upload's title, in any order: first among the manual collections, then anywhere.
    let all = format!("title:({}) AND mediatype:texts", words.join(" AND "));
    let queries = [format!("{all} AND collection:({})", MANUAL_COLLECTIONS.join(" OR ")), all];
    let mut seen = std::collections::HashSet::new();
    let mut out: Vec<(f64, Value)> = Vec::new();
    for q in queries {
        let url = format!(
            "https://archive.org/advancedsearch.php?q={}&fl[]=identifier&fl[]=title&fl[]=language&fl[]=imagecount&fl[]=collection&rows=60&output=json",
            text::enc(&q)
        );
        let docs = get_json(st, &url).await?["response"]["docs"].as_array().cloned().unwrap_or_default();
        for d in docs {
            let id = first(&d["identifier"]);
            if id.is_empty() || !seen.insert(id.clone()) {
                continue;
            }
            let t = first(&d["title"]);
            let language = first(&d["language"]);
            let collections: Vec<String> = match &d["collection"] {
                Value::Array(a) => a.iter().filter_map(|c| c.as_str().map(String::from)).collect(),
                Value::String(c) => vec![c.clone()],
                _ => Vec::new(),
            };
            let Some(s) = score(&name, game.platform(), &t, &language, &collections).filter(|s| *s >= 0.45) else { continue };
            let pages = first(&d["imagecount"]).parse::<u64>().unwrap_or(0);
            out.push((
                s,
                json!({
                    "id": id, "title": t, "language": language, "pages": pages,
                    "thumb": format!("https://archive.org/services/img/{}", text::enc(&id)),
                    "url": format!("https://archive.org/details/{}", text::enc(&id)),
                }),
            ));
        }
    }
    out.sort_by(|a, b| b.0.total_cmp(&a.0));
    Ok(out.into_iter().take(10).map(|(_, v)| v).collect())
}

/// Page addresses of an upload: archive.org's page renderer for scanned books, or the uploader's own loose pictures.
async fn page_urls(st: &AppState, id: &str) -> Result<Vec<String>, String> {
    let meta = get_json(st, &format!("https://archive.org/metadata/{}", text::enc(id))).await?;
    let files = meta["files"].as_array().cloned().unwrap_or_default();
    let name_of = |f: &Value| f["name"].as_str().unwrap_or("").to_string();
    let base = format!("https://archive.org/download/{}", text::enc(id));
    if files.iter().any(|f| name_of(f).ends_with("_jp2.zip") || name_of(f).ends_with("_jp2.tar")) {
        let mut count = first(&meta["metadata"]["imagecount"]).parse::<usize>().unwrap_or(0);
        if count == 0 {
            if let Some(f) = files.iter().find(|f| name_of(f).ends_with("_page_numbers.json")) {
                let pages = get_json(st, &format!("{base}/{}", text::enc(&name_of(f)))).await.ok();
                count = pages.and_then(|p| p["pages"].as_array().map(Vec::len)).unwrap_or(0);
            }
        }
        if count > 0 {
            return Ok((0..count.min(MAX_PAGES)).map(|i| format!("{base}/page/n{i}_w{PAGE_WIDTH}.jpg")).collect());
        }
    }
    let mut pictures: Vec<String> = files
        .iter()
        .filter(|f| {
            let n = name_of(f).to_lowercase();
            let size = first(&f["size"]).parse::<u64>().unwrap_or(0);
            (n.ends_with(".jpg") || n.ends_with(".jpeg") || n.ends_with(".png"))
                && f["source"].as_str() == Some("original")
                && !n.contains("thumb")
                && !n.contains("__ia_")
                && (size == 0 || (15_000..60_000_000).contains(&size))
        })
        .map(name_of)
        .collect();
    pictures.sort_by(|a, b| natural(a).cmp(&natural(b)));
    if pictures.is_empty() {
        return Err("This upload has no page pictures to show. Try another one.".into());
    }
    Ok(pictures.into_iter().take(MAX_PAGES).map(|n| format!("{base}/{}", n.split('/').map(text::enc).collect::<Vec<_>>().join("/"))).collect())
}

/// Sort key that puts "page2" before "page10".
fn natural(s: &str) -> Vec<(String, u64)> {
    let mut out = Vec::new();
    let mut word = String::new();
    let mut num = String::new();
    for c in s.to_lowercase().chars() {
        if c.is_ascii_digit() {
            num.push(c);
        } else {
            if !num.is_empty() {
                out.push((std::mem::take(&mut word), num.parse().unwrap_or(0)));
                num.clear();
            }
            word.push(c);
        }
    }
    out.push((word, num.parse().unwrap_or(0)));
    out
}

fn folder_for(st: &AppState, id: &str) -> PathBuf {
    let safe: String = id.chars().map(|c| if c.is_ascii_alphanumeric() || "-_.".contains(c) { c } else { '_' }).collect();
    st.media_dir.join("manuals").join(safe.trim_matches('.'))
}

/// Downloads a picked manual's pages (pages already saved are kept) and saves it on the game.
pub async fn download(st: &Arc<AppState>, app: &tauri::AppHandle, title: &str, id: &str, label: &str) -> Result<Value, String> {
    if id.is_empty() || id.len() > 200 || id.contains(['/', '\\']) {
        return Err("That manual could not be found.".into());
    }
    // Which download is the game's newest: one that finishes after the manual was removed, or after another
    // manual was picked, doesn't put its manual back
    // (kept in memory, by game title: nothing of it is saved in the library)
    static DOWNLOADS: AtomicUsize = AtomicUsize::new(0);
    let ticket = DOWNLOADS.fetch_add(1, Ordering::SeqCst);
    st.db().game(title).ok_or("Game not found in library.")?;
    tickets().insert(title.to_string(), ticket);
    let emit = |done: usize, total: usize, stage: &str| {
        let _ = app.emit("arcade:manual-progress", json!({ "title": title, "done": done, "total": total, "stage": stage }));
    };
    emit(0, 0, "Finding the pages");
    let urls = page_urls(st, id).await?;
    let total = urls.len();
    let dir = folder_for(st, id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let files: Vec<PathBuf> = urls
        .iter()
        .enumerate()
        .map(|(i, u)| {
            let ext = if u.to_lowercase().ends_with(".png") { "png" } else { "jpg" };
            dir.join(format!("p{:03}.{ext}", i + 1))
        })
        .collect();
    let jobs = Arc::new((urls, files.clone()));
    let next = Arc::new(AtomicUsize::new(0));
    let done = Arc::new(AtomicUsize::new(files.iter().filter(|f| f.exists()).count()));
    emit(done.load(Ordering::SeqCst), total, "Downloading pages");
    // Pages saved earlier are there straight away; the reader can open as soon as the cover is in.
    for (i, f) in files.iter().enumerate().filter(|(_, f)| f.exists()) {
        let _ = app.emit("arcade:manual-progress", json!({ "title": title, "done": done.load(Ordering::SeqCst), "total": total, "stage": "Downloading pages", "index": i, "url": media::url_for(&st.media_dir, f) }));
    }
    let mut workers = Vec::new();
    for _ in 0..WORKERS {
        let (st, app, jobs, next, done, title) = (st.clone(), app.clone(), jobs.clone(), next.clone(), done.clone(), title.to_string());
        workers.push(tauri::async_runtime::spawn(async move {
            loop {
                let i = next.fetch_add(1, Ordering::SeqCst);
                let Some((url, file)) = jobs.0.get(i).zip(jobs.1.get(i)) else { break };
                if file.exists() {
                    continue;
                }
                for attempt in 0..3 {
                    if attempt > 0 {
                        tokio::time::sleep(Duration::from_secs(3 * attempt)).await;
                    }
                    if save_page(&st, url, file).await.is_ok() {
                        let n = done.fetch_add(1, Ordering::SeqCst) + 1;
                        let page = media::url_for(&st.media_dir, file);
                        let _ = app.emit("arcade:manual-progress", json!({ "title": title, "done": n, "total": jobs.0.len(), "stage": "Downloading pages", "index": i, "url": page }));
                        break;
                    }
                }
            }
        }));
    }
    for w in workers {
        let _ = w.await;
    }
    let pages: Vec<Value> = files.iter().map(|f| if f.exists() { Value::String(media::url_for(&st.media_dir, f)) } else { Value::Null }).collect();
    let have = pages.iter().filter(|p| !p.is_null()).count();
    if have == 0 {
        let mut t = tickets();
        if t.get(title) == Some(&ticket) {
            t.remove(title);
        }
        drop(t);
        return Err("None of the pages could be downloaded. The Internet Archive may be busy; try again in a minute.".into());
    }
    let mut manual = Map::new();
    manual.set("id", id);
    manual.set("title", label);
    manual.set("source", "Internet Archive");
    manual.set("url", format!("https://archive.org/details/{}", text::enc(id)));
    manual.set("pages", pages);
    manual.set("missing", (total - have) as i64);
    manual.set("savedAt", iso_now());
    let manual = Value::Object(manual);
    let mut db = st.db();
    let Some(g) = db.game_mut(title) else { return Ok(manual) };
    if tickets().get(title) != Some(&ticket) {
        return Err("This manual was removed or replaced while it downloaded.".into());
    }
    tickets().remove(title);
    g.set("manual", manual.clone());
    st.write(&db);
    Ok(manual)
}

async fn save_page(st: &AppState, url: &str, file: &std::path::Path) -> Result<(), String> {
    let res = st.http.get(url).timeout(Duration::from_secs(120)).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(res.status().to_string());
    }
    let kind = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    if !kind.starts_with("image/") || bytes.len() < 2000 {
        return Err("not a page picture".into());
    }
    // Its own name: two downloads of the same manual at once (two games, or a retry) can't write one file
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let tmp = file.with_extension(format!("{}.part", NEXT.fetch_add(1, Ordering::SeqCst)));
    std::fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, file).map_err(|e| e.to_string())
}

/// The newest manual download of each game.
fn tickets() -> std::sync::MutexGuard<'static, std::collections::HashMap<String, usize>> {
    static TICKETS: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, usize>>> = std::sync::LazyLock::new(Default::default);
    TICKETS.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn clear(st: &AppState, title: &str) {
    tickets().remove(title); // a download still running doesn't bring the manual back
    let mut db = st.db();
    if let Some(g) = db.game_mut(title) {
        g.remove("manual");

    }
    st.write(&db);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scoring() {
        let none: &[String] = &[];
        let s = |t: &str, lang: &str| score("Super Mario Sunshine", "GameCube", t, lang, none).unwrap_or(-9.0);
        assert!(s("Super Mario Sunshine Instruction Booklet", "eng") > 1.0);
        assert!(s("Super Mario Sunshine Game Cube Manual;", "") > 1.0);
        assert!(s("Super Mario Sunshine - Nintendo GameCube - Spielanleitung", "") < s("Super Mario Sunshine Game Cube Manual;", ""));
        assert!(s("Super Mario Sunshine Manual De Instrucciones", "spa") < 0.9);
        assert!(s("Super Mario Sunshine (USA)", "") > 0.45);
        let k = |t: &str| score("Kirby and the Forgotten Land", "Switch", t, "eng", none).unwrap_or(-9.0);
        assert!(k("Kirby And The Forgotten Land For Display Only cover art") < 0.45);
        assert!(k("Kirby and the Forgotten Land Valentines Cards 2022") < 0.45);
        assert!(k("Kirby and the Forgotten Land Egg Holders") < 0.45);
        // A manual collection counts as saying "manual"; let's plays, dumps and strategy guides never show.
        let wind = "The Legend of Zelda: The Wind Waker HD";
        assert!(score(wind, "Wii U", wind, "", &["manuals".into()]).unwrap() > 1.0);
        assert!(score(wind, "Wii U", "Legend of Zelda: Wind Waker HD", "", &["lparchive-epub".into()]).is_none());
        assert!(score("Paper Mario Color Splash", "Wii U", "PAPER MARIO Color Splash [000500001F600A00]", "", none).is_none());
        assert_eq!(search_words("The Legend of Zelda: Ocarina of Time 3D"), ["legend", "zelda", "ocarina", "time", "3d"]);
        assert_eq!(search_words("Pokémon X"), ["pokemon", "x"]);
        let m: &[String] = &["manuals".into()];
        assert!(score("Animal Crossing", "GameCube", "Animal Crossing: New Leaf scans", "eng", m).is_none());
        assert!(score("New Super Mario Bros. 2", "3DS", "New Super Mario Bros. Wii - PAL Manual + 2 Player Guide", "eng", none).unwrap_or(-9.0) < 0.9);
        assert!(score("Mario Kart 7", "3DS", "Mario Kart 7 Super Sound Racing Game", "jpn", m).is_none());
        let ww = score("The Legend of Zelda: The Wind Waker", "GameCube", "The Legend of Zelda: The Wind Waker HD", "", m).unwrap();
        let gc = score("The Legend of Zelda: The Wind Waker", "GameCube", "The Legend of Zelda The Wind Waker GameCube Manual", "", m).unwrap();
        assert!(gc > ww + 0.3);
        assert!(score("Mario & Luigi: Paper Jam", "3DS", "Electronic Manual: Nintendo 3DS – Mario & Luigi: Paper Jam (EN)", "ger", m).unwrap() > 1.0);
        assert_eq!(consoles_in("zelda wii u manual"), ["Wii U"]);
        assert_eq!(consoles_in("mario wii manual"), ["Wii"]);
        assert_eq!(consoles_in("halo 3 xbox 360 manual"), ["Xbox 360"]);
        assert_eq!(consoles_in("halo xbox manual"), ["Xbox"]);
        assert_eq!(consoles_in("god of war playstation 2 manual"), ["PS2"]);
        // A PS2 game's manual beats the same game's PS3 remaster manual.
        let ps2 = score("God of War", "PS2", "God of War PlayStation 2 Manual", "eng", m).unwrap();
        let ps3 = score("God of War", "PS2", "God of War PS3 Manual", "eng", m).unwrap();
        assert!(ps2 > ps3 + 0.3);
        assert_eq!(plain_name("Pokémon™ X"), "Pokemon X");
        let mut v = vec!["p10.jpg", "p2.jpg", "p1.jpg"];
        v.sort_by(|a, b| natural(a).cmp(&natural(b)));
        assert_eq!(v, ["p1.jpg", "p2.jpg", "p10.jpg"]);
    }
}
