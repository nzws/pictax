//! Locations for posts. The Graph API only accepts the id of a Facebook Page with location
//! data, and searching for one needs App Review (`docs/instagram-api.md`, 位置情報), so the
//! user pastes the link of a Facebook place page once and picks it from their history
//! afterwards. Instagram's own location ids are refused by the API.

use reqwest::Url;
use serde::Serialize;
use ts_rs::TS;

use crate::error::{AppError, AppResult};
use crate::ids::LocationId;

pub const NAME_MAX_CHARS: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PostLocation {
    pub id: LocationId,
    pub name: String,
}

/// What a pasted location link holds: the id, and the name its slug spells when it has one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocationLink {
    pub id: LocationId,
    pub slug_name: Option<String>,
}

fn invalid_link() -> AppError {
    AppError::Invalid("not a Facebook place link".into())
}

fn no_id() -> AppError {
    AppError::Invalid("link has no Facebook Page id".into())
}

fn link(id: &str, slug: Option<&str>) -> AppResult<LocationLink> {
    let id = LocationId::try_from(id.to_owned()).map_err(|_| no_id())?;
    Ok(LocationLink {
        id,
        slug_name: slug.and_then(slug_to_name),
    })
}

/// `<name>-<id>` or `<id>`, the last path segment of most Page links.
fn named(slug: &str) -> AppResult<LocationLink> {
    if slug.bytes().all(|b| b.is_ascii_digit()) {
        return link(slug, None);
    }
    match slug.rsplit_once('-') {
        Some((name, id))
            if !name.is_empty() && !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()) =>
        {
            link(id, Some(name))
        }
        _ => Err(no_id()),
    }
}

/// Whether the text starts with `<scheme>://`; a `://` later on, as in a query, does not count.
fn has_scheme(text: &str) -> bool {
    text.split_once("://").is_some_and(|(scheme, _)| {
        scheme.starts_with(|c: char| c.is_ascii_alphabetic())
            && scheme
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
    })
}

fn is_host_of(host: &str, domain: &str) -> bool {
    host == domain
        || host
            .strip_suffix(domain)
            .is_some_and(|sub| sub.ends_with('.'))
}

/// Accepts a Facebook place page as `/pages/<name>/<id>`, `/pages/category/<category>/<name>-<id>`,
/// `/people/<name>/<id>`, `/p/<name>-<id>`, `/<name>-<id>`, `/<id>` or `/profile.php?id=<id>` on
/// any `facebook.com` host, with or without the scheme, a query or a fragment, or the bare id.
pub fn parse_link(raw: &str) -> AppResult<LocationLink> {
    let raw = raw.trim();
    if raw.bytes().all(|b| b.is_ascii_digit()) {
        let id = LocationId::try_from(raw.to_owned()).map_err(AppError::Invalid)?;
        return Ok(LocationLink {
            id,
            slug_name: None,
        });
    }
    let with_scheme = if has_scheme(raw) {
        raw.to_owned()
    } else {
        format!("https://{raw}")
    };
    let url = Url::parse(&with_scheme).map_err(|_| invalid_link())?;
    if !matches!(url.scheme(), "https" | "http") {
        return Err(invalid_link());
    }
    let host = url.host_str().unwrap_or_default();
    if is_host_of(host, "instagram.com") {
        return Err(AppError::Invalid(
            "Instagram location ids are not Facebook Page ids".into(),
        ));
    }
    if !is_host_of(host, "facebook.com") {
        return Err(invalid_link());
    }
    let segments: Vec<&str> = url
        .path_segments()
        .map(|segments| segments.filter(|s| !s.is_empty()).collect())
        .unwrap_or_default();
    match segments.as_slice() {
        ["pages", "category", _, slug, ..] | ["p", slug] => named(slug),
        ["pages" | "people", name, id, ..] => link(id, Some(name)),
        ["profile.php"] => url
            .query_pairs()
            .find(|(key, _)| key == "id")
            .map_or_else(|| Err(no_id()), |(_, id)| link(&id, None)),
        [one] => named(one),
        _ => Err(no_id()),
    }
}

/// `cafe-aalto` or `cafe+aalto` → `cafe aalto`; percent-encoded text such as Japanese names is decoded.
fn slug_to_name(slug: &str) -> Option<String> {
    let name = percent_decode(slug)?.replace(['-', '+'], " ");
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    (!name.is_empty()).then(|| truncate(&name))
}

fn percent_decode(text: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let Some((&first, tail)) = rest.split_first() {
        if first == b'%' {
            let hex = tail.get(..2)?;
            let value = u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok()?;
            bytes.push(value);
            rest = tail.get(2..)?;
        } else {
            bytes.push(first);
            rest = tail;
        }
    }
    String::from_utf8(bytes).ok()
}

