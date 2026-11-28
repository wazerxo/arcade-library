// The library file (library.json). Games are kept as loose JSON objects, like the Electron
// version did, so fields the interface adds are never lost and an odd value can't stop loading.
use serde_json::{json, Map, Value};

pub type Game = Map<String, Value>;

pub const ROM_ROOT: &str = r"E:\roms";

pub fn default_emulators() -> Map<String, Value> {
    let mut m = Map::new();
    for (k, v) in [
        ("3DS", r"C:\Program Files\Azahar\azahar.exe"),
        ("GameCube", r"E:\emulator\Dolphin-x64\Dolphin.exe"),
        ("Wii", r"E:\emulator\Dolphin-x64\Dolphin.exe"),
        ("Wii U", r"E:\emulator\cemu-2.6-windows-x64\Cemu_2.6\Cemu.exe"),
        ("Switch", r"E:\emulator\eden\eden.exe"),
        ("Switch 2 · Fritchii", r"E:\emulator\fritchii\fritchii.exe"),
        ("Switch 2 · Lichii", r"E:\emulator\litchi\lichii.exe"),
        ("DS", r"E:\emulator\melonds\melonDS.exe"),
        ("PS2", r"E:\emulator\PCSX2\pcsx2-qt.exe"),
        ("PS3", r"E:\emulator\rpcs3\rpcs3.exe"),
        ("Xbox", r"E:\emulator\xemu-lightgun-edition-windows-v4.0\xemu.exe"),
        ("Xbox 360", r"E:\emulator\xenia_manager\Emulators\Xenia Canary\xenia_canary.exe"),
        ("RetroArch", r"E:\emulator\retroarch\retroarch.exe"),
        ("RetroArch core", ""),
    ] {
        m.insert(k.into(), v.into());
    }
    m
}

/// JavaScript's idea of "truthy", for values read from the library file.
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// A whole number from a JSON number or numeric string.
pub fn as_int(v: &Value) -> Option<i64> {
    v.as_i64()
        .or_else(|| v.as_f64().map(|f| f as i64))
        .or_else(|| v.as_str()?.trim().parse().ok())
}

/// String(value) for strings and numbers; "" for anything else.
pub fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        _ => String::new(),
    }
}

pub trait GameExt {
    fn str(&self, key: &str) -> &str;
    fn num(&self, key: &str) -> f64;
    fn flag(&self, key: &str) -> bool;
    fn set(&mut self, key: &str, value: impl Into<Value>);
    fn title(&self) -> &str {
        self.str("title")
    }
    fn platform(&self) -> &str {
        self.str("platform")
    }
    fn path(&self) -> Option<&str> {
        Some(self.str("path")).filter(|p| !p.is_empty())
    }
}

impl GameExt for Map<String, Value> {
    fn str(&self, key: &str) -> &str {
        self.get(key).and_then(Value::as_str).unwrap_or("")
    }
    fn num(&self, key: &str) -> f64 {
        self.get(key).and_then(Value::as_f64).filter(|f| f.is_finite()).unwrap_or(0.0)
    }
    fn flag(&self, key: &str) -> bool {
        self.get(key).is_some_and(truthy)
    }
    fn set(&mut self, key: &str, value: impl Into<Value>) {
        self.insert(key.to_string(), value.into());
    }
}

/// What the interface gets after game info or a banner changes.
pub fn game_update(g: &Game) -> Value {
    json!({
        "title": g.title(),
        "cover": g.str("cover"),
        "hero": g.str("hero"),
        "heroSource": g.str("heroSource"),
        "heroPinned": g.flag("heroPinned"),
        "screenshots": g.get("screenshots").filter(|v| v.is_array()).cloned().unwrap_or(json!([])),
        "info": g.get("info").filter(|v| truthy(v)).cloned().unwrap_or(Value::Null),
    })
}

