use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize};
use tokio::sync::Notify;
use ts_rs::TS;

use crate::draft::location::PostLocation;
use crate::edit::{Aspect, EditRecipe};
use crate::error::{AppError, AppResult};
use crate::ids::{DraftId, JobId, PhotoId};

pub mod commands;
pub mod instagram;
pub mod jobs;
pub mod live;
pub mod publisher;
pub mod render;
pub mod secrets;
pub mod stage;
#[cfg(test)]
pub mod testing;
pub mod worker;

/// Object-safe async return type for the `Stager` and `Publisher` seams.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// What commands share with the background worker. Commands only write the database and
/// call `wake`; the worker does every slow or networked step.
#[derive(Debug, Clone, Default)]
pub struct Handle {
    wake: Arc<Notify>,
    /// CSRF `state` of the Instagram authorize URL handed out last.
    oauth_state: Arc<Mutex<Option<String>>>,
}

impl Handle {
    pub fn wake(&self) {
        self.wake.notify_one();
    }

    #[must_use]
    pub fn notifier(&self) -> Arc<Notify> {
        Arc::clone(&self.wake)
    }

    fn oauth_state(&self) -> MutexGuard<'_, Option<String>> {
        self.oauth_state
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    pub fn remember_oauth_state(&self, state: String) {
        *self.oauth_state() = Some(state);
    }

    /// One use per authorize URL: a pasted redirect either completes or the user starts
    /// over.
    pub fn take_oauth_state(&self) -> Option<String> {
        self.oauth_state().take()
    }
}

/// Lifecycle of one publish attempt. `transition` is the only place that decides which
/// moves are legal. `Publishing` is the only state whose outcome can be unknown after a
/// crash or timeout; it never goes back to `Approved` or `Queued`, only to `Published`,
/// `Failed` or `NeedsReview`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum JobState {
    Queued,
    Rendering,
    Staging,
    Preparing,
    AwaitingApproval,
    /// The user approved; waiting for the single global publish slot. Nothing has been
    /// sent to `media_publish` yet, so a restart leaves it here.
    Approved,
    Publishing,
    Published,
    Failed,
    NeedsReview,
    Cancelled,
}

impl JobState {
    pub const ALL: [Self; 11] = [
        Self::Queued,
        Self::Rendering,
        Self::Staging,
        Self::Preparing,
        Self::AwaitingApproval,
        Self::Approved,
        Self::Publishing,
        Self::Published,
        Self::Failed,
        Self::NeedsReview,
        Self::Cancelled,
    ];

    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Rendering => "rendering",
            Self::Staging => "staging",
            Self::Preparing => "preparing",
            Self::AwaitingApproval => "awaitingApproval",
            Self::Approved => "approved",
            Self::Publishing => "publishing",
            Self::Published => "published",
            Self::Failed => "failed",
            Self::NeedsReview => "needsReview",
            Self::Cancelled => "cancelled",
        }
    }

    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|state| state.as_str() == value)
    }
}

/// Everything that can happen to a job. The worker, the commands and startup recovery
/// all go through `transition` with one of these.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum JobEvent {
    /// The worker picked the job up.
    Claim,
    /// The current preparation step (render, stage, containers) finished.
    StepDone,
    /// The user's explicit final approval.
    Approve,
    /// Persisted right before the `media_publish` request leaves.
    BeginPublish,
    /// Instagram confirmed the post exists.
    Succeed,
    /// A step failed and nothing was published.
    Fail,
    /// `media_publish` may or may not have taken effect.
    OutcomeUnknown,
    Retry,
    Cancel,
    /// The app restarted while the job was in flight.
    Recover,
    /// The user checked Instagram and the post is not there.
    ResolveNotPublished,
}

#[cfg(test)]
impl JobEvent {
    pub const ALL: [Self; 11] = [
        Self::Claim,
        Self::StepDone,
        Self::Approve,
        Self::BeginPublish,
        Self::Succeed,
        Self::Fail,
        Self::OutcomeUnknown,
        Self::Retry,
        Self::Cancel,
        Self::Recover,
        Self::ResolveNotPublished,
    ];
}

