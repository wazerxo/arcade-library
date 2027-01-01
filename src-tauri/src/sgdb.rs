// Wide "hero" banners from SteamGridDB (https://www.steamgriddb.com/api/v2), saved locally.
// Uses the user's own API key, sent as a Bearer token.
use crate::db::{as_int, game_update, Game, GameExt};
use crate::igdb::pace;
use crate::text::{enc, search_title, similarity};
use crate::{media, secrets, AppState, Hooks};
use serde_json::{json, Map, Value};
use std::time::Duration;

const API: &str = "https://www.steamgriddb.com/api/v2";
// Banner sizes made for a launcher header (about 3:1); 1920x620 first, as it is the lightest.
const HERO_SIZES: [&str; 3] = ["1920x620", "3840x1240", "1600x650"];

fn key(st: &AppState) -> String {
    let saved = st.db().obj("sgdb");
    match saved.str("keyDpapi") {
        "" => saved.str("keyPlain").to_string(),
        sealed => secrets::decrypt(sealed).unwrap_or_default(),
    }
}

async fn request(st: &AppState, route: &str) -> Result<Value, String> {
    let key = key(st);
    if key.is_empty() {
        return Err("Add your SteamGridDB API key in Settings first.".into());
    }
    let mut attempt = 0;
    loop {
        pace(&mut *st.sgdb_last.lock().await, Duration::from_millis(150)).await;
        let res = st
            .http
            .get(format!("{API}{route}"))
            .header("Authorization", format!("Bearer {key}"))
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(|e| {
                if e.is_connect() || e.is_timeout() {
                    // The site is up but this connection can't reach it: some internet providers block the
                    // Cloudflare addresses it uses, at times only for a few hours.
                    "SteamGridDB isn't answering from this internet connection. Your provider may be blocking it for now. Try again later or on another network.".to_string()
                } else {
                    format!("Could not reach SteamGridDB ({e}).")
                }
            })?;
        match res.status().as_u16() {
            401 => return Err("SteamGridDB rejected the API key. Check it in Settings.".into()),
            404 => return Ok(json!({ "success": false, "data": [] })),
            429 if attempt < 4 => {
                tokio::time::sleep(Duration::from_millis(1000 * (attempt + 1))).await;
                attempt += 1;
            }
            code if !res.status().is_success() => return Err(format!("SteamGridDB request failed (error {code}).")),
            _ => return res.json().await.map_err(|e| format!("SteamGridDB sent an unreadable answer ({e}).")),
        }
    }
}

fn data(v: &Value) -> Vec<Value> {
    v["data"].as_array().cloned().unwrap_or_default()
}

pub async fn test(st: &AppState) -> Result<(), String> {
    request(st, "/search/autocomplete/zelda").await.map(|_| ())
}

/// Finds the SteamGridDB entry for a game, by its IGDB name when known, and remembers it on the game.
async fn find_game(st: &AppState, title: &str) -> Result<Option<i64>, String> {
    let Some(game) = st.db().game(title).cloned() else { return Ok(None) };
    if let Some(id) = game.get("sgdbId").filter(|v| crate::db::truthy(v)).and_then(as_int) {
        return Ok(Some(id));
    }
    let info = game.get("info").cloned().unwrap_or(Value::Null);
    let name = info["name"].as_str().filter(|n| !n.is_empty()).map(String::from).unwrap_or_else(|| search_title(crate::text::game_name(game.title(), game.platform())));
    let year: Option<i32> = info["released"].as_str().and_then(|r| r.get(..4)?.parse().ok());
    let found = data(&request(st, &format!("/search/autocomplete/{}", enc(&name))).await?);
    let mut best: Option<(i64, f64)> = None;
    for entry in &found {
        let entry_year = entry["release_date"].as_i64().filter(|d| *d != 0).and_then(|d| chrono::DateTime::from_timestamp(d, 0)).map(|d| chrono::Datelike::year(&d));
        let score = similarity(&name, entry["name"].as_str().unwrap_or("")) + if year.is_some() && entry_year == year { 0.1 } else { 0.0 };
        if best.is_none_or(|(_, s)| score > s) {
            best = as_int(&entry["id"]).map(|id| (id, score));
        }
    }
    let id = best.filter(|(_, s)| *s >= 0.6).map(|(id, _)| id);
    if let Some(g) = st.db().game_mut(title) {
        g.set("sgdbId", id.map(Value::from).unwrap_or(Value::Null));
    }
    Ok(id)
}