fn truncate(name: &str) -> String {
    name.chars().take(NAME_MAX_CHARS).collect()
}

/// The name to store: the one typed, else the link's slug. Returns it trimmed.
pub fn resolve_name(typed: &str, link: &LocationLink) -> AppResult<String> {
    let typed = typed.trim();
    if typed.chars().count() > NAME_MAX_CHARS {
        return Err(AppError::Invalid(format!(
            "location name is longer than {NAME_MAX_CHARS} characters"
        )));
    }
    if !typed.is_empty() {
        return Ok(typed.to_owned());
    }
    link.slug_name
        .clone()
        .ok_or_else(|| AppError::Invalid("location name is empty".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn id(text: &str) -> LocationId {
        LocationId::try_from(text.to_owned()).unwrap()
    }

    #[test]
    fn parses_location_links() {
        let cases = [
            (
                "https://www.facebook.com/pages/Old%20Market%20Hall,%20Helsinki/388978234502423/#",
                "388978234502423",
                Some("Old Market Hall, Helsinki"),
            ),
            (
                "facebook.com/pages/Cafe-Aalto/123?ref=br_rs",
                "123",
                Some("Cafe Aalto"),
            ),
            (
                "https://m.facebook.com/Old-Market-Hall-388978234502423/?ref=page_internal",
                "388978234502423",
                Some("Old Market Hall"),
            ),
            (
                "https://www.facebook.com/%E3%82%AB%E3%83%95%E3%82%A7-1234/",
                "1234",
                Some("カフェ"),
            ),
            (
                "https://www.facebook.com/profile.php?id=100064",
                "100064",
                None,
            ),
            (
                "https://www.facebook.com/388978234502423",
                "388978234502423",
                None,
            ),
            ("388978234502423", "388978234502423", None),
            (
                "https://www.facebook.com/p/Cafe-Aalto-100063123456789/",
                "100063123456789",
                Some("Cafe Aalto"),
            ),
            (
                "https://www.facebook.com/people/Cafe-Aalto/100063123456789/",
                "100063123456789",
                Some("Cafe Aalto"),
            ),
            (
                "https://www.facebook.com/pages/category/Cafe/Cafe-Aalto-123456/",
                "123456",
                Some("Cafe Aalto"),
            ),
            ("https://ja-jp.facebook.com/pages/x/1", "1", Some("x")),
            ("https://web.facebook.com/pages/x/1", "1", Some("x")),
            (
                "facebook.com/pages/Cafe/123?next=https://example.org/",
                "123",
                Some("Cafe"),
            ),
        ];
        for (raw, want_id, want_name) in cases {
            let link = parse_link(raw).unwrap();
            assert_eq!(link.id, id(want_id), "{raw}");
            assert_eq!(link.slug_name.as_deref(), want_name, "{raw}");
        }
    }

    #[test]
    fn rejects_other_links() {
        for raw in [
            "",
            "https://www.instagram.com/explore/locations/213385402/cafe-aalto/",
            "https://www.facebook.com/HelsinkiCentralStation",
            "https://www.facebook.com/-123",
            "https://www.facebook.com/pages/Cafe-Aalto",
            "https://www.facebook.com/profile.php",
            "https://www.facebook.com.evil.example/pages/x/1",
            "ftp://www.facebook.com/pages/x/1",
            "https://maps.google.com/?q=cafe",
        ] {
            assert!(
                matches!(parse_link(raw), Err(AppError::Invalid(_))),
                "{raw:?}"
            );
        }
    }

    #[test]
    fn bad_percent_encoding_drops_only_the_name() {
        let link = parse_link("https://www.facebook.com/pages/%E3%8/1234/").unwrap();
        assert_eq!(link.id, id("1234"));
        assert_eq!(link.slug_name, None);
    }

    #[test]
    fn typed_name_wins_and_slug_fills_in() {
        let with_slug = parse_link("facebook.com/pages/cafe-aalto/1").unwrap();
        let without = parse_link("1").unwrap();
        assert_eq!(resolve_name("  Aalto  ", &with_slug).unwrap(), "Aalto");
        assert_eq!(resolve_name(" ", &with_slug).unwrap(), "cafe aalto");
        assert!(matches!(
            resolve_name("", &without),
            Err(AppError::Invalid(_))
        ));
        assert!(resolve_name(&"店".repeat(100), &without).is_ok());
        assert!(matches!(
            resolve_name(&"店".repeat(101), &without),
            Err(AppError::Invalid(_))
        ));
    }
}