/// The job lifecycle, grouped by destination state.
#[must_use]
pub const fn next_state(from: JobState, event: JobEvent) -> Option<JobState> {
    use JobEvent as E;
    use JobState as S;
    match (from, event) {
        (S::Failed, E::Retry) | (S::Rendering | S::Staging | S::Preparing, E::Recover) => {
            Some(S::Queued)
        }
        (S::Queued, E::Claim) => Some(S::Rendering),
        (S::Rendering, E::StepDone) => Some(S::Staging),
        (S::Staging, E::StepDone) => Some(S::Preparing),
        (S::Preparing, E::StepDone) => Some(S::AwaitingApproval),
        (S::AwaitingApproval, E::Approve) => Some(S::Approved),
        (S::Approved, E::BeginPublish) => Some(S::Publishing),
        (S::Publishing | S::NeedsReview, E::Succeed) => Some(S::Published),
        (S::Publishing, E::OutcomeUnknown | E::Recover) => Some(S::NeedsReview),
        (S::Rendering | S::Staging | S::Preparing | S::Approved | S::Publishing, E::Fail)
        | (S::NeedsReview, E::ResolveNotPublished) => Some(S::Failed),
        (
            S::Queued
            | S::Rendering
            | S::Staging
            | S::Preparing
            | S::AwaitingApproval
            | S::Approved
            | S::Failed,
            E::Cancel,
        ) => Some(S::Cancelled),
        _ => None,
    }
}

pub fn transition(from: JobState, event: JobEvent) -> AppResult<JobState> {
    next_state(from, event).ok_or_else(|| {
        AppError::Conflict(format!(
            "cannot apply {event:?} to a job that is {}",
            from.as_str()
        ))
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum PublisherKind {
    Mock,
    Instagram,
}

impl PublisherKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Mock => "mock",
            Self::Instagram => "instagram",
        }
    }

    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        [Self::Mock, Self::Instagram]
            .into_iter()
            .find(|kind| kind.as_str() == value)
    }
}

/// Instagram media container id (`POST /<IG_ID>/media`).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct ContainerId(pub String);

/// Published Instagram media id (`POST /<IG_ID>/media_publish`).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct MediaId(pub String);

impl std::fmt::Display for ContainerId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        self.0.fmt(f)
    }
}

impl std::fmt::Display for MediaId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        self.0.fmt(f)
    }
}

/// Frozen copy of the draft taken at enqueue time, so edits made while the job runs never
/// change what gets published.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobSnapshot {
    pub title: String,
    pub caption: String,
    pub aspect: Aspect,
    /// Absent in snapshots taken before locations existed.
    #[serde(default)]
    pub location: Option<PostLocation>,
    pub items: Vec<SnapshotItem>,
}

impl JobSnapshot {
    #[must_use]
    pub const fn is_carousel(&self) -> bool {
        self.items.len() > 1
    }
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
#[serde(rename_all = "camelCase", default)]
pub struct JobProgress {
    /// One entry per snapshot item, in post order.
    pub items: Vec<ItemProgress>,
    /// The container `media_publish` receives: the carousel parent, or the image
    /// container of a single-photo post.
    pub container: Option<ContainerId>,
    pub media_id: Option<MediaId>,
    pub permalink: Option<String>,
    pub published_at: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ItemProgress {
    pub rendered: Option<PathBuf>,
    pub staged: Option<StagedAsset>,
    /// Carousel child container. Unused for single-photo posts.
    pub container: Option<ContainerId>,
}

impl JobProgress {
    #[must_use]
    pub fn new(item_count: usize) -> Self {
        Self {
            items: vec![ItemProgress::default(); item_count],
            ..Self::default()
        }
    }

