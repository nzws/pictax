use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::edit::Aspect;
use crate::error::{AppError, AppResult};
use crate::ids::{DraftId, JobId, PhotoId};
use location::PostLocation;

/// Limits from `docs/instagram-api.md` (Instagram Login content publishing).
pub mod limits {
    pub const CAROUSEL_MAX_ITEMS: usize = 10;
    pub const CAPTION_MAX_CHARS: usize = 2200;
    pub const CAPTION_MAX_HASHTAGS: usize = 30;
    pub const CAPTION_MAX_MENTIONS: usize = 20;
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Draft {
    pub id: DraftId,
    pub title: String,
    pub caption: String,
    pub aspect: Aspect,
    pub location: Option<PostLocation>,
    /// Ordered; the first item is the cover.
    pub photo_ids: Vec<PhotoId>,
    pub created_at: String,
    pub updated_at: String,
    pub active_job_id: Option<JobId>,
    pub issues: Vec<DraftIssue>,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DraftPatch {
    #[ts(optional)]
    pub title: Option<String>,
    #[ts(optional)]
    pub caption: Option<String>,
    #[ts(optional)]
    pub aspect: Option<Aspect>,
}

/// Reasons a draft cannot be queued. An empty list means it is publishable.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase", tag = "kind")]
#[ts(export)]
pub enum DraftIssue {
    NoItems,
    #[serde(rename_all = "camelCase")]
    TooManyItems {
        max: u32,
        actual: u32,
    },
    #[serde(rename_all = "camelCase")]
    CaptionTooLong {
        max: u32,
        actual: u32,
    },
    #[serde(rename_all = "camelCase")]
    TooManyHashtags {
        max: u32,
        actual: u32,
    },
    #[serde(rename_all = "camelCase")]
    TooManyMentions {
        max: u32,
        actual: u32,
    },
    #[serde(rename_all = "camelCase")]
    PhotoUnavailable {
        photo_id: PhotoId,
    },
}

/// What validation needs to know about one draft item.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ItemState {
    pub photo_id: PhotoId,
    /// The photo imported successfully and its source file is present.
    pub ready: bool,
}

fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '.'
}

/// Counts `#tag` / `@name` occurrences. A tag starts at `prefix` when the previous char is
/// not part of a word and the next one is, so `#a,#b` counts two and `a#b` counts none.
fn count_tags(caption: &str, prefix: char) -> usize {
    let chars: Vec<char> = caption.chars().collect();
    chars
        .iter()
        .enumerate()
        .filter(|&(i, &c)| {
            let prev_ok = i == 0
                || chars
                    .get(i - 1)
                    .is_none_or(|&p| !is_tag_char(p) && p != prefix);
            let next_ok = chars.get(i + 1).is_some_and(|&n| is_tag_char(n));
            c == prefix && prev_ok && next_ok
        })
        .count()
}

/// Everything that keeps a draft from being queued. A single photo is a valid post; two
/// or more become a carousel.
#[must_use]
pub fn validate(caption: &str, items: &[ItemState]) -> Vec<DraftIssue> {
    let over = |max: usize, actual: usize| (actual > max).then(|| (to_u32(max), to_u32(actual)));
    let mut issues = Vec::new();
    if items.is_empty() {
        issues.push(DraftIssue::NoItems);
    }
    if let Some((max, actual)) = over(limits::CAROUSEL_MAX_ITEMS, items.len()) {
        issues.push(DraftIssue::TooManyItems { max, actual });
    }
    if let Some((max, actual)) = over(limits::CAPTION_MAX_CHARS, caption.chars().count()) {
        issues.push(DraftIssue::CaptionTooLong { max, actual });
    }
    if let Some((max, actual)) = over(limits::CAPTION_MAX_HASHTAGS, count_tags(caption, '#')) {
        issues.push(DraftIssue::TooManyHashtags { max, actual });
    }
    if let Some((max, actual)) = over(limits::CAPTION_MAX_MENTIONS, count_tags(caption, '@')) {
        issues.push(DraftIssue::TooManyMentions { max, actual });
    }
    issues.extend(items.iter().filter(|item| !item.ready).map(|item| {
        DraftIssue::PhotoUnavailable {
            photo_id: item.photo_id,
        }
    }));
    issues
}

