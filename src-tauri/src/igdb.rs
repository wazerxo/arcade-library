// Game art and details from IGDB (https://api-docs.igdb.com), saved locally.
// Sign-in uses the user's own Twitch app keys (Client ID + Client Secret).
use crate::db::{as_int, game_update, iso_now, Db, GameExt};
use crate::text::{enc, quote, search_title, similarity};
use crate::{media, secrets, AppState, Hooks};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::time::{Duration, Instant};

const API: &str = "https://api.igdb.com/v4";
const GAME_FIELDS: &str = "name,summary,first_release_date,genres.name,involved_companies.company.name,involved_companies.developer,involved_companies.publisher,total_rating,cover.image_id,screenshots.image_id,platforms,url";
const MAX_SCREENSHOTS: usize = 6;

fn image(size: &str, id: &str) -> String {
    format!("https://images.igdb.com/igdb/image/upload/t_{size}/{id}.jpg")
}
/// IGDB platform slugs for the consoles Arcade scans.
fn slug(platform: &str) -> Option<&'static str> {
    Some(match platform {
        "3DS" => "3ds",
        "DS" => "nds",
        "Wii" => "wii",
        "Wii U" => "wiiu",
        "GameCube" => "ngc",
        "Switch" => "switch",
        "Switch 2" => "switch-2",
        "PS2" => "ps2",
        "PS3" => "ps3",
        "Xbox" => "xbox",
        "Xbox 360" => "xbox360",
        "Steam" | "Epic Games" => "win",
        _ => return None,
    })
}
const SLUGS: [&str; 12] = ["3ds", "nds", "wii", "wiiu", "ngc", "switch", "switch-2", "ps2", "ps3", "xbox", "xbox360", "win"];

#[derive(Default)]
pub struct Session {
    auth: tokio::sync::Mutex<Auth>,
    platforms: std::sync::Mutex<Option<HashMap<String, i64>>>,
}
#[derive(Default)]
struct Auth {
    token: Option<String>,
    expires: Option<Instant>,
    token_for: String,
    last_request: Option<Instant>,
}

/// Waits so requests stay at least `gap` apart.
pub async fn pace(last: &mut Option<Instant>, gap: Duration) {
    if let Some(at) = *last {
        let next = at + gap;
        let now = Instant::now();
        if next > now {
            tokio::time::sleep(next - now).await;
        }
    }
    *last = Some(Instant::now());
}

fn keys(db: &Db) -> (String, String) {
    let saved = db.obj("igdb");
    let secret = match saved.str("secretDpapi") {
        "" => saved.str("secretPlain").to_string(),
        sealed => secrets::decrypt(sealed).unwrap_or_default(),
    };
    (saved.str("clientId").to_string(), secret)
}

/// What Settings shows about the saved keys. The secrets themselves never go to the page.
pub fn status(db: &Db) -> Value {
    let (igdb, sgdb) = (db.obj("igdb"), db.obj("sgdb"));
    json!({
        "clientId": igdb.str("clientId"),
        "hasSecret": igdb.flag("secretDpapi") || igdb.flag("secretPlain"),
        "hasSgdbKey": sgdb.flag("keyDpapi") || sgdb.flag("keyPlain"),
    })
}

async fn authenticate(st: &AppState, auth: &mut Auth) -> Result<(String, String), String> {
    let (client_id, secret) = keys(&st.db());
    if client_id.is_empty() || secret.is_empty() {
        return Err("Add your IGDB Client ID and Client Secret in Settings first.".into());
    }
    if let (Some(token), Some(expires)) = (&auth.token, auth.expires) {
        if auth.token_for == client_id && Instant::now() < expires {
            return Ok((client_id, token.clone()));
        }
    }
    let url = format!("https://id.twitch.tv/oauth2/token?client_id={}&client_secret={}&grant_type=client_credentials", enc(&client_id), enc(&secret));
    // Signing in happens once per session (the token is kept), so it isn't slowed by how many games are fetched.
    // If Twitch asks to slow down anyway (429), wait and try again rather than calling the keys wrong.
    let mut tries = 0;
    let res = loop {
        let res = st.http.post(&url).send().await.map_err(|e| format!("Could not sign in to Twitch ({e})."))?;
        if res.status().as_u16() == 429 && tries < 3 {
            tries += 1;
            tokio::time::sleep(Duration::from_secs(5 * tries)).await;
            continue;
        }
        break res;
    };
    let code = res.status().as_u16();
    if !res.status().is_success() {
        // Twitch says why, e.g. "invalid client secret" or "invalid client"
        let reason = res.json::<Value>().await.ok().and_then(|v| v["message"].as_str().map(str::to_string)).unwrap_or_default();
        let says = if reason.is_empty() { String::new() } else { format!(" Twitch says: “{reason}”.") };
        return Err(match code {
            400 | 403 => format!(
                "Twitch rejected the Client ID or Client Secret.{says} Check them in Settings: pressing New Secret on dev.twitch.tv makes the old secret stop working."
            ),
            429 => "Twitch is limiting sign-ins right now. Wait a few minutes and press Get game info again.".into(),
            _ => format!("Could not sign in to Twitch (error {code}).{says}"),
        });
    }
    let data: Value = res.json().await.map_err(|e| format!("Could not sign in to Twitch ({e})."))?;
    let token = data["access_token"].as_str().unwrap_or("").to_string();
    let lifetime = data["expires_in"].as_f64().unwrap_or(0.0) - 300.0;
    auth.token = Some(token.clone());
    auth.token_for = client_id.clone();
    auth.expires = Some(Instant::now() + Duration::from_secs_f64(lifetime.max(0.0)));
    Ok((client_id, token))
}

