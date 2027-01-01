// How well a game runs, from each emulator project's public compatibility data:
//   3DS      -> Azahar's compatibility list (by title ID)
//   GameCube -> Dolphin wiki (by disc ID): star rating, known problems, latest test report
//   Wii      -> same as GameCube
//   Wii U    -> Cemu wiki (by game name): rating
//   Switch 2 -> Lichii's community reports (by SteamGridDB ID): result, report count, latest report
// Switch (Eden) has no public list, so it returns None.
use crate::db::{as_int, js_string, truthy};
use crate::text::{enc, plain, problems, re, similarity, take_chars};
use crate::AppState;
use serde_json::{json, Value};
use std::time::Duration;

pub const USER_AGENT: &str = "ArcadeLibrary/0.1 (personal game launcher)";
const AZAHAR_LIST: &str = "https://raw.githubusercontent.com/azahar-emu/compatibility-list/master/compatibility_list.json";
const LICHII_SITE: &str = "https://lichii.zortos.me";
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

fn azahar_label(code: &Value) -> (&'static str, &'static str) {
    match as_int(code) {
        Some(0) => ("Perfect", "great"),
        Some(1) => ("Great", "great"),
        Some(2) => ("Okay", "okay"),
        Some(3) => ("Bad", "bad"),
        Some(4) => ("Intro / menu only", "bad"),
        Some(5) => ("Won't boot", "broken"),
        _ => ("Not tested yet", "unknown"),
    }
}
fn dolphin_label(stars: i64) -> (&'static str, &'static str) {
    match stars {
        5 => ("Perfect", "great"),
        4 => ("Playable", "great"),
        3 => ("Runs, with problems", "okay"),
        2 => ("Starts, then breaks", "bad"),
        1 => ("Broken", "broken"),
        _ => ("Not rated yet", "unknown"),
    }
}
/// Cemu's ratings. Lichii's site uses the same five words, plus "Untested".
fn cemu_level(rating: &str) -> &'static str {
    match rating.to_lowercase().as_str() {
        "perfect" | "playable" => "great",
        "runs" => "okay",
        "loads" => "bad",
        "unplayable" => "broken",
        _ => "unknown",
    }
}
fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

async fn get_json(st: &AppState, url: &str) -> Result<Value, String> {
    let host = url::Url::parse(url).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default();
    let res = st
        .http
        .get(url)
        .header("User-Agent", USER_AGENT)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|_| format!("couldn't reach {host}. The site may be down for a moment."))?;
    if !res.status().is_success() {
        return Err(format!("{host} answered with error {}.", res.status().as_u16()));
    }
    res.json().await.map_err(|_| format!("{host} sent an unreadable answer."))
}

/// Azahar's whole list is one file; keep a copy for a day.
async fn azahar_list(st: &AppState) -> Result<Value, String> {
    let file = st.cache_dir.join("azahar-compatibility.json");
    let mut memo = st.azahar.lock().await;
    if let Some((at, list)) = memo.as_ref() {
        if now_ms() - at < DAY_MS {
            return Ok(list.clone());
        }
    }
    let saved: Option<Value> = std::fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str(&t).ok());
    if let Some(saved) = &saved {
        if saved["at"].as_i64().is_some_and(|at| now_ms() - at < DAY_MS) {
            *memo = Some((saved["at"].as_i64().unwrap(), saved["list"].clone()));
            return Ok(saved["list"].clone());
        }
    }
    match get_json(st, AZAHAR_LIST).await {
        Ok(list) => {
            let at = now_ms();
            let _ = std::fs::create_dir_all(&st.cache_dir);
            let _ = std::fs::write(&file, json!({ "at": at, "list": list }).to_string());
            *memo = Some((at, list.clone()));
            Ok(list)
        }
        // Offline: an older copy is better than nothing.
        Err(e) => saved.map(|s| s["list"].clone()).ok_or(e),
    }
}

