// The library file (library.json). Games are kept as loose JSON objects, like the Electron
// version did, so fields the interface adds are never lost and an odd value can't stop loading.
use serde_json::{json, Map, Value};

pub type Game = Map<String, Value>;

/// The one path per console kept before 3.1. launchers.rs turns them into the player's list of emulators; only
/// Recomp Launcher's path is still set here.
pub fn default_emulators() -> Map<String, Value> {
    [
        "3DS", "GameCube", "Wii", "Wii U", "Switch", "Switch 2 · Fritchii", "Switch 2 · Lichii", "DS", "PS2", "PS3",
        "Xbox", "Xbox 360", "RetroArch", "RetroArch core", "Recomp Launcher",
    ]
    .into_iter()
    .map(|k| (k.to_string(), Value::from("")))
    .collect()
}

/// The preview games in ui/app.js.
const SAMPLE_GAMES: [&str; 19] = [
    "The Legend of Zelda: Breath of the Wild",
    "Metroid Prime",
    "Mario Kart: Double Dash!!",
    "Super Mario Galaxy",
    "The Legend of Zelda: Twilight Princess",
    "Pokémon X",
    "Animal Crossing: New Leaf",
    "Super Smash Bros. for Nintendo 3DS",
    "Mario Kart 8 Deluxe",
    "Super Mario Odyssey",
    "Hades",
    "Super Mario Party Jamboree",
    "Donkey Kong Bananza",
    "Sonic the Hedgehog 2",
    "Castlevania: Symphony of the Night",
    "Chrono Trigger",
    "Street Fighter II Turbo",
    "Pikmin 2",
    "Wii Sports",
];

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
        "infoMiss": g.flag("infoMiss"),
        "heroMiss": g.flag("heroMiss"),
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
        // Saved settings over the empty defaults.
        let saved = match o.remove("settings") {
            Some(Value::Object(s)) => s,
            _ => Map::new(),
        };
        let mut settings = Map::new();
        settings.insert("romRoot".into(), "".into());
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
        let mut db = Db { games, favorites, recent, collections, settings, extra: o };
        db.clean_up_after_1_0_0(|p| std::path::Path::new(p).exists());
        crate::launchers::from_old_settings(&mut db.settings);
        db
    }

    /// Once per library: removes what Arcade 1.0.0 could save on a new PC. It gave everyone the folder and
    /// emulator paths of the PC it was made on, and showed made-up sample games in an empty library.
    /// Paths are only emptied when the game folder isn't on this PC either (the library came from another PC):
    /// on the player's own PC an emulator that was moved or uninstalled keeps its path, and Settings says
    /// it isn't found, instead of the path quietly disappearing.
    fn clean_up_after_1_0_0(&mut self, exists: impl Fn(&str) -> bool) {
        if self.extra.get("pathsChecked").is_some_and(truthy) {
            return;
        }
        let root = self.rom_root();
        if !root.is_empty() && exists(&root) {
            self.games.retain(|g| g.path().is_some() || !SAMPLE_GAMES.contains(&g.title()));
            self.extra.insert("pathsChecked".into(), true.into());
            return;
        }
        let clear = |v: &mut Value| {
            if v.as_str().is_some_and(|p| !p.is_empty() && !exists(p)) {
                *v = "".into();
            }
        };
        if let Some(root) = self.settings.get_mut("romRoot") {
            clear(root);
        }
        if let Some(Value::Object(emulators)) = self.settings.get_mut("emulators") {
            emulators.values_mut().for_each(clear);
        }
        // A sample game has no file. Real games, scanned or added by hand, always have one.
        self.games.retain(|g| g.path().is_some() || !SAMPLE_GAMES.contains(&g.title()));
        self.extra.insert("pathsChecked".into(), true.into());
    }

    /// Writes the library as JSON straight from the games, without copying them first (a copy of 50,000 games
    /// takes a moment and doubles the memory used).
    pub fn write_json(&self, out: impl std::io::Write) -> serde_json::Result<()> {
        use serde::ser::{SerializeMap, Serializer};
        let mut s = serde_json::Serializer::new(out);
        let mut m = s.serialize_map(None)?;
        m.serialize_entry("games", &self.games)?;
        m.serialize_entry("favorites", &self.favorites)?;
        m.serialize_entry("recent", &self.recent)?;
        m.serialize_entry("collections", &self.collections)?;
        m.serialize_entry("settings", &self.settings)?;
        for (k, v) in &self.extra {
            m.serialize_entry(k, v)?;
        }
        m.end()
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
        self.settings.str("romRoot").trim().to_string()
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_library_has_no_paths() {
        let db = Db::default();
        assert_eq!(db.rom_root(), "");
        assert!(db.emulators().values().all(|v| v.as_str() == Some("")));
    }

    #[test]
    fn saved_sample_games_are_removed() {
        let games = json!({ "games": [
            { "title": "Hades", "platform": "Switch" },
            { "title": "Hades", "platform": "Switch", "path": "Q:/games/hades.nsp" },
            { "title": "Added by hand" },
        ] });
        let titles: Vec<_> = Db::from_value(games).games.iter().map(|g| (g.title().to_string(), g.path().is_some())).collect();
        assert_eq!(titles, [("Hades".to_string(), true), ("Added by hand".to_string(), false)]);
    }

    #[test]
    fn missing_paths_are_cleared_once() {
        let here = std::env::current_exe().unwrap().display().to_string();
        let gone = r"Q:\nowhere\emulator.exe";
        let saved = json!({ "settings": { "romRoot": gone, "emulators": { "3DS": here, "Wii": gone } } });
        let db = Db::from_value(saved);
        assert_eq!(db.rom_root(), "");
        assert_eq!(db.emulator("3DS"), here);
        assert_eq!(db.emulator("Wii"), "");
        // A path chosen later is kept, even while its drive is unplugged.
        let mut value = db.to_value();
        value["settings"]["romRoot"] = gone.into();
        assert_eq!(Db::from_value(value).rom_root(), gone);
    }

    #[test]
    fn own_pc_keeps_missing_emulators() {
        // The game folder is on this PC, so the library is the player's own: a moved emulator keeps its path.
        let folder = std::env::temp_dir().display().to_string();
        let gone = r"Q:\nowhere\azahar.exe";
        let saved = json!({ "settings": { "romRoot": folder, "emulators": { "3DS": gone } } });
        let db = Db::from_value(saved);
        assert_eq!(db.rom_root(), folder);
        assert_eq!(db.emulator("3DS"), gone);
        assert!(db.extra.get("pathsChecked").is_some_and(truthy));
    }
}