/// One request at a time, at most 4 per second, retrying when IGDB says to slow down.
async fn query(st: &AppState, endpoint: &str, body: &str) -> Result<Value, String> {
    let mut attempt = 0;
    let mut refreshed = false; // apart from the rate-limit retries, so a 429 can't use up the token refresh
    loop {
        let mut auth = st.igdb.auth.lock().await;
        let (client_id, token) = authenticate(st, &mut auth).await?;
        pace(&mut auth.last_request, Duration::from_millis(260)).await;
        let res = st
            .http
            .post(format!("{API}/{endpoint}"))
            .header("Client-ID", client_id)
            .header("Authorization", format!("Bearer {token}"))
            .header("Accept", "application/json")
            .body(body.to_string())
            .send()
            .await
            .map_err(|e| format!("Could not reach IGDB ({e})."))?;
        let code = res.status().as_u16();
        if code == 429 && attempt < 4 {
            drop(auth);
            tokio::time::sleep(Duration::from_millis(1000 * (attempt + 1))).await;
            attempt += 1;
            continue;
        }
        if code == 401 && !refreshed {
            auth.token = None;
            refreshed = true;
            continue;
        }
        if !res.status().is_success() {
            return Err(format!("IGDB request failed (error {code})."));
        }
        return res.json().await.map_err(|e| format!("IGDB sent an unreadable answer ({e})."));
    }
}

async fn platform_id(st: &AppState, platform: &str) -> Result<Option<i64>, String> {
    let cached = st.igdb.platforms.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let ids = match cached {
        Some(ids) => ids,
        None => {
            let list = SLUGS.map(quote).join(",");
            let rows = query(st, "platforms", &format!("fields id,slug; where slug = ({list}); limit 50;")).await?;
            let ids: HashMap<String, i64> = rows
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|r| Some((r["slug"].as_str()?.to_string(), as_int(&r["id"])?)))
                .collect();
            *st.igdb.platforms.lock().unwrap_or_else(|e| e.into_inner()) = Some(ids.clone());
            ids
        }
    };
    Ok(slug(platform).and_then(|s| ids.get(s).copied()))
}

async fn search(st: &AppState, text: &str, platform: Option<&str>, limit: u32) -> Result<Vec<Value>, String> {
    let pid = match platform {
        Some(p) => platform_id(st, p).await?,
        None => None,
    };
    let base = format!("search {}; fields {GAME_FIELDS}; limit {limit};", quote(text));
    let mut rows = match pid {
        Some(pid) => query(st, "games", &format!("{base} where platforms = ({pid});")).await?,
        None => json!([]),
    };
    // Some games are listed under another console (for example a Switch 2 edition), so widen the search.
    if rows.as_array().is_none_or(Vec::is_empty) {
        rows = query(st, "games", &base).await?;
    }
    Ok(rows
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|mut row| {
            let on = pid.is_some_and(|pid| row["platforms"].as_array().is_some_and(|ps| ps.iter().any(|p| as_int(p) == Some(pid))));
            row["onPlatform"] = on.into();
            row
        })
        .collect())
}

/// The closest name, if it is fairly close, so a wrong game isn't attached silently.
fn best_match<'a>(title: &str, rows: &'a [Value]) -> Option<&'a Value> {
    let wanted = search_title(title);
    let mut best: Option<(&Value, f64)> = None;
    for row in rows {
        let score = similarity(&wanted, row["name"].as_str().unwrap_or("")) + if row["onPlatform"] == true { 0.15 } else { 0.0 };
        if best.is_none_or(|(_, s)| score > s) {
            best = Some((row, score));
        }
    }
    best.filter(|(_, s)| *s >= 0.6).map(|(r, _)| r)
}