/// By title ID first. The list often only has the US release, so fall back to the official name.
async fn for_azahar(st: &AppState, title_id: Option<&str>, name: &str) -> Result<Value, String> {
    let id = title_id.unwrap_or("").to_uppercase();
    let list = azahar_list(st).await?;
    let entries = list.as_array().cloned().unwrap_or_default();
    let mut entry = entries.iter().find(|e| e["releases"].as_array().is_some_and(|rs| rs.iter().any(|r| !id.is_empty() && js_string(&r["id"]).to_uppercase() == id)));
    if entry.is_none() && !name.is_empty() {
        let mut best: Option<(&Value, f64)> = None;
        for e in &entries {
            let s = similarity(name, e["title"].as_str().unwrap_or(""));
            if s >= 0.85 && best.is_none_or(|(_, b)| s > b) {
                best = Some((e, s));
            }
        }
        entry = best.map(|(e, _)| e);
    }
    let Some(entry) = entry else {
        return Ok(json!({ "source": "Azahar", "label": "Not in the list", "level": "unknown", "problems": [] }));
    };
    let (label, level) = azahar_label(&entry["compatibility"]);
    Ok(json!({ "source": "Azahar", "label": label, "level": level, "problems": [], "listedAs": entry["title"] }))
}

/// How old a cached file is. A date in the future (the clock was changed) counts from now, instead of making
/// the file look stale for ever.
pub fn cache_age(file: &std::path::Path) -> Option<Duration> {
    let modified = std::fs::metadata(file).and_then(|m| m.modified()).ok()?;
    Some(modified.elapsed().unwrap_or_else(|_| {
        touch(file, std::time::SystemTime::now());
        Duration::ZERO
    }))
}
fn touch(file: &std::path::Path, at: std::time::SystemTime) {
    if let Ok(f) = std::fs::File::options().write(true).open(file) {
        let _ = f.set_modified(at);
    }
}
/// A stale cached file that couldn't be downloaded again (offline, site down) is used for `wait` more before
/// the next try, so every lookup in the meantime doesn't try (and wait for) the download again.
pub fn try_again_in(file: &std::path::Path, max_age: Duration, wait: Duration) {
    if let Some(at) = std::time::SystemTime::now().checked_sub(max_age.saturating_sub(wait)) {
        touch(file, at);
    }
}

