//! The seam between the job worker and Instagram. `InstagramPublisher` talks to the Graph
//! API; `MockPublisher` keeps containers in memory for development and tests.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use super::{BoxFuture, ContainerId, MediaId};
use crate::ids::LocationId;

/// What the post itself carries. It goes on the single image or on the carousel parent;
/// carousel children accept neither field.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PostFields<'a> {
    pub caption: &'a str,
    pub location: Option<&'a LocationId>,
}

/// Where an image container sits in the post.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageRole<'a> {
    /// A child of a carousel.
    CarouselItem,
    /// The whole post when it has a single photo.
    Post(PostFields<'a>),
}

/// `status_code` of a media container.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ContainerStatus {
    InProgress,
    Finished,
    Error(String),
    Expired,
    Published,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Quota {
    pub used: u32,
    pub total: u32,
}

/// Graph API error categories from `docs/instagram-api.md`, error table.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApiErrorKind {
    /// Token expired or revoked (code 190).
    TokenInvalid,
    /// Generic API throttling (codes 4, 17, 32, 613).
    RateLimited,
    /// The account's 24-hour publishing limit (9 / 2207042).
    PublishLimitReached,
    /// Container still processing (9007 / 2207027).
    ContainerNotReady,
    /// Container missing or older than 24 hours (24 / 2207008, 2207020).
    ContainerExpired,
    /// Instagram could not download the staged image (9004 / 2207052).
    MediaFetchFailed,
    /// Server-side hiccup worth retrying (-1, -2, 1, 2 / 2207001, 2207003, 2207032).
    Transient,
    /// Spam or account restriction (2207051, 25 / 2207050). Retrying does not help.
    Blocked,
    /// The post itself is invalid: size, format, ratio, caption, item count.
    InvalidMedia,
    Other,
}

impl ApiErrorKind {
    #[must_use]
    pub const fn classify(code: i64, subcode: Option<i64>) -> Self {
        match (code, subcode) {
            (_, Some(2_207_051 | 2_207_050)) | (25, _) => Self::Blocked,
            (_, Some(2_207_042)) | (9, _) => Self::PublishLimitReached,
            (_, Some(2_207_027)) | (9007, _) => Self::ContainerNotReady,
            (_, Some(2_207_008 | 2_207_020)) | (24, _) => Self::ContainerExpired,
            (_, Some(2_207_052)) | (9004, _) => Self::MediaFetchFailed,
            (_, Some(2_207_001 | 2_207_003 | 2_207_032)) | (-2..=2, _) => Self::Transient,
            (190, _) => Self::TokenInvalid,
            (4 | 17 | 32 | 613, _) => Self::RateLimited,
            (_, Some(2_207_004 | 2_207_005 | 2_207_009 | 2_207_010 | 2_207_023 | 2_207_028))
            | (100 | 36_000..=36_004, _) => Self::InvalidMedia,
            _ => Self::Other,
        }
    }

    /// Whether retrying the job later, unchanged, can succeed.
    #[must_use]
    pub const fn is_retryable(self) -> bool {
        matches!(
            self,
            Self::RateLimited
                | Self::PublishLimitReached
                | Self::ContainerNotReady
                | Self::ContainerExpired
                | Self::MediaFetchFailed
                | Self::Transient
        )
    }

    const fn hint(self) -> &'static str {
        if self.is_retryable() {
            return "retry later";
        }
        match self {
            Self::TokenInvalid => "reconnect Instagram in Settings",
            Self::Blocked => "check the account in the Instagram app",
            Self::InvalidMedia => "fix the post and queue it again",
            _ => "see the message",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiError {
    pub http_status: u16,
    pub code: i64,
    pub subcode: Option<i64>,
    pub message: String,
    pub kind: ApiErrorKind,
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Instagram error {}", self.code)?;
        if let Some(subcode) = self.subcode {
            write!(f, "/{subcode}")?;
        }
        write!(f, ": {} ({})", self.message, self.kind.hint())
    }
}

#[derive(Debug, Clone, thiserror::Error)]
pub enum PublishError {
    #[error("{0}")]
    Api(ApiError),
    /// The request left but no usable answer came back (timeout, dropped connection,
    /// unreadable body). It may have taken effect.
    #[error("no answer from Instagram: {0}")]
    NoAnswer(String),
    /// The request never reached Instagram.
    #[error("could not reach Instagram: {0}")]
    Unreachable(String),
}

impl PublishError {
    /// True when the request may have changed state on Instagram's side. For
    /// `media_publish` this means the post may exist.
    #[must_use]
    pub const fn may_have_taken_effect(&self) -> bool {
        match self {
            Self::Api(err) => err.http_status >= 500,
            Self::NoAnswer(_) => true,
            Self::Unreachable(_) => false,
        }
    }
}

pub type PublishResult<T> = Result<T, PublishError>;

/// Instagram content publishing, one method per Graph API call the worker makes.
pub trait Publisher: Send + Sync + std::fmt::Debug {
    fn create_image_container<'a>(
        &'a self,
        image_url: &'a str,
        role: ImageRole<'a>,
    ) -> BoxFuture<'a, PublishResult<ContainerId>>;