fn released(row: &Value) -> Option<chrono::DateTime<chrono::Utc>> {
    let secs = row["first_release_date"].as_f64().filter(|s| *s != 0.0)?;
    chrono::DateTime::from_timestamp(secs as i64, 0)
}

/// Saves the IGDB entry's images and details onto the game. Returns the update for the page.
/// `keep_matched`: a batch fetch for games without info leaves a game matched by hand while it ran.
async fn apply(st: &AppState, title: &str, row: &Value, keep_matched: bool) -> Result<Option<Value>, String> {
    let id = as_int(&row["id"]).ok_or("IGDB sent a game without an ID.")?;
    let dir = st.media_dir.join(id.to_string());
    let cover = match row["cover"]["image_id"].as_str() {
        Some(image_id) => Some(media::download(st, &image("cover_big_2x", image_id), &dir.join("cover.jpg"), "Image").await?),
        None => None,
    };
    // Banners come from SteamGridDB. IGDB's artwork is a mix of logos and screenshots, so drop any banner it supplied before.
    let _ = std::fs::remove_file(dir.join("hero.jpg"));
    let mut shots = Vec::new();
    for (i, shot) in row["screenshots"].as_array().into_iter().flatten().take(MAX_SCREENSHOTS).enumerate() {
        if let Some(image_id) = shot["image_id"].as_str() {
            shots.push(Value::from(media::download(st, &image("screenshot_big", image_id), &dir.join(format!("screenshot-{}.jpg", i + 1)), "Image").await?));
        }
    }
    let companies = row["involved_companies"].as_array().cloned().unwrap_or_default();
    let company = |role: &str| {
        companies
            .iter()
            .filter(|c| crate::db::truthy(&c[role]))
            .filter_map(|c| c["company"]["name"].as_str().filter(|n| !n.is_empty()))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let info = json!({
        "source": "IGDB", "igdbId": id, "name": row["name"].as_str().unwrap_or(""), "url": row["url"].as_str().unwrap_or(""),
        "summary": row["summary"].as_str().unwrap_or(""),
        "released": released(row).map(|d| d.format("%Y-%m-%d").to_string()).unwrap_or_default(),
        "genres": row["genres"].as_array().into_iter().flatten().filter_map(|g| g["name"].as_str()).collect::<Vec<_>>(),
        "developer": company("developer"), "publisher": company("publisher"),
        "rating": row["total_rating"].as_f64().filter(|r| *r != 0.0).map(|r| Value::from(r.round() as i64)).unwrap_or(Value::Null),
        "fetchedAt": iso_now(),
    });
    let mut db = st.db();
    let Some(game) = db.game_mut(title) else { return Ok(None) };
    if keep_matched && game.get("info").is_some_and(|i| crate::db::truthy(&i["igdbId"])) {
        return Ok(Some(game_update(game)));
    }
    // Steam's own cover (stores.rs) stays: it's the one Steam shows
    let steam_cover = game.str("coverSource") == crate::stores::STEAM && !game.str("cover").is_empty();
    if let Some(cover) = cover.filter(|_| !steam_cover) {
        game.set("cover", cover);
    } else {
        // This entry has no cover. One left by another IGDB entry (media/<its id>/, a wrong match) goes; a cover
        // the game had of its own stays.
        let old = media::path_for(&st.media_dir, game.str("cover"));
        let other_entry = old.as_deref().and_then(std::path::Path::parent).is_some_and(|d| {
            d.parent() == Some(st.media_dir.as_path()) && d.file_name().is_some_and(|n| n.to_string_lossy().bytes().all(|b| b.is_ascii_digit()))
        });
        if !game.flag("cover") || other_entry {
            game.set("cover", "");
        }
    }
    // Another game than before (a wrong match fixed): its SteamGridDB entry, found by the old name, is wrong too,
    // and so is the banner from it unless it was picked by hand
    let before = game.get("info").and_then(|i| as_int(&i["igdbId"]));
    if before != Some(id) {
        game.remove("sgdbId");
        game.remove("heroMiss");
        if before.is_some() && game.str("heroSource") == "SteamGridDB" && !game.flag("heroPinned") {
            game.set("heroSource", "");
        }
    }
    if game.str("heroSource") != "SteamGridDB" && game.str("heroSource") != crate::stores::STEAM {
        game.set("hero", "");
        game.set("heroSource", "");
    }
    game.set("screenshots", Value::Array(shots));
    game.set("info", info);
    game.remove("infoMiss");
    Ok(Some(game_update(game)))
}

/// Signs in once, to check the keys.
pub async fn test(st: &AppState) -> Result<(), String> {
    {
        let mut auth = st.igdb.auth.lock().await;
        auth.token = None;
        authenticate(st, &mut auth).await?;
    }
    platform_id(st, "Switch").await?;
    Ok(())
}

/// Finds and saves info for each game. only_missing skips games that already have info, and games IGDB had no
/// match for last time (remembered as infoMiss), so a few new games don't wait behind thousands of old misses.
pub async fn fetch_all(st: &AppState, only_missing: bool, only: Option<&std::collections::HashSet<String>>, hooks: &Hooks<'_>) -> Result<Map<String, Value>, String> {
    let mut skipped = 0;
    let todo: Vec<(String, String, Option<i64>)> = st
        .db()
        .games
        .iter()
        .filter(|g| only.is_none_or(|t| t.contains(g.title())))
        .filter(|g| !only_missing || !g.get("info").is_some_and(|i| crate::db::truthy(&i["igdbId"])))
        .filter(|g| {
            let skip = only_missing && only.is_none() && g.flag("infoMiss");
            skipped += skip as usize;
            !skip
        })
        .map(|g| (g.title().to_string(), g.platform().to_string(), g.get("recompIgdb").and_then(as_int)))
        .collect();
    let (mut matched, mut not_found, mut failed) = (0, Vec::<String>::new(), Vec::<String>::new());
    for (i, (title, platform, known)) in todo.iter().enumerate() {
        hooks.wait_while_paused().await;
        hooks.progress(json!({ "done": i, "total": todo.len(), "title": title, "phase": "info", "updated": matched }));
        // Matched by hand since the list was made (or gone from the library): left as it is
        let matched_now = |st: &AppState| st.db().game(title).is_none_or(|g| only_missing && g.get("info").is_some_and(|i| crate::db::truthy(&i["igdbId"])));
        if matched_now(st) {
            continue;
        }
        let outcome: Result<Option<Option<Value>>, String> = async {
            // A recomp: Recomp Launcher's catalog names the game's IGDB entry; its title may end in " (Recomp)"
            if let Some(id) = known {
                let rows = query(st, "games", &format!("fields {GAME_FIELDS}; where id = {id};")).await?;
                if let Some(row) = rows.as_array().and_then(|r| r.first()) {
                    return apply(st, title, row, only_missing).await.map(Some);
                }
            }
            // A title given its console to tell it apart ("Twilight Princess (Wii)", "Mario Kart World (Recomp)") is searched without it
            let name = crate::text::game_name(title, platform);
            let rows = search(st, &search_title(name), Some(platform), 10).await?;
            match best_match(name, &rows) {
                Some(row) => apply(st, title, row, only_missing).await.map(Some),
                None => Ok(None),
            }
        }
        .await;
        match outcome {
            Ok(Some(update)) => {
                matched += 1;
                if let Some(update) = update {
                    hooks.saved(update);
                }
            }
            Ok(None) => {
                hooks.problem(title, "match", "");
                not_found.push(title.clone());
                let update = st.db().game_mut(title).map(|game| {
                    game.set("infoMiss", true);
                    game_update(game)
                });
                if let Some(update) = update {
                    hooks.saved(update);
                }
            }
            // A sign-in problem stops the whole fetch (every other game would fail the same way)
            Err(e) if ["client id", "client secret", "sign in", "twitch"].iter().any(|w| e.to_lowercase().contains(w)) => return Err(e),
            Err(e) => {
                hooks.problem(title, "download", &e);
                failed.push(format!("{title}: {e}"));
            }
        }
    }
    hooks.progress(json!({ "done": todo.len(), "total": todo.len(), "title": "", "phase": "info", "updated": matched }));
    let mut result = Map::new();
    result.insert("matched".into(), matched.into());
    result.insert("notFound".into(), json!(not_found));
    result.insert("skipped".into(), skipped.into());
    result.insert("failed".into(), json!(failed));
    Ok(result)
}

/// Candidates for fixing a match by hand, with small remote thumbnails.
pub async fn candidates(st: &AppState, text: &str, platform: Option<&str>) -> Result<Vec<Value>, String> {
    let rows = search(st, text, platform, 12).await?;
    Ok(rows
        .iter()
        .map(|r| {
            json!({
                "id": r["id"], "name": r["name"], "onPlatform": r["onPlatform"],
                "year": released(r).map(|d| Value::from(d.format("%Y").to_string().parse::<i64>().unwrap_or(0))).unwrap_or(Value::Null),
                "thumb": r["cover"]["image_id"].as_str().map(|id| image("cover_small_2x", id)).unwrap_or_default(),
            })
        })
        .collect())
}

pub async fn apply_id(st: &AppState, title: &str, igdb_id: i64) -> Result<Value, String> {
    let rows = query(st, "games", &format!("fields {GAME_FIELDS}; where id = {igdb_id};")).await?;
    let row = rows.get(0).cloned().ok_or("That IGDB game could not be found.")?;
    apply(st, title, &row, false).await?.ok_or_else(|| "Game not found in library.".into())
}
