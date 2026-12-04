// Covers, screenshots and banners saved on this PC are shown to the page through the
// media:// protocol (http://media.localhost/... on Windows). It serves only the media folder.
use crate::AppState;
use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use tauri::http::{Request, Response};
use tauri::{Manager, Runtime, UriSchemeContext};

// Windows (WebView2) serves custom protocols as http://<name>.localhost, Linux and macOS as <name>://localhost.
#[cfg(windows)]
pub const ORIGIN: &str = "http://media.localhost/";
#[cfg(not(windows))]
pub const ORIGIN: &str = "media://localhost/";
const SEGMENT: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.');

/// The page address of a file inside the media folder.
pub fn url_for(media_dir: &Path, file: &Path) -> String {
    let rel = file.strip_prefix(media_dir).unwrap_or(file);
    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(utf8_percent_encode(&s.to_string_lossy(), SEGMENT).to_string()),
            _ => None,
        })
        .collect();
    format!("{ORIGIN}{}", parts.join("/"))
}

/// The file behind a media address, if it really is inside the media folder.
pub fn path_for(media_dir: &Path, url: &str) -> Option<PathBuf> {
    // Either form, so addresses saved by the other system still resolve
    let rest = url.strip_prefix(ORIGIN).or_else(|| url.strip_prefix("http://media.localhost/")).or_else(|| url.strip_prefix("media://localhost/"))?;
    let rest = rest.split(['?', '#']).next().unwrap_or("");
    let mut path = media_dir.to_path_buf();
    for part in rest.split('/') {
        let part = percent_decode_str(part).decode_utf8().ok()?;
        if part.is_empty() || part == "." || part == ".." || part.contains(['\\', ':', '/']) {
            return None;
        }
        path.push(part.as_ref());
    }
    Some(path)
}

fn content_type(path: &Path) -> &'static str {
    match crate::playtime::ext_of(path).as_str() {
        ".jpg" | ".jpeg" => "image/jpeg",
        ".png" => "image/png",
        ".webp" => "image/webp",
        ".gif" => "image/gif",
        _ => "application/octet-stream",
    }
}

pub fn handle<R: Runtime>(ctx: UriSchemeContext<'_, R>, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let st = ctx.app_handle().state::<Arc<AppState>>();
    let url = format!("{ORIGIN}{}", request.uri().path().trim_start_matches('/'));
    let file = path_for(&st.media_dir, &url).and_then(|p| std::fs::read(&p).ok().map(|bytes| (p, bytes)));
    match file {
        Some((path, bytes)) => Response::builder()
            .status(200)
            .header("Content-Type", content_type(&path))
            .header("Cache-Control", "max-age=86400")
            .header("Access-Control-Allow-Origin", "*")
            .body(bytes)
            .unwrap(),
        None => Response::builder().status(404).body(Vec::new()).unwrap(),
    }
}

/// Downloads a file into the media folder and returns its page address.
pub async fn download(st: &AppState, url: &str, file: &Path, what: &str) -> Result<String, String> {
    let res = st.http.get(url).send().await.map_err(|e| format!("{what} download failed ({e})."))?;
    if !res.status().is_success() {
        return Err(format!("{what} download failed (error {}).", res.status().as_u16()));
    }
    let bytes = res.bytes().await.map_err(|e| format!("{what} download failed ({e})."))?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(file, &bytes).map_err(|e| format!("Could not save the {}: {e}", what.to_lowercase()))?;
    Ok(url_for(&st.media_dir, file))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip() {
        let dir = Path::new(r"C:\data\media");
        let file = dir.join("banners").join("12-3 a.png");
        let url = url_for(dir, &file);
        assert_eq!(url, "http://media.localhost/banners/12-3%20a.png");
        assert_eq!(path_for(dir, &url), Some(file));
        assert_eq!(path_for(dir, "http://media.localhost/../secret.txt"), None);
        assert_eq!(path_for(dir, "http://media.localhost/a/%2E%2E/x"), None);
        assert_eq!(path_for(dir, "http://media.localhost/a%5C..%5Cx"), None);
    }
}
