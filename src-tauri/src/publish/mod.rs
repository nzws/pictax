use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::edit::{Aspect, EditRecipe};
use crate::ids::{DraftId, JobId, PhotoId};

/// Lifecycle of one publish attempt. Transitions only move forward, except `Failed` →
/// `Queued` on an explicit retry. `Publishing` is the only state whose outcome can be
/// unknown after a crash or timeout; recovery moves it to `NeedsReview`, never back to
/// `Publishing`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum JobState {
    Queued,
    Rendering,
    Staging,
    Preparing,
    AwaitingApproval,
    Publishing,
    Published,
    Failed,
    NeedsReview,
    Cancelled,
}

impl JobState {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Rendering => "rendering",
            Self::Staging => "staging",
            Self::Preparing => "preparing",
            Self::AwaitingApproval => "awaitingApproval",
            Self::Publishing => "publishing",
            Self::Published => "published",
            Self::Failed => "failed",
            Self::NeedsReview => "needsReview",
            Self::Cancelled => "cancelled",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum PublisherKind {
    Mock,
    Instagram,
}

/// Frozen copy of the draft taken at enqueue time, so edits made while the job runs never
/// change what gets published.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobSnapshot {
    pub title: String,
    pub caption: String,
    pub aspect: Aspect,
    pub items: Vec<SnapshotItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotItem {
    pub photo_id: PhotoId,
    pub source_path: String,
    pub recipe: EditRecipe,
}

/// Outputs of completed steps. Each step reads what is already recorded here and only
/// does the missing work, so re-running a step after a crash converges.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobProgress {
    pub rendered: Vec<String>,
    pub staged: Vec<StagedAsset>,
    pub item_containers: Vec<String>,
    pub parent_container: Option<String>,
    pub media_id: Option<String>,
    pub permalink: Option<String>,
    pub published_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedAsset {
    pub key: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct JobSummary {
    pub id: JobId,
    pub draft_id: Option<DraftId>,
    pub title: String,
    pub caption: String,
    pub publisher: PublisherKind,
    pub state: JobState,
    pub item_count: u32,
    pub cover_photo_id: Option<PhotoId>,
    pub rendered_paths: Vec<String>,
    pub steps_done: u32,
    pub steps_total: u32,
    pub attempt_count: u32,
    pub last_error: Option<String>,
    pub media_id: Option<String>,
    pub permalink: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// How the user resolved a job whose publish outcome was unknown.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", tag = "kind")]
#[ts(export)]
pub enum ReviewResolution {
    #[serde(rename_all = "camelCase")]
    WasPublished {
        #[ts(optional)]
        media_id: Option<String>,
    },
    NotPublished,
}

pub mod commands;