fn to_u32(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

pub const TITLE_MAX_CHARS: usize = 100;

/// Boundary check for a draft title arriving over IPC. Returns the trimmed title.
pub fn parse_title(raw: &str) -> AppResult<String> {
    let title = raw.trim();
    if title.is_empty() {
        Err(AppError::Invalid("draft title is empty".into()))
    } else if title.chars().count() > TITLE_MAX_CHARS {
        Err(AppError::Invalid(format!(
            "draft title is longer than {TITLE_MAX_CHARS} characters"
        )))
    } else {
        Ok(title.to_owned())
    }
}

/// Drops repeated ids, keeping each at its first position.
#[must_use]
pub fn dedupe(photo_ids: &[PhotoId]) -> Vec<PhotoId> {
    let mut seen = std::collections::HashSet::new();
    photo_ids
        .iter()
        .copied()
        .filter(|id| seen.insert(*id))
        .collect()
}

pub mod commands;
pub mod location;
pub mod repo;

#[cfg(test)]
mod tests {
    use super::*;

    fn ready(n: i64) -> Vec<ItemState> {
        (1..=n)
            .map(|i| ItemState {
                photo_id: PhotoId(i),
                ready: true,
            })
            .collect()
    }

    fn words(prefix: char, count: usize, separator: &str) -> String {
        (0..count)
            .map(|i| format!("{prefix}w{i}"))
            .collect::<Vec<_>>()
            .join(separator)
    }

    #[test]
    fn validation_table() {
        let unavailable = [
            ItemState {
                photo_id: PhotoId(1),
                ready: true,
            },
            ItemState {
                photo_id: PhotoId(2),
                ready: false,
            },
        ];
        let cases: Vec<(&str, String, Vec<ItemState>, Vec<DraftIssue>)> = vec![
            ("one photo is publishable", String::new(), ready(1), vec![]),
            (
                "ten photos are publishable",
                String::new(),
                ready(10),
                vec![],
            ),
            ("no items", String::new(), vec![], vec![DraftIssue::NoItems]),
            (
                "eleven items",
                String::new(),
                ready(11),
                vec![DraftIssue::TooManyItems {
                    max: 10,
                    actual: 11,
                }],
            ),
            (
                "2200 multibyte characters fit",
                "あ".repeat(2200),
                ready(2),
                vec![],
            ),
            (
                "2201 characters",
                "あ".repeat(2201),
                ready(2),
                vec![DraftIssue::CaptionTooLong {
                    max: 2200,
                    actual: 2201,
                }],
            ),
            ("30 hashtags fit", words('#', 30, " "), ready(2), vec![]),
            (
                "31 hashtags",
                words('#', 31, " "),
                ready(2),
                vec![DraftIssue::TooManyHashtags {
                    max: 30,
                    actual: 31,
                }],
            ),
            (
                "21 mentions",
                words('@', 21, "\n"),
                ready(2),
                vec![DraftIssue::TooManyMentions {
                    max: 20,
                    actual: 21,
                }],
            ),
            (
                "unavailable photo",
                String::new(),
                unavailable.to_vec(),
                vec![DraftIssue::PhotoUnavailable {
                    photo_id: PhotoId(2),
                }],
            ),
        ];
        for (name, caption, items, want) in cases {
            assert_eq!(validate(&caption, &items), want, "{name}");
        }
    }

    #[test]
    fn title_is_trimmed_and_bounded() {
        assert_eq!(parse_title("  Helsinki \n").unwrap(), "Helsinki");
        assert!(matches!(parse_title("   "), Err(AppError::Invalid(_))));
        assert!(parse_title(&"題".repeat(100)).is_ok());
        assert!(matches!(
            parse_title(&"題".repeat(101)),
            Err(AppError::Invalid(_))
        ));
    }

    #[test]
    fn dedupe_keeps_first_occurrence_order() {
        let ids = [3, 1, 3, 2, 1].map(PhotoId);
        assert_eq!(dedupe(&ids), [3, 1, 2].map(PhotoId));
    }

    #[test]
    fn counts_tags_separated_by_punctuation() {
        assert_eq!(count_tags("#a,#b #c\n#d", '#'), 4);
        assert_eq!(count_tags("mail a@b.com and @x.y, @z", '@'), 2);
        assert_eq!(count_tags("a#b ## # #_ok", '#'), 1);
        let caption: String = (1..=31)
            .map(|i| format!("#t{i}"))
            .collect::<Vec<_>>()
            .join(",");
        assert!(
            validate(&caption, &[])
                .iter()
                .any(|i| matches!(i, DraftIssue::TooManyHashtags { actual: 31, .. }))
        );
    }
}
