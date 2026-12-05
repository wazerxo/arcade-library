// On the first start, copies the library, art and keys from the Electron version, which it leaves untouched.
use crate::{media, secrets};
use serde_json::{Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<u64> {
    fs::create_dir_all(to)?;
    let mut copied = 0;
    for entry in fs::read_dir(from)?.flatten() {
        let target = to.join(entry.file_name());
        if entry.path().is_dir() {
            copied += copy_dir(&entry.path(), &target)?;
        } else if !target.exists() {
            fs::copy(entry.path(), &target)?;
            copied += 1;
        }
    }
    Ok(copied)
}

/// Points a saved file:// image at the copied media folder.
fn rewrite(value: &mut Value, old_media: &Path, new_media: &Path) {
    let Some(s) = value.as_str() else { return };
    if !s.starts_with("file:") {
        return;
    }
    let Some(file) = url::Url::parse(s).ok().and_then(|u| u.to_file_path().ok()) else { return };
    // Windows paths ignore letter case, so compare the folders that way.
    let mut parts = file.components();
    for want in old_media.components() {
        match parts.next() {
            Some(have) if have.as_os_str().to_string_lossy().to_lowercase() == want.as_os_str().to_string_lossy().to_lowercase() => {}
            _ => return,
        }
    }
    let rel: PathBuf = parts.collect();
    *value = media::url_for(new_media, &new_media.join(rel)).into();
}

/// Moves an Electron-encrypted key to Windows data protection under a new name.
fn move_secret(section: &mut Map<String, Value>, old: &str, new: &str, local_state: &Path) -> bool {
    let Some(sealed) = section.remove(old) else { return true };
    match sealed.as_str().and_then(|s| secrets::electron_decrypt(local_state, s)).and_then(|plain| secrets::encrypt(&plain)) {
        Some(resealed) => {
            section.insert(new.into(), resealed.into());
            true
        }
        None => false,
    }
}

/// Returns a line for the log describing what happened, or None when there was nothing to do.
pub fn from_electron(roaming: &Path, db_file: &Path, media_dir: &Path) -> Option<String> {
    if db_file.exists() {
        return None;
    }
    let source: PathBuf = ["Arcade Library", "arcade-library"]
        .iter()
        .map(|n| roaming.join(n))
        .filter(|d| d.join("library.json").exists())
        .max_by_key(|d| fs::metadata(d.join("library.json")).and_then(|m| m.modified()).ok())?;
    let text = fs::read_to_string(source.join("library.json")).ok()?;
    let mut db: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    let old_media = source.join("media");
    let copied = if old_media.exists() { copy_dir(&old_media, media_dir).unwrap_or(0) } else { 0 };

    if let Some(games) = db.get_mut("games").and_then(Value::as_array_mut) {
        for game in games {
            for key in ["cover", "hero"] {
                if let Some(v) = game.get_mut(key) {
                    rewrite(v, &old_media, media_dir);
                }
            }
            if let Some(shots) = game.get_mut("screenshots").and_then(Value::as_array_mut) {
                shots.iter_mut().for_each(|v| rewrite(v, &old_media, media_dir));
            }
        }
    }
    let local_state = source.join("Local State");
    let mut keys_ok = true;
    if let Some(igdb) = db.get_mut("igdb").and_then(Value::as_object_mut) {
        keys_ok &= move_secret(igdb, "secretEncrypted", "secretDpapi", &local_state);
    }
    if let Some(sgdb) = db.get_mut("sgdb").and_then(Value::as_object_mut) {
        keys_ok &= move_secret(sgdb, "keyEncrypted", "keyDpapi", &local_state);
    }
    if let Some(o) = db.as_object_mut() {
        o.insert("migratedFrom".into(), source.to_string_lossy().into_owned().into());
    }
    if let Some(dir) = db_file.parent() {
        fs::create_dir_all(dir).ok()?;
    }
    // Written whole or not at all, like every other save of the library
    let tmp = db_file.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(&db).ok()?).ok()?;
    fs::rename(&tmp, db_file).ok()?;
    Some(format!(
        "Copied the library from {} ({copied} image files){}",
        source.display(),
        if keys_ok { "" } else { "; the saved keys could not be read and need to be entered again" }
    ))
}