    fn create_carousel_container<'a>(
        &'a self,
        children: &'a [ContainerId],
        post: PostFields<'a>,
    ) -> BoxFuture<'a, PublishResult<ContainerId>>;

    fn container_status<'a>(
        &'a self,
        container: &'a ContainerId,
    ) -> BoxFuture<'a, PublishResult<ContainerStatus>>;

    /// `media_publish`. Only the worker's approved-publish path calls this.
    fn publish<'a>(&'a self, container: &'a ContainerId) -> BoxFuture<'a, PublishResult<MediaId>>;

    fn media_permalink<'a>(
        &'a self,
        media: &'a MediaId,
    ) -> BoxFuture<'a, PublishResult<Option<String>>>;

    fn publishing_quota(&self) -> BoxFuture<'_, PublishResult<Option<Quota>>>;
}

#[derive(Debug)]
struct MockContainer {
    status: ContainerStatus,
    polls_until_finished: u32,
}

#[derive(Debug, Default)]
struct MockState {
    next_id: u64,
    containers: HashMap<String, MockContainer>,
    published: u32,
    /// Caption and location of each post-level container, in creation order.
    posts: Vec<(String, Option<LocationId>)>,
}

/// In-memory Instagram for development. Its state outlives any one worker, the way
/// Instagram's does across app restarts.
#[derive(Debug)]
pub struct MockPublisher {
    id_prefix: String,
    latency: Duration,
    polls_until_finished: u32,
    quota_total: u32,
    state: Mutex<MockState>,
}

impl MockPublisher {
    /// `id_prefix` keeps ids from different app runs apart; `polls_until_finished` is how
    /// many status checks a new container reports `InProgress` before `Finished`.
    #[must_use]
    pub fn new(id_prefix: impl Into<String>, latency: Duration, polls_until_finished: u32) -> Self {
        Self {
            id_prefix: id_prefix.into(),
            latency,
            polls_until_finished,
            quota_total: 50,
            state: Mutex::new(MockState::default()),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, MockState> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    async fn call<T>(
        &self,
        effect: impl FnOnce(&mut MockState) -> PublishResult<T>,
    ) -> PublishResult<T> {
        tokio::time::sleep(self.latency).await;
        effect(&mut self.lock())
    }

    fn create_post(&self, state: &mut MockState, post: PostFields<'_>) -> ContainerId {
        state
            .posts
            .push((post.caption.to_owned(), post.location.cloned()));
        self.create(state)
    }

    /// Caption and location of each post-level container created so far.
    #[must_use]
    fn create(&self, state: &mut MockState) -> ContainerId {
        state.next_id += 1;
        let id = format!("{}-{}", self.id_prefix, state.next_id);
        state.containers.insert(
            id.clone(),
            MockContainer {
                status: ContainerStatus::InProgress,
                polls_until_finished: self.polls_until_finished,
            },
        );
        ContainerId(id)
    }
}

#[cfg(test)]
impl MockPublisher {
    pub fn published_count(&self) -> u32 {
        self.lock().published
    }

    pub fn posts(&self) -> Vec<(String, Option<LocationId>)> {
        self.lock().posts.clone()
    }

    pub fn expire(&self, container: &ContainerId) {
        if let Some(c) = self.lock().containers.get_mut(&container.0) {
            c.status = ContainerStatus::Expired;
        }
    }

    /// Instagram no longer knows the container at all.
    pub fn forget(&self, container: &ContainerId) {
        self.lock().containers.remove(&container.0);
    }
}

fn mock_api_error(kind: ApiErrorKind, message: &str) -> PublishError {
    PublishError::Api(ApiError {
        http_status: 400,
        code: 0,
        subcode: None,
        message: message.into(),
        kind,
    })
}

impl Publisher for MockPublisher {
    fn create_image_container<'a>(
        &'a self,
        _image_url: &'a str,
        role: ImageRole<'a>,
    ) -> BoxFuture<'a, PublishResult<ContainerId>> {
        Box::pin(self.call(move |state| {
            Ok(match role {
                ImageRole::CarouselItem => self.create(state),
                ImageRole::Post(post) => self.create_post(state, post),
            })
        }))
    }