/// A big list kept in the cache folder, downloaded again when older than `max_age_ms` (or an old copy when offline).
async fn cached_text(st: &AppState, file_name: &str, url: &str, max_age_ms: i64) -> Result<String, String> {
    let file = st.cache_dir.join(file_name);
    let age = cache_age(&file).map(|d| d.as_millis() as i64);
    if age.is_some_and(|a| a < max_age_ms) {
        if let Ok(text) = std::fs::read_to_string(&file) {
            return Ok(text);
        }
    }
    let host = url::Url::parse(url).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default();
    let fetched = async {
        let res = st.http.get(url).header("User-Agent", USER_AGENT).send().await.map_err(|_| format!("couldn't reach {host}. The site may be down for a moment."))?;
        if !res.status().is_success() {
            return Err(format!("{host} answered with error {}.", res.status().as_u16()));
        }
        res.text().await.map_err(|e| e.to_string())
    }
    .await;
    match fetched {
        Ok(text) => {
            let _ = std::fs::create_dir_all(&st.cache_dir);
            // Swapped in whole, so a lookup at the same moment never reads half a list
            static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
            let tmp = file.with_extension(format!("{}.tmp", N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
            if std::fs::write(&tmp, &text).and_then(|_| std::fs::rename(&tmp, &file)).is_err() {
                let _ = std::fs::remove_file(&tmp);
            }
            Ok(text)
        }
        Err(e) => {
            let old = std::fs::read_to_string(&file).map_err(|_| e)?;
            try_again_in(&file, Duration::from_millis(max_age_ms.max(0) as u64), Duration::from_secs(3600));
            Ok(old)
        }
    }
}

/// PCSX2's game database (GameIndex.yaml in its source code): every PS2 release with its serial and a rating
/// from 0 (unknown) to 6 (perfect). By the disc's serial, or by name when the serial can't be read.
async fn for_pcsx2(st: &AppState, serial: Option<&str>, name: &str) -> Result<Value, String> {
    const URL: &str = "https://raw.githubusercontent.com/PCSX2/pcsx2/master/bin/resources/GameIndex.yaml";
    let text = cached_text(st, "pcsx2-gameindex.yaml", URL, 7 * DAY_MS).await?;
    // Entries are "SLUS-20946:" at the start of a line, then indented "name:" and "compat:" lines.
    let mut entries: Vec<(String, String, i64)> = Vec::new();
    for line in text.lines() {
        if !line.starts_with([' ', '#', '\t']) && line.ends_with(':') && line.len() > 1 {
            entries.push((line.trim_end_matches(':').to_string(), String::new(), 0));
        } else if let Some(e) = entries.last_mut() {
            let l = line.trim();
            if let Some(n) = l.strip_prefix("name:") {
                if e.1.is_empty() {
                    e.1 = n.trim().trim_matches('"').to_string();
                }
            } else if let Some(c) = l.strip_prefix("compat:") {
                e.2 = c.trim().parse().unwrap_or(0);
            }
        }
    }
    let wanted = serial.map(str::to_uppercase);
    let entry = wanted.as_ref().and_then(|s| entries.iter().find(|e| &e.0 == s)).or_else(|| {
        // By name: the closest title, and among its releases the best-rated one
        let scored = entries.iter().map(|e| (similarity(name, &e.1), e)).filter(|(s, _)| *s >= 0.85);
        scored.max_by(|a, b| a.0.total_cmp(&b.0).then(a.1 .2.cmp(&b.1 .2))).map(|(_, e)| e)
    });
    let Some((serial, listed, compat)) = entry else {
        return Ok(json!({ "source": "PCSX2", "label": "Not in the list", "level": "unknown", "problems": [], "url": "https://pcsx2.net/compat" }));
    };
    let (label, level) = match compat {
        6 => ("Perfect", "great"),
        5 => ("Playable", "great"),
        4 => ("In-game", "okay"),
        3 => ("Menus only", "bad"),
        2 => ("Intro only", "bad"),
        1 => ("Won't boot", "broken"),
        _ => ("Not tested yet", "unknown"),
    };
    Ok(json!({
        "source": "PCSX2", "label": label, "level": level, "problems": [], "listedAs": listed,
        "summary": format!("Disc {serial} in PCSX2's game database"),
        "url": "https://pcsx2.net/compat",
    }))
}

/// xemu's compatibility reports (reports.xemu.app), found by the title ID in the disc's default.xbe.
async fn for_xemu(st: &AppState, title_id: Option<&str>) -> Result<Value, String> {
    let Some(hex) = title_id else {
        return Ok(json!({ "source": "xemu", "label": "Unknown", "level": "unknown", "problems": [], "summary": "Its title ID couldn't be read from the game file, which xemu's reports are filed under.", "url": "https://xemu.app/#compatibility" }));
    };
    let id = i64::from_str_radix(hex, 16).map_err(|e| e.to_string())?;
    let text = cached_text(st, "xemu-reports.json", "https://reports.xemu.app/compatibility", DAY_MS).await?;
    let reports: Value = serde_json::from_str(&text).map_err(|e| format!("xemu's reports couldn't be read ({e})."))?;
    let mut mine: Vec<&Value> = reports.as_array().into_iter().flatten().filter(|r| as_int(&r["xbe_cert_title_id"]) == Some(id)).collect();
    let url = format!("https://xemu.app/titles/{}/", hex.to_lowercase());
    if mine.is_empty() {
        return Ok(json!({ "source": "xemu", "label": "Not tested yet", "level": "unknown", "problems": [], "url": url }));
    }
    // The newest report says how it runs today.
    mine.sort_by_key(|r| as_int(&r["created_at"]).unwrap_or(0));
    let last = mine[mine.len() - 1];
    let (label, level) = match last["compat_rating"].as_str().unwrap_or("") {
        "Perfect" => ("Perfect", "great"),
        "Playable" => ("Playable", "great"),
        "Starts" => ("Starts", "okay"),
        "Intro" => ("Intro only", "bad"),
        "Broken" => ("Won't boot", "broken"),
        _ => ("Not tested yet", "unknown"),
    };
    let when = as_int(&last["created_at"]).and_then(|t| chrono::DateTime::from_timestamp(t, 0)).map(|d| d.format("%B %-d, %Y").to_string()).unwrap_or_default();
    let note = last["compat_comments"].as_str().map(str::trim).filter(|c| !c.is_empty()).map(|c| take_chars(c, 220));
    Ok(json!({
        "source": "xemu", "label": label, "level": level, "problems": [],
        "summary": format!(
            "{} report{} · newest with xemu {}{}",
            mine.len(),
            if mine.len() == 1 { "" } else { "s" },
            js_string(&last["xemu_version"]),
            if when.is_empty() { String::new() } else { format!(", {when}") }
        ),
        "best": note,
        "url": url,
    }))
}

/// Xenia's compatibility tracker: one GitHub issue per game ("4D5307E6 - Halo 3") labelled with how far it gets.
async fn for_xenia(st: &AppState, name: &str) -> Result<Value, String> {
    let q = format!("repo:xenia-project/game-compatibility \"{}\" in:title is:issue", name.replace('"', ""));
    let data = get_json(st, &format!("https://api.github.com/search/issues?q={}&per_page=20", enc(&q))).await?;
    let items = data["items"].as_array().cloned().unwrap_or_default();
    let best = items
        .iter()
        .map(|i| {
            let title = i["title"].as_str().unwrap_or("");
            let listed = title.split_once(" - ").map(|(_, n)| n).unwrap_or(title).trim().to_string();
            (similarity(name, &listed), listed, i)
        })
        .filter(|(s, _, _)| *s >= 0.8)
        .max_by(|a, b| a.0.total_cmp(&b.0));
    let Some((_, listed, issue)) = best else {
        return Ok(json!({ "source": "Xenia", "label": "Not in the list", "level": "unknown", "problems": [], "url": "https://github.com/xenia-project/game-compatibility/issues" }));
    };
    let labels: Vec<String> = issue["labels"].as_array().into_iter().flatten().filter_map(|l| l["name"].as_str().map(String::from)).collect();
    let state = labels.iter().find_map(|l| l.strip_prefix("state-")).unwrap_or("");
    let (label, level) = match state {
        "playable" => ("Playable", "great"),
        "gameplay" => ("Gameplay", "okay"),
        "menus" => ("Menus only", "bad"),
        "intro" => ("Intro only", "bad"),
        "load" => ("Loads only", "bad"),
        "crash" => ("Crashes", "broken"),
        "nothing" => ("Won't boot", "broken"),
        _ => ("Not tested yet", "unknown"),
    };
    // The other labels name what goes wrong: "gpu-drawing-corrupt" -> "gpu drawing corrupt"
    let issues: Vec<String> = labels.iter().filter(|l| !l.starts_with("state-") && !l.starts_with("tech-") && !l.starts_with("marketplace-")).take(5).map(|l| l.replace('-', " ")).collect();
    Ok(json!({
        "source": "Xenia", "label": label, "level": level, "problems": [], "listedAs": listed,
        "summary": if issues.is_empty() { Value::Null } else { Value::String(format!("Noted: {}", issues.join(", "))) },
        "url": issue["html_url"],
    }))
}

/// RPCS3's compatibility list (rpcs3.net), by PS3 title ID ("BLUS30443") or, without one, by name.
async fn for_rpcs3(st: &AppState, title_id: Option<&str>, name: &str) -> Result<Value, String> {
    let id = title_id.unwrap_or("").to_uppercase();
    let mut query = if id.is_empty() { name } else { &id };
    let search = |q: &str| format!("https://rpcs3.net/compatibility?api=v1&g={}", enc(q));
    let mut results = get_json(st, &search(query)).await?["results"].as_object().cloned().unwrap_or_default();
    // A regional release RPCS3's list doesn't have (by its title ID): looked up by the game's name instead
    if !id.is_empty() && !results.contains_key(&id) && !name.is_empty() {
        query = name;
        results.extend(get_json(st, &search(name)).await?["results"].as_object().cloned().unwrap_or_default());
    }
    // The exact release first, else the entry whose title is closest to the game's name.
    let entry = results.get(&id).cloned().or_else(|| {
        results
            .values()
            .map(|e| (similarity(name, e["title"].as_str().unwrap_or("")), e))
            .filter(|(s, _)| *s >= 0.85)
            .max_by(|a, b| a.0.total_cmp(&b.0))
            .map(|(_, e)| e.clone())
    });
    let Some(entry) = entry else {
        return Ok(json!({ "source": "RPCS3", "label": "Not in the list", "level": "unknown", "problems": [], "url": "https://rpcs3.net/compatibility" }));
    };
    let (label, level) = match entry["status"].as_str().unwrap_or("") {
        "Playable" => ("Playable", "great"),
        "Ingame" => ("In-game", "okay"),
        "Intro" => ("Intro only", "bad"),
        "Loadable" => ("Loads only", "bad"),
        "Nothing" => ("Won't boot", "broken"),
        _ => ("Not tested yet", "unknown"),
    };
    let tested = entry["date"].as_str().map(|d| format!("Last tested {d}"));
    let thread = as_int(&entry["thread"]).filter(|t| *t > 0);
    Ok(json!({
        "source": "RPCS3", "label": label, "level": level, "problems": [], "listedAs": entry["title"],
        "summary": tested,
        "url": thread.map(|t| format!("https://forums.rpcs3.net/thread-{t}.html")).unwrap_or_else(|| format!("https://rpcs3.net/compatibility?g={}", enc(query))),
    }))
}

struct WikiPage {
    title: String,
    wikitext: String,
    categories: Vec<String>,
}
async fn wiki_page(st: &AppState, base: &str, page: &str) -> Result<Option<WikiPage>, String> {
    let data = get_json(st, &format!("{base}/api.php?action=parse&page={}&prop=wikitext|categories&redirects=1&format=json", enc(page))).await?;
    let parse = &data["parse"];
    if !parse.is_object() {
        return Ok(None);
    }
    Ok(Some(WikiPage {
        title: parse["title"].as_str().unwrap_or("").to_string(),
        wikitext: parse["wikitext"]["*"].as_str().unwrap_or("").to_string(),
        categories: parse["categories"].as_array().into_iter().flatten().filter_map(|c| c["*"].as_str().map(String::from)).collect(),
    }))
}

re!(STARS, r"(?i)^(\d)_stars?_\(Rating\)$");
re!(TEST_ENTRY, r"\{\{testing/entry\|([^}]*)\}\}");

async fn for_dolphin(st: &AppState, disc_id: &str) -> Result<Value, String> {
    let Some(page) = wiki_page(st, "https://wiki.dolphin-emu.org", &disc_id.to_uppercase()).await? else {
        return Ok(json!({ "source": "Dolphin wiki", "label": "Not on the wiki", "level": "unknown", "problems": [] }));
    };
    let stars: i64 = page.categories.iter().find_map(|c| STARS.captures(c)).and_then(|c| c[1].parse().ok()).unwrap_or(0);
    let (label, level) = dolphin_label(stars);
    // The last {{testing/entry|key=value|...}} on the page is the newest report.
    let last = TEST_ENTRY.captures_iter(&page.wikitext).last().map(|c| {
        let mut fields = std::collections::HashMap::new();
        for part in c[1].split('|') {
            let (k, v) = part.split_once('=').unwrap_or((part, part));
            fields.insert(k.trim().to_string(), v.trim().to_string());
        }
        fields
    });
    let get = |f: &std::collections::HashMap<String, String>, k: &str| f.get(k).cloned().unwrap_or_default();
    let last_test = last.map(|t| {
        let revision = get(&t, "revision");
        let system = ["OS", "CPU", "GPU"].iter().map(|k| get(&t, k)).filter(|v| !v.is_empty()).collect::<Vec<_>>().join(" · ");
        json!({
            "version": if revision.is_empty() { String::new() } else { format!("Dolphin {revision}") },
            "system": system,
            "result": take_chars(&plain(&get(&t, "result")), 400),
            "tester": get(&t, "tester"),
        })
    });
    Ok(json!({
        "source": "Dolphin wiki",
        "label": if stars > 0 { format!("{stars}/5 · {label}") } else { label.to_string() },
        "level": level,
        "url": format!("https://wiki.dolphin-emu.org/index.php?title={}", enc(&page.title.replace(' ', "_"))),
        "problems": problems(&page.wikitext),
        "lastTest": last_test,
    }))
}

re!(CEMU_RATING, r"(?i)\|\s*rating\s*=\s*([^\n|}]+)");

async fn for_cemu(st: &AppState, name: &str) -> Result<Value, String> {
    let search = get_json(st, &format!("https://wiki.cemu.info/api.php?action=query&list=search&srsearch={}&srlimit=5&format=json", enc(name))).await?;
    let mut best: Option<(String, f64)> = None;
    for hit in search["query"]["search"].as_array().into_iter().flatten() {
        let title = hit["title"].as_str().unwrap_or("");
        let score = similarity(name, title);
        if best.as_ref().is_none_or(|(_, s)| score > *s) {
            best = Some((title.to_string(), score));
        }
    }
    let Some((title, _)) = best.filter(|(_, s)| *s >= 0.6) else {
        return Ok(json!({ "source": "Cemu wiki", "label": "Not on the wiki", "level": "unknown", "problems": [] }));
    };
    let page = wiki_page(st, "https://wiki.cemu.info", &title).await?;
    let rating = page.as_ref().and_then(|p| CEMU_RATING.captures(&p.wikitext)).map(|c| plain(&c[1])).unwrap_or_default();
    Ok(json!({
        "source": "Cemu wiki",
        "label": if rating.is_empty() { "Not rated yet".to_string() } else { rating.clone() },
        "level": cemu_level(&rating),
        "url": format!("https://wiki.cemu.info/wiki/{}", enc(&title.replace(' ', "_"))),
        "problems": page.map(|p| problems(&p.wikitext)).unwrap_or_default(),
    }))
}

re!(LICHII_BUILD, r"(?i)build[- ]?(\d+)");

fn date_of(v: &Value) -> String {
    if let Some(ms) = v.as_f64() {
        return chrono::DateTime::from_timestamp_millis(ms as i64).map(|d| d.format("%Y-%m-%d").to_string()).unwrap_or_default();
    }
    let s = v.as_str().unwrap_or("");
    match chrono::DateTime::parse_from_rfc3339(s) {
        Ok(d) => d.with_timezone(&chrono::Utc).format("%Y-%m-%d").to_string(),
        Err(_) => s.get(..10).filter(|d| d.chars().nth(4) == Some('-')).unwrap_or("").to_string(),
    }
}
fn joined(parts: &[&Value], sep: &str) -> String {
    parts.iter().map(|v| js_string(v)).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(sep)
}

/// Lichii's community reports for Switch 2 games. The site identifies games by their SteamGridDB ID.
/// It runs on small hardware, so this makes just two requests and the result is saved for a week.
async fn for_lichii(st: &AppState, sgdb_id: Option<i64>, name: &str) -> Result<Value, String> {
    let found = get_json(st, &format!("{LICHII_SITE}/api/games?q={}", enc(name))).await?;
    let list = found["games"].as_array().cloned().unwrap_or_default();
    let mut hit = sgdb_id.and_then(|id| list.iter().find(|g| as_int(&g["sgdbId"]) == Some(id)));
    if hit.is_none() && !name.is_empty() {
        let mut best: Option<(&Value, f64)> = None;
        for g in &list {
            let s = similarity(name, g["title"].as_str().unwrap_or(""));
            if s >= 0.6 && best.is_none_or(|(_, b)| s > b) {
                best = Some((g, s));
            }
        }
        hit = best.map(|(g, _)| g);
    }
    let Some(hit) = hit else {
        return Ok(json!({ "source": "Lichii", "label": "Not on the list yet", "level": "unknown", "problems": [] }));
    };
    let label = hit["status"].as_str().filter(|s| !s.is_empty()).unwrap_or("Untested");
    let reports = as_int(&hit["reportCount"]).unwrap_or(0);
    let median = js_string(&hit["median"]);
    let mut result = json!({
        "source": "Lichii", "label": label, "level": cemu_level(label),
        "url": format!("{LICHII_SITE}/games/{}", enc(&js_string(&hit["slug"]))),
        "summary": if reports > 0 {
            format!("{reports} report{}{}", if reports == 1 { "" } else { "s" }, if median.is_empty() { String::new() } else { format!(" · most say {median}") })
        } else { String::new() },
        "best": if truthy(&hit["best"]["setup"]) { format!("Best result ({}) on {}", js_string(&hit["best"]["outcome"]), js_string(&hit["best"]["setup"])) } else { String::new() },
        "problems": [], "lastTest": null,
    });
    if reports > 0 {
        let data = get_json(st, &format!("{LICHII_SITE}/api/reports?gameId={}&page=1", js_string(&hit["sgdbId"]))).await?;
        if let Some(r) = data["reports"].as_array().and_then(|rs| rs.first()) {
            let build_text = js_string(&r["build"]);
            let build = LICHII_BUILD.captures(&build_text).map(|c| format!("Lichii build {}", &c[1])).unwrap_or(build_text);
            let version = [build, js_string(&r["outcome"]), date_of(&r["createdAt"])].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" · ");
            result["lastTest"] = json!({
                "version": version,
                "system": joined(&[&r["gpu"], &r["os"], &r["graphicsApi"]], " · "),
                "result": take_chars(&joined(&[&r["summary"], &r["details"]], " "), 400),
                "tester": js_string(&r["name"]),
            });
        }
    }
    Ok(result)
}

/// game_id: title ID or disc ID read from the ROM file. name: the game's official name if known.
/// sgdb_id: the game's SteamGridDB ID, which Lichii's list uses.
pub async fn lookup(st: &AppState, platform: &str, game_id: Option<&str>, name: &str, sgdb_id: Option<i64>) -> Result<Option<Value>, String> {
    Ok(match platform {
        "Switch 2" if sgdb_id.is_some() || !name.is_empty() => Some(for_lichii(st, sgdb_id, name).await?),
        "3DS" if game_id.is_some() || !name.is_empty() => Some(for_azahar(st, game_id, name).await?),
        "GameCube" | "Wii" | "GameCube / Wii" if game_id.is_some() => Some(for_dolphin(st, game_id.unwrap()).await?),
        "Wii U" if !name.is_empty() => Some(for_cemu(st, name).await?),
        "PS3" if game_id.is_some() || !name.is_empty() => Some(for_rpcs3(st, game_id, name).await?),
        "PS2" if game_id.is_some() || !name.is_empty() => Some(for_pcsx2(st, game_id, name).await?),
        "Xbox" => Some(for_xemu(st, game_id).await?),
        "Xbox 360" if !name.is_empty() => Some(for_xenia(st, name).await?),
        _ => None,
    })
}