async fn heroes(st: &AppState, sgdb_id: i64) -> Result<Vec<Value>, String> {
    let route = format!("/heroes/game/{sgdb_id}?dimensions={}&types=static&nsfw=false&humor=false", HERO_SIZES.join(","));
    let mut list = data(&request(st, &route).await?);
    let rank = |h: &Value| HERO_SIZES.iter().position(|s| *s == format!("{}x{}", h["width"], h["height"])).unwrap_or(HERO_SIZES.len());
    list.sort_by(|a, b| {
        let (sa, sb) = (a["score"].as_f64().unwrap_or(0.0), b["score"].as_f64().unwrap_or(0.0));
        sb.partial_cmp(&sa).unwrap_or(std::cmp::Ordering::Equal).then(rank(a).cmp(&rank(b)))
    });
    Ok(list)
}

/// Saves a banner on the game. `by_hand` is the player's own pick; a batch fetch (false) leaves a game whose
/// banner the player pinned while it ran alone. Returns whether the banner was put on the game.
async fn save_hero(st: &AppState, title: &str, sgdb_id: i64, hero: &Value, by_hand: bool) -> Result<bool, String> {
    let url = hero["url"].as_str().ok_or("SteamGridDB sent a banner without an address.")?;
    let ext = url::Url::parse(url)
        .ok()
        .and_then(|u| u.path_segments()?.next_back().map(String::from))
        .map(|name| crate::playtime::ext_of(std::path::Path::new(&name)))
        .filter(|e| !e.is_empty())
        .unwrap_or_else(|| ".png".into());
    let dir = st.media_dir.join("banners");
    let file = dir.join(format!("{sgdb_id}-{}{ext}", crate::db::js_string(&hero["id"])));
    let address = media::download(st, url, &file, "Banner").await?;
    let mut db = st.db();
    // Banner files are shared: the same game on two consoles, or a game and its recomp, use the same one
    let in_use = |db: &crate::db::Db, url: &str, except: &str| db.games.iter().any(|g| g.title() != except && g.str("hero") == url);
    let Some(game) = db.game(title) else { return Ok(false) };
    if !by_hand && game.flag("heroPinned") {
        if !in_use(&db, &address, "") {
            let _ = std::fs::remove_file(&file);
        }
        return Ok(false);
    }
    // Remove the game's previous banner file, if it was ours and no other game shows it.
    let old_url = game.str("hero").to_string();
    if game.str("heroSource") == "SteamGridDB" && !in_use(&db, &old_url, title) {
        if let Some(old) = media::path_for(&st.media_dir, &old_url) {
            if old.parent() == Some(dir.as_path()) && old != file {
                let _ = std::fs::remove_file(old);
            }
        }
    }
    let Some(game) = db.game_mut(title) else { return Ok(false) };
    game.set("hero", address);
    game.set("heroSource", "SteamGridDB");
    game.set("heroId", hero["id"].clone());
    game.remove("heroMiss");
    Ok(true)
}