    /// `(done, total)`: a render, an upload and (for carousels) a child container per
    /// item, then the publishable container, then the publish itself. A published job
    /// counts as complete even after its staged uploads are deleted.
    #[must_use]
    pub fn steps(&self, published: bool) -> (u32, u32) {
        let carousel = self.items.len() > 1;
        let per_item = if carousel { 3 } else { 2 };
        let count = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
        let total = count(self.items.len()).saturating_mul(per_item) + 2;
        if published {
            return (total, total);
        }
        let done = self.items.iter().fold(0, |acc, item| {
            acc + count(
                usize::from(item.rendered.is_some())
                    + usize::from(item.staged.is_some())
                    + usize::from(carousel && item.container.is_some()),
            )
        }) + u32::from(self.container.is_some());
        (done, total)
    }
}

/// The bucket an upload went to. Stored with the upload so cleanup still reaches it after
/// the staging settings change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum StagingTarget {
    /// The local directory `MockStager` copies into.
    Mock,
    R2 {
        endpoint: String,
        bucket: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedAsset {
    pub key: String,
    pub url: String,
    /// `None` for uploads recorded before targets were stored. Cleanup sends those to the
    /// job's current stager, the only place the app knew to look for them.
    #[serde(default)]
    pub target: Option<StagingTarget>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct JobSummary {
    pub id: JobId,
    pub draft_id: Option<DraftId>,
    pub title: String,
    pub caption: String,
    pub location_name: Option<String>,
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

#[cfg(test)]
mod tests {
    use super::*;
    use JobEvent as E;
    use JobState as S;

    /// The lifecycle the spec describes, written out independently of `next_state`.
    const ALLOWED: &[(S, E, S)] = &[
        (S::Queued, E::Claim, S::Rendering),
        (S::Rendering, E::StepDone, S::Staging),
        (S::Staging, E::StepDone, S::Preparing),
        (S::Preparing, E::StepDone, S::AwaitingApproval),
        (S::AwaitingApproval, E::Approve, S::Approved),
        (S::Approved, E::BeginPublish, S::Publishing),
        (S::Publishing, E::Succeed, S::Published),
        (S::NeedsReview, E::Succeed, S::Published),
        (S::Publishing, E::OutcomeUnknown, S::NeedsReview),
        (S::Publishing, E::Recover, S::NeedsReview),
        (S::Rendering, E::Recover, S::Queued),
        (S::Staging, E::Recover, S::Queued),
        (S::Preparing, E::Recover, S::Queued),
        (S::Rendering, E::Fail, S::Failed),
        (S::Staging, E::Fail, S::Failed),
        (S::Preparing, E::Fail, S::Failed),
        (S::Approved, E::Fail, S::Failed),
        (S::Publishing, E::Fail, S::Failed),
        (S::NeedsReview, E::ResolveNotPublished, S::Failed),
        (S::Failed, E::Retry, S::Queued),
        (S::Queued, E::Cancel, S::Cancelled),
        (S::Rendering, E::Cancel, S::Cancelled),
        (S::Staging, E::Cancel, S::Cancelled),
        (S::Preparing, E::Cancel, S::Cancelled),
        (S::AwaitingApproval, E::Cancel, S::Cancelled),
        (S::Approved, E::Cancel, S::Cancelled),
        (S::Failed, E::Cancel, S::Cancelled),
    ];

    #[test]
    fn every_state_event_pair_matches_the_lifecycle() {
        for from in S::ALL {
            for event in E::ALL {
                let expected = ALLOWED
                    .iter()
                    .find(|(f, e, _)| *f == from && *e == event)
                    .map(|(_, _, to)| *to);
                assert_eq!(next_state(from, event), expected, "{from:?} + {event:?}");
                assert_eq!(transition(from, event).ok(), expected);
            }
        }
    }

    #[test]
    fn only_begin_publish_enters_publishing() {
        for from in S::ALL {
            for event in E::ALL {
                if next_state(from, event) == Some(S::Publishing) {
                    assert_eq!((from, event), (S::Approved, E::BeginPublish));
                }
            }
        }
    }

    #[test]
    fn published_and_cancelled_are_final() {
        for event in E::ALL {
            assert_eq!(next_state(S::Published, event), None);
            assert_eq!(next_state(S::Cancelled, event), None);
        }
    }

    #[test]
    fn an_unknown_publish_can_only_be_confirmed_or_disowned_by_the_user() {
        let exits: Vec<_> = E::ALL
            .into_iter()
            .filter_map(|e| next_state(S::NeedsReview, e).map(|to| (e, to)))
            .collect();
        assert_eq!(
            exits,
            vec![
                (E::Succeed, S::Published),
                (E::ResolveNotPublished, S::Failed)
            ]
        );
    }

    #[test]
    fn state_names_round_trip_and_match_serde() {
        for state in S::ALL {
            assert_eq!(S::parse(state.as_str()), Some(state));
            assert_eq!(
                serde_json::to_value(state).unwrap(),
                serde_json::Value::String(state.as_str().to_owned())
            );
        }
    }

    #[test]
    fn staged_assets_recorded_before_targets_still_load() {
        let legacy: StagedAsset =
            serde_json::from_str(r#"{"key":"pictax/1/0-a.jpg","url":"https://cdn/x"}"#).unwrap();
        assert_eq!(legacy.target, None);

        let current = StagedAsset {
            target: Some(StagingTarget::R2 {
                endpoint: "https://acct.r2.cloudflarestorage.com".into(),
                bucket: "pictax".into(),
            }),
            ..legacy
        };
        let json = serde_json::to_string(&current).unwrap();
        assert_eq!(serde_json::from_str::<StagedAsset>(&json).unwrap(), current);
    }

    #[test]
    fn steps_count_items_containers_and_publish() {
        let mut progress = JobProgress::new(3);
        assert_eq!(progress.steps(false), (0, 11));
        progress.items[0].rendered = Some(PathBuf::from("a.jpg"));
        progress.items[1].container = Some(ContainerId("c".into()));
        progress.container = Some(ContainerId("p".into()));
        assert_eq!(progress.steps(false), (3, 11));
        assert_eq!(progress.steps(true), (11, 11));
        assert_eq!(JobProgress::new(1).steps(false), (0, 4));
    }
}
