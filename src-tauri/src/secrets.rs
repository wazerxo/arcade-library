// The IGDB Client Secret and SteamGridDB key are encrypted with Windows' own data protection
// (DPAPI), so only this Windows account can read them.
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use std::path::Path;
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};

fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 }
}
fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
    unsafe {
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData as _);
        v
    }
}

fn protect(data: &[u8]) -> Option<Vec<u8>> {
    let input = blob(data);
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    let ok = unsafe { CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
    (ok != 0).then(|| take(out))
}
fn unprotect(data: &[u8]) -> Option<Vec<u8>> {
    let input = blob(data);
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    let ok = unsafe { CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
    (ok != 0).then(|| take(out))
}

pub fn encrypt(text: &str) -> Option<String> {
    protect(text.as_bytes()).map(|b| B64.encode(b))
}
pub fn decrypt(b64: &str) -> Option<String> {
    String::from_utf8(unprotect(&B64.decode(b64).ok()?)?).ok()
}

/// Reads a value the Electron version saved with safeStorage: "v10" + 12-byte nonce + AES-256-GCM
/// data, with the key kept DPAPI-protected in the "Local State" file next to it.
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

#[cfg(test)]
mod tests {
    #[test]
    fn round_trip() {
        let sealed = super::encrypt("secret value").unwrap();
        assert_eq!(super::decrypt(&sealed).as_deref(), Some("secret value"));
    }
}