    fn create_carousel_container<'a>(
        &'a self,
        children: &'a [ContainerId],
        post: PostFields<'a>,
    ) -> BoxFuture<'a, PublishResult<ContainerId>> {
        Box::pin(self.call(move |state| {
            let ready = children.iter().all(|child| {
                state
                    .containers
                    .get(&child.0)
                    .is_some_and(|c| c.status == ContainerStatus::Finished)
            });
            if ready {
                Ok(self.create_post(state, post))
            } else {
                Err(mock_api_error(
                    ApiErrorKind::ContainerNotReady,
                    "carousel children must be finished",
                ))
            }
        }))
    }

    fn container_status<'a>(
        &'a self,
        container: &'a ContainerId,
    ) -> BoxFuture<'a, PublishResult<ContainerStatus>> {
        Box::pin(self.call(|state| {
            let Some(c) = state.containers.get_mut(&container.0) else {
                return Err(mock_api_error(
                    ApiErrorKind::ContainerExpired,
                    "container not found",
                ));
            };
            if c.status == ContainerStatus::InProgress {
                if c.polls_until_finished == 0 {
                    c.status = ContainerStatus::Finished;
                } else {
                    c.polls_until_finished -= 1;
                }
            }
            Ok(c.status.clone())
        }))
    }

    fn publish<'a>(&'a self, container: &'a ContainerId) -> BoxFuture<'a, PublishResult<MediaId>> {
        Box::pin(self.call(|state| {
            let c = state.containers.get_mut(&container.0).ok_or_else(|| {
                mock_api_error(ApiErrorKind::ContainerExpired, "unknown container")
            })?;
            if c.status != ContainerStatus::Finished {
                return Err(mock_api_error(
                    ApiErrorKind::ContainerNotReady,
                    "container is not finished",
                ));
            }
            c.status = ContainerStatus::Published;
            state.published += 1;
            Ok(MediaId(format!("{}-media-{}", self.id_prefix, container.0)))
        }))
    }

    fn media_permalink<'a>(
        &'a self,
        media: &'a MediaId,
    ) -> BoxFuture<'a, PublishResult<Option<String>>> {
        Box::pin(self.call(|_| Ok(Some(format!("https://mock.invalid/p/{}", media.0)))))
    }

    fn publishing_quota(&self) -> BoxFuture<'_, PublishResult<Option<Quota>>> {
        Box::pin(self.call(|state| {
            Ok(Some(Quota {
                used: state.published,
                total: self.quota_total,
            }))
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_the_documented_error_codes() {
        let cases = [
            (190, None, ApiErrorKind::TokenInvalid),
            (4, Some(2_207_051), ApiErrorKind::Blocked),
            (4, None, ApiErrorKind::RateLimited),
            (613, None, ApiErrorKind::RateLimited),
            (9, Some(2_207_042), ApiErrorKind::PublishLimitReached),
            (9007, Some(2_207_027), ApiErrorKind::ContainerNotReady),
            (24, Some(2_207_008), ApiErrorKind::ContainerExpired),
            (-2, Some(2_207_020), ApiErrorKind::ContainerExpired),
            (9004, Some(2_207_052), ApiErrorKind::MediaFetchFailed),
            (-2, Some(2_207_003), ApiErrorKind::Transient),
            (-1, Some(2_207_001), ApiErrorKind::Transient),
            (25, Some(2_207_050), ApiErrorKind::Blocked),
            (100, Some(2_207_028), ApiErrorKind::InvalidMedia),
            (36_003, Some(2_207_009), ApiErrorKind::InvalidMedia),
            (12_345, None, ApiErrorKind::Other),
        ];
        for (code, subcode, kind) in cases {
            assert_eq!(
                ApiErrorKind::classify(code, subcode),
                kind,
                "{code}/{subcode:?}"
            );
        }
        assert!(ApiErrorKind::RateLimited.is_retryable());
        assert!(!ApiErrorKind::TokenInvalid.is_retryable());
        assert!(!ApiErrorKind::Blocked.is_retryable());
        assert!(!ApiErrorKind::InvalidMedia.is_retryable());
    }

    #[test]
    fn only_unanswered_or_server_side_failures_may_have_published() {
        let api = |http_status| {
            PublishError::Api(ApiError {
                http_status,
                code: 1,
                subcode: None,
                message: String::new(),
                kind: ApiErrorKind::Transient,
            })
        };
        assert!(PublishError::NoAnswer(String::new()).may_have_taken_effect());
        assert!(api(500).may_have_taken_effect());
        assert!(!api(400).may_have_taken_effect());
        assert!(!PublishError::Unreachable(String::new()).may_have_taken_effect());
    }

    #[tokio::test]
    async fn mock_containers_finish_after_polling_and_publish_once() {
        let mock = MockPublisher::new("t", Duration::ZERO, 1);
        let child = mock
            .create_image_container("https://x/1.jpg", ImageRole::CarouselItem)
            .await
            .unwrap();
        assert_eq!(
            mock.container_status(&child).await.unwrap(),
            ContainerStatus::InProgress
        );
        assert_eq!(
            mock.container_status(&child).await.unwrap(),
            ContainerStatus::Finished
        );
        let parent = mock
            .create_carousel_container(
                std::slice::from_ref(&child),
                PostFields {
                    caption: "hi",
                    location: None,
                },
            )
            .await
            .unwrap();
        assert!(mock.publish(&parent).await.is_err());
        mock.container_status(&parent).await.unwrap();
        mock.container_status(&parent).await.unwrap();
        assert!(mock.publish(&parent).await.is_ok());
        assert!(mock.publish(&parent).await.is_err());
        assert_eq!(mock.published_count(), 1);
    }
}
