// The IGDB Client Secret and SteamGridDB key are kept encrypted. On Windows that's Windows' own data
// protection (DPAPI), so only this Windows account can read them. On Linux it's AES-256-GCM with a key kept in
// a file next to the library that only this user can read.
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use std::path::Path;

pub fn encrypt(text: &str) -> Option<String> {
    protect(text.as_bytes()).map(|b| B64.encode(b))
}
pub fn decrypt(b64: &str) -> Option<String> {
    String::from_utf8(unprotect(&B64.decode(b64).ok()?)?).ok()
}

#[cfg(windows)]
pub fn init(_: &Path) {}
#[cfg(windows)]
use dpapi::{protect, unprotect};
#[cfg(windows)]
mod dpapi {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};

    fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 }
    }
    fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        if out.pbData.is_null() {
            return Vec::new();
        }
        unsafe {
            let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
            LocalFree(out.pbData as _);
            v
        }
    }
    pub fn protect(data: &[u8]) -> Option<Vec<u8>> {
        let input = blob(data);
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
        let ok = unsafe { CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
        (ok != 0).then(|| take(out))
    }
    pub fn unprotect(data: &[u8]) -> Option<Vec<u8>> {
        let input = blob(data);
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
        let ok = unsafe { CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
        (ok != 0).then(|| take(out))
    }
}

#[cfg(not(windows))]
pub use keyfile::init;
#[cfg(not(windows))]
use keyfile::{protect, unprotect};
#[cfg(not(windows))]
mod keyfile {
    use aes_gcm::aead::{Aead, AeadCore, OsRng};
    use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    use std::path::{Path, PathBuf};
    use std::sync::OnceLock;

    static DIR: OnceLock<PathBuf> = OnceLock::new();

    /// Where the key file lives: Arcade's data folder, set once at startup.
    pub fn init(dir: &Path) {
        let _ = DIR.set(dir.to_path_buf());
    }

    /// The key, made the first time it's needed. Only this user can read the file.
    fn cipher() -> Option<Aes256Gcm> {
        let dir = DIR.get().cloned().unwrap_or_else(|| std::env::temp_dir().join("arcade-library-test"));
        let file = dir.join("secret.key");
        if let Ok(key) = std::fs::read(&file) {
            return Aes256Gcm::new_from_slice(&key).ok();
        }
        std::fs::create_dir_all(&dir).ok()?;
        let key = Aes256Gcm::generate_key(OsRng);
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&file).ok()?;
        f.write_all(&key).ok()?;
        Some(Aes256Gcm::new(&key))
    }

    /// 12-byte nonce, then the sealed data.
    pub fn protect(data: &[u8]) -> Option<Vec<u8>> {
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let sealed = cipher()?.encrypt(&nonce, data).ok()?;
        Some([nonce.as_slice(), &sealed].concat())
    }
    pub fn unprotect(data: &[u8]) -> Option<Vec<u8>> {
        if data.len() < 12 + 16 {
            return None;
        }
        let (nonce, sealed) = data.split_at(12);
        cipher()?.decrypt(Nonce::from_slice(nonce), sealed).ok()
    }
}

/// Reads a value the Electron version saved with safeStorage: "v10" + 12-byte nonce + AES-256-GCM
/// data, with the key kept DPAPI-protected in the "Local State" file next to it.
#[cfg(windows)]
pub fn electron_decrypt(local_state: &Path, b64: &str) -> Option<String> {
    use aes_gcm::aead::Aead;
    use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
    let state: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(local_state).ok()?).ok()?;
    let wrapped = B64.decode(state["os_crypt"]["encrypted_key"].as_str()?).ok()?;
    let key = unprotect(wrapped.strip_prefix(b"DPAPI")?)?;
    let data = B64.decode(b64).ok()?;
    let data = data.strip_prefix(b"v10")?;
    if data.len() < 12 + 16 {
        return None;
    }
    let (nonce, sealed) = data.split_at(12);
    let plain = Aes256Gcm::new_from_slice(&key).ok()?.decrypt(Nonce::from_slice(nonce), sealed).ok()?;
    String::from_utf8(plain).ok()
}
/// The Electron version only ran on Windows.
#[cfg(not(windows))]
pub fn electron_decrypt(_: &Path, _: &str) -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    #[test]
    fn round_trip() {
        let sealed = super::encrypt("secret value").unwrap();
        assert_eq!(super::decrypt(&sealed).as_deref(), Some("secret value"));
    }
}
