//! Instagram locations for posts. The Graph API only accepts a location id, and searching
//! for one needs App Review (`docs/instagram-api.md`, 位置情報), so the user pastes the
//! link of a location page once and picks it from their history afterwards.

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
    AppError::Invalid("not an Instagram location link".into())
}

/// Accepts `https://www.instagram.com/explore/locations/<id>/<slug>/` with or without the
/// scheme, `www.` or a query, or the bare id.
pub fn parse_link(raw: &str) -> AppResult<LocationLink> {
    let raw = raw.trim();
    if raw.bytes().all(|b| b.is_ascii_digit()) {
        let id = LocationId::try_from(raw.to_owned()).map_err(AppError::Invalid)?;
        return Ok(LocationLink {
            id,
            slug_name: None,
        });
    }
    let with_scheme = if raw.contains("://") {
        raw.to_owned()
    } else {
        format!("https://{raw}")
    };
    let url = Url::parse(&with_scheme).map_err(|_| invalid_link())?;
    let host = url.host_str().unwrap_or_default();
    if !matches!(url.scheme(), "https" | "http")
        || !matches!(
            host,
            "instagram.com" | "www.instagram.com" | "m.instagram.com"
        )
    {
        return Err(invalid_link());
    }
    let mut segments = url.path_segments().ok_or_else(invalid_link)?;
    if segments.next() != Some("explore") || segments.next() != Some("locations") {
        return Err(invalid_link());
    }
    let id = segments
        .next()
        .and_then(|id| LocationId::try_from(id.to_owned()).ok())
        .ok_or_else(invalid_link)?;
    let slug_name = segments.next().and_then(slug_to_name);
    Ok(LocationLink { id, slug_name })
}

/// `cafe-aalto` → `cafe aalto`; percent-encoded text such as Japanese names is decoded.
fn slug_to_name(slug: &str) -> Option<String> {
    let name = percent_decode(slug)?.replace('-', " ");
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
                "https://www.instagram.com/explore/locations/213385402/cafe-aalto/",
                "213385402",
                Some("cafe aalto"),
            ),
            (
                " instagram.com/explore/locations/213385402/cafe-aalto?igsh=abc ",
                "213385402",
                Some("cafe aalto"),
            ),
            (
                "https://www.instagram.com/explore/locations/1234/%E3%82%AB%E3%83%95%E3%82%A7/",
                "1234",
                Some("カフェ"),
            ),
            (
                "https://m.instagram.com/explore/locations/1234/",
                "1234",
                None,
            ),
            ("1234567890", "1234567890", None),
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
            "https://www.instagram.com/p/DAbCdEfGhIj/",
            "https://www.instagram.com/explore/locations/abc/x/",
            "https://evil.example/explore/locations/1234/x/",
            "https://www.instagram.com.evil.example/explore/locations/1234/",
            "ftp://www.instagram.com/explore/locations/1234/",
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
        let link = parse_link("https://www.instagram.com/explore/locations/1234/%E3%8/").unwrap();
        assert_eq!(link.id, id("1234"));
        assert_eq!(link.slug_name, None);
    }

    #[test]
    fn typed_name_wins_and_slug_fills_in() {
        let with_slug = parse_link("instagram.com/explore/locations/1/cafe-aalto/").unwrap();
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
