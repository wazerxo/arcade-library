// Title matching and wiki text helpers shared by IGDB, SteamGridDB and the compatibility lookups.
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use serde_json::{json, Value};
use std::collections::HashSet;
use unicode_normalization::UnicodeNormalization;

macro_rules! re {
    ($name:ident, $pat:expr) => {
        static $name: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new($pat).unwrap());
    };
}
pub(crate) use re;

re!(ARTICLE, r"(?i)^(.+?), (The|A|An)\b");
re!(DASH, r"\s+-\s+");
re!(MARKS, "[™®©]");
re!(SPACES, r"\s+");
re!(NON_WORD, r"[^a-z0-9]+");

/// A title without the console Arcade added to tell same-named games apart: "Twilight Princess (Wii)",
/// "Mario Kart Wii (Wii 2)", "Tetris (Game Boy)" -> the game's own name, for looking it up.
pub fn game_name<'a>(title: &'a str, platform: &str) -> &'a str {
    let Some(rest) = title.strip_suffix(')') else { return title };
    let Some(at) = rest.rfind(&format!(" ({platform}")) else { return title };
    let tail = &rest[at + platform.len() + 2..];
    if tail.is_empty() || (tail.starts_with(' ') && tail[1..].chars().all(|c| c.is_ascii_digit()) && tail.len() > 1) {
        &title[..at]
    } else {
        title
    }
}

/// "Legend of Zelda, The - A Link Between Worlds" -> "The Legend of Zelda: A Link Between Worlds"
pub fn search_title(title: &str) -> String {
    let t = ARTICLE.replacen(title, 1, "$2 $1");
    let t = DASH.replace_all(&t, ": ");
    let t = MARKS.replace_all(&t, "");
    SPACES.replace_all(&t, " ").trim().to_string()
}

pub fn norm(text: &str) -> String {
    let s: String = text.nfd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect();
    let s = s.to_lowercase().replace('&', " and ");
    NON_WORD.replace_all(&s, " ").trim().to_string()
}

/// 1 for the same words, 0 for nothing in common.
pub fn similarity(a: &str, b: &str) -> f64 {
    let (na, nb) = (norm(a), norm(b));
    let x: HashSet<&str> = na.split(' ').filter(|w| !w.is_empty()).collect();
    let y: HashSet<&str> = nb.split(' ').filter(|w| !w.is_empty()).collect();
    if x.is_empty() || y.is_empty() {
        return 0.0;
    }
    if na == nb {
        return 1.0;
    }
    let shared = x.intersection(&y).count();
    shared as f64 / x.union(&y).count() as f64
}

/// A string literal for an IGDB query.
pub fn quote(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

const URI_COMPONENT: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'!')
    .remove(b'~')
    .remove(b'*')
    .remove(b'\'')
    .remove(b'(')
    .remove(b')');

/// JavaScript's encodeURIComponent.
pub fn enc(text: &str) -> String {
    utf8_percent_encode(text, URI_COMPONENT).to_string()
}