/// Gives each game the best-rated banner. Games with no banner fall back to a blurred cover.
/// Banners the user picked by hand are kept.
pub async fn fetch_all(st: &AppState, only_missing: bool, only: Option<&std::collections::HashSet<String>>, hooks: &Hooks<'_>) -> Result<Map<String, Value>, String> {
    let todo: Vec<String> = st
        .db()
        .games
        .iter()
        .filter(|g| !g.flag("heroPinned") && (!only_missing || (g.str("heroSource") != "SteamGridDB" && g.str("heroSource") != crate::stores::STEAM)))
        .filter(|g| only.is_none_or(|t| t.contains(g.title())))
        // Games with no banner last time are skipped, like games IGDB had no match for
        .filter(|g| !(only_missing && only.is_none() && g.flag("heroMiss")))
        .map(|g| g.title().to_string())
        .collect();
    let (mut banners, mut no_banner, mut failed) = (0, Vec::<String>::new(), Vec::<String>::new());
    for (i, title) in todo.iter().enumerate() {
        hooks.wait_while_paused().await;
        hooks.progress(json!({ "done": i, "total": todo.len(), "title": title, "phase": "banners", "updated": banners }));
        // Picked by hand since the list was made (or gone from the library): left as it is
        if st.db().game(title).is_none_or(|g| g.flag("heroPinned")) {
            continue;
        }
        let outcome: Result<bool, String> = async {
            let Some(id) = find_game(st, title).await? else { return Ok(false) };
            match heroes(st, id).await?.first() {
                Some(best) => save_hero(st, title, id, best, false).await,
                None => Ok(false),
            }
        }
        .await;
        if st.db().game(title).is_none_or(|g| g.flag("heroPinned")) {
            continue;
        }
        match outcome {
            Ok(found) => {
                if found {
                    banners += 1;
                } else {
                    hooks.problem(title, "banner", "");
                    no_banner.push(title.clone());
                }
                let update = st.db().game_mut(title).map(|game| {
                    if !found {
                        game.set("heroMiss", true);
                    }
                    // Steam's own banner (stores.rs) stays too
                    if !found && game.str("heroSource") != "SteamGridDB" && game.str("heroSource") != crate::stores::STEAM {
                        game.set("hero", "");
                        game.set("heroSource", "");
                    }
                    game_update(game)
                });
                if let Some(update) = update {
                    hooks.saved(update);
                }
            }
            Err(e) if e.to_lowercase().contains("api key") => return Err(e),
            Err(e) => {
                hooks.problem(title, "download", &e);
                failed.push(format!("{title}: {e}"));
            }
        }
    }
    hooks.progress(json!({ "done": todo.len(), "total": todo.len(), "title": "", "phase": "banners", "updated": banners }));
    let mut result = Map::new();
    result.insert("banners".into(), banners.into());
    result.insert("noBanner".into(), json!(no_banner));
    result.insert("failed".into(), json!(failed));
    Ok(result)
}

/// Banner choices for the picker, with small thumbnails.
pub async fn choices(st: &AppState, title: &str) -> Result<Vec<Value>, String> {
    let Some(id) = find_game(st, title).await? else { return Ok(Vec::new()) };
    let current = st.db().game(title).and_then(|g| g.get("heroId").and_then(as_int));
    Ok(heroes(st, id)
        .await?
        .iter()
        .map(|h| json!({ "id": h["id"], "thumb": h["thumb"], "url": h["url"], "width": h["width"], "height": h["height"], "current": as_int(&h["id"]).is_some() && as_int(&h["id"]) == current }))
        .collect())
}

pub async fn pick(st: &AppState, title: &str, hero_id: &Value) -> Result<Value, String> {
    let set = |f: &dyn Fn(&mut Game)| -> Result<Value, String> {
        let mut db = st.db();
        let game = db.game_mut(title).ok_or("Game not found in library.")?;
        f(game);
        Ok(game_update(game))
    };
    if hero_id.as_str() == Some("none") {
        st.db().game(title).ok_or("Game not found in library.")?;
        return set(&|g| {
            g.set("hero", "");
            g.set("heroSource", "");
            g.set("heroPinned", true);
            g.remove("heroMiss"); // the player chose no banner: nothing is missing
        });
    }
    let wanted = as_int(hero_id);
    let list = choices(st, title).await?;
    let hero = list.iter().find(|h| wanted.is_some() && as_int(&h["id"]) == wanted).ok_or("That banner is no longer available.")?;
    let sgdb_id = st.db().game(title).and_then(|g| g.get("sgdbId").and_then(as_int)).ok_or("Game not found in library.")?;
    save_hero(st, title, sgdb_id, hero, true).await?;
    set(&|g| g.set("heroPinned", true))
}
