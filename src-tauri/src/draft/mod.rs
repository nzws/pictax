use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::edit::Aspect;
use crate::ids::{DraftId, JobId, PhotoId};

/// Limits from `docs/instagram-api.md` (Instagram Login content publishing).
pub mod limits {
    pub const CAROUSEL_MIN_ITEMS: usize = 2;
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

pub mod commands;