/// The first `n` characters.
pub fn take_chars(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

re!(P_BULLET, r"(^|\n)\s*[*#:]+\s*");
re!(P_REF, r"(?is)<ref.*?</ref>");
re!(P_TAG, r"<[^>]+>");
re!(P_ISSUE, r"(?i)\{\{(?:issue|revision)\|([^}|]+)\}\}");
re!(P_TEMPLATE, r"\{\{[^{}]*\}\}");
re!(P_LINK, r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]");
re!(P_EXT_NAMED, r"\[https?://\S+\s+([^\]]+)\]");
re!(P_EXT, r"\[https?://[^\]]+\]");
re!(P_BOLD, r"'''?");
re!(P_BRACES, r"\{\{|\}\}");

/// Plain text from a bit of wiki markup.
pub fn plain(text: &str) -> String {
    let t = P_BULLET.replace_all(text, "$1");
    let t = P_REF.replace_all(&t, "");
    let t = P_TAG.replace_all(&t, " ");
    let t = P_ISSUE.replace_all(&t, "$1");
    let t = P_TEMPLATE.replace_all(&t, "");
    let t = P_LINK.replace_all(&t, "$1");
    let t = P_EXT_NAMED.replace_all(&t, "$1");
    let t = P_EXT.replace_all(&t, "");
    let t = P_BOLD.replace_all(&t, "");
    let t = P_BRACES.replace_all(&t, "");
    SPACES.replace_all(&t, " ").trim().to_string()
}

re!(PROB_START, r"(?im)^==\s*(Problems|Known issues)\s*==\s*$");
re!(SECTION_END, r"(?m)^==[^=].*==\s*$");
re!(SUB_HEAD, r"(?m)^===\s*([^=]+?)\s*===\s*$");
re!(SUB_NEXT, r"(?m)^===");
re!(TAIL_WORD, r"\s+\S*$");

/// "=== Title ===" headings (and their text) inside a "== Problems ==" or "== Known issues ==" section.
pub fn problems(wikitext: &str) -> Vec<Value> {
    let Some(start) = PROB_START.find(wikitext) else { return Vec::new() };
    let rest = &wikitext[start.start()..];
    let rest = match rest.find('\n') {
        Some(i) => &rest[i + 1..],
        None => rest,
    };
    let section = match SECTION_END.find(rest) {
        Some(e) => &rest[..e.start()],
        None => rest,
    };
    let mut out = Vec::new();
    for cap in SUB_HEAD.captures_iter(section).take(6) {
        let after = &section[cap.get(0).unwrap().end()..];
        let body = match SUB_NEXT.find(after) {
            Some(n) => &after[..n.start()],
            None => after,
        };
        let mut detail = plain(body);
        if detail == "}}" {
            detail.clear();
        }
        if detail.chars().count() > 220 {
            detail = TAIL_WORD.replace(&take_chars(&detail, 217), "").to_string() + "…";
        }
        out.push(json!({ "title": plain(&cap[1]), "detail": detail }));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles() {
        assert_eq!(search_title("Legend of Zelda, The - A Link Between Worlds"), "The Legend of Zelda: A Link Between Worlds");
        assert_eq!(similarity("Pokémon X", "Pokemon X"), 1.0);
        assert!((similarity("Mario Kart 8", "Mario Kart 8 Deluxe") - 0.75).abs() < 1e-9);
        assert_eq!(enc("Zelda: A Link (3DS)"), "Zelda%3A%20A%20Link%20(3DS)");
    }

    #[test]
    fn wiki() {
        assert_eq!(plain("* '''Bold''' [[Page|shown]] {{tmpl}} [https://x.org site]"), "Bold shown site");
        let text = "intro\n== Problems ==\n=== Black screen ===\nThe game shows a [[black]] screen.\n=== Slow ===\nRuns slow.\n== Configuration ==\n=== Not this ===\nx";
        let p = problems(text);
        assert_eq!(p.len(), 2);
        assert_eq!(p[0]["title"], "Black screen");
        assert_eq!(p[0]["detail"], "The game shows a black screen.");
        assert_eq!(p[1]["detail"], "Runs slow.");
    }
}

#[cfg(test)]
mod game_name_tests {
    #[test]
    fn strips_the_added_console() {
        use super::game_name;
        assert_eq!(game_name("The Legend of Zelda: Twilight Princess (Wii)", "Wii"), "The Legend of Zelda: Twilight Princess");
        assert_eq!(game_name("Mario Kart Wii (Wii 2)", "Wii"), "Mario Kart Wii");
        assert_eq!(game_name("Tetris (Game Boy)", "Game Boy"), "Tetris");
        assert_eq!(game_name("Mario Kart World (Recomp)", "Recomp"), "Mario Kart World");
        assert_eq!(game_name("Wii Sports (Wii Edition)", "Wii"), "Wii Sports (Wii Edition)");
        assert_eq!(game_name("Pokemon (Wii U)", "Wii"), "Pokemon (Wii U)");
        assert_eq!(game_name("Mario Party", "Wii"), "Mario Party");
    }
}