pub struct Db {
    pub games: Vec<Game>,
    pub favorites: Vec<Value>,
    pub recent: Vec<String>,
    pub collections: Vec<Value>,
    pub settings: Map<String, Value>,
    /// recentClearedAt, igdb, sgdb and anything else saved at the top level.
    pub extra: Map<String, Value>,
}

impl Default for Db {
    fn default() -> Self {
        Db::from_value(Value::Null)
    }
}

impl Db {
    pub fn from_value(v: Value) -> Db {
        let mut o = match v {
            Value::Object(o) => o,
            _ => Map::new(),
        };
        let mut array = |k: &str| match o.remove(k) {
            Some(Value::Array(a)) => a,
            _ => Vec::new(),
        };
        let games = array("games")
            .into_iter()
            .filter_map(|g| match g {
                Value::Object(m) => Some(m),
                _ => None,
            })
            .collect();
        let favorites = array("favorites");
        let recent = array("recent")
            .into_iter()
            .filter_map(|v| v.as_str().map(String::from))
            .collect();
        let collections = array("collections");
        // Saved settings over the defaults, and saved emulator paths over the default paths.
        let saved = match o.remove("settings") {
            Some(Value::Object(s)) => s,
            _ => Map::new(),
        };
        let mut settings = Map::new();
        settings.insert("romRoot".into(), ROM_ROOT.into());
        settings.insert("emulators".into(), Value::Null);
        let mut emulators = default_emulators();
        for (k, v) in saved {
            if k == "emulators" {
                if let Value::Object(e) = v {
                    emulators.extend(e);
                }
            } else {
                settings.insert(k, v);
            }
        }
        settings.insert("emulators".into(), Value::Object(emulators));
        Db { games, favorites, recent, collections, settings, extra: o }
    }

    pub fn to_value(&self) -> Value {
        let mut o = Map::new();
        o.insert("games".into(), Value::Array(self.games.iter().cloned().map(Value::Object).collect()));
        o.insert("favorites".into(), Value::Array(self.favorites.clone()));
        o.insert("recent".into(), json!(self.recent));
        o.insert("collections".into(), Value::Array(self.collections.clone()));
        o.insert("settings".into(), Value::Object(self.settings.clone()));
        for (k, v) in &self.extra {
            o.insert(k.clone(), v.clone());
        }
        Value::Object(o)
    }

    pub fn emulators(&self) -> Map<String, Value> {
        self.settings.get("emulators").and_then(Value::as_object).cloned().unwrap_or_default()
    }
    pub fn emulator(&self, key: &str) -> String {
        self.settings
            .get("emulators")
            .and_then(|e| e.get(key))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    }
    pub fn rom_root(&self) -> String {
        Some(self.settings.str("romRoot")).filter(|r| !r.is_empty()).unwrap_or(ROM_ROOT).to_string()
    }
    /// A top-level object such as "igdb" or "sgdb" (empty if missing).
    pub fn obj(&self, key: &str) -> Map<String, Value> {
        self.extra.get(key).and_then(Value::as_object).cloned().unwrap_or_default()
    }
    pub fn recent_cleared_at(&self) -> String {
        self.extra.get("recentClearedAt").and_then(Value::as_str).unwrap_or("").to_string()
    }
    pub fn game_mut(&mut self, title: &str) -> Option<&mut Game> {
        self.games.iter_mut().find(|g| g.title() == title)
    }
    pub fn game(&self, title: &str) -> Option<&Game> {
        self.games.iter().find(|g| g.title() == title)
    }
    /// Moves a title to the front of Recent.
    pub fn bump_recent(&mut self, title: &str) {
        self.recent.retain(|t| t != title);
        self.recent.insert(0, title.to_string());
        self.recent.truncate(20);
    }
}

/// The current time the way JavaScript's toISOString() writes it.
pub fn iso_now() -> String {
    iso(chrono::Utc::now())
}
pub fn iso(t: chrono::DateTime<chrono::Utc>) -> String {
    t.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
pub fn iso_from_secs(secs: f64) -> Option<String> {
    chrono::DateTime::from_timestamp_millis((secs * 1000.0) as i64).map(iso)
}
