//! Test doubles: a renderer that writes tiny JPEGs, and decorators that count calls and
//! inject faults around the development mocks.

use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use super::publisher::{
    ApiError, ApiErrorKind, ContainerStatus, ImageRole, MockPublisher, PostFields, PublishError,
    PublishResult, Publisher, Quota,
};
use super::render::Renderer;
use super::stage::{MockStager, Stager};
use super::{BoxFuture, ContainerId, MediaId, SnapshotItem, StagedAsset, StagingTarget};
use crate::edit::Aspect;
use crate::error::{AppError, AppResult};
use crate::ids::PhotoId;

/// Writes a tiny solid JPEG per item. Can fail once or block forever on a chosen photo.
#[derive(Debug, Default)]
pub struct FakeRenderer {
    renders: AtomicUsize,
    fail_on: Mutex<Option<PhotoId>>,
    hang_on: Option<PhotoId>,
}

impl FakeRenderer {
    pub fn hanging_on(photo: PhotoId) -> Self {
        Self {
            hang_on: Some(photo),
            ..Self::default()
        }
    }

    pub fn fail_once_on(&self, photo: PhotoId) {
        *self.fail_on.lock().unwrap() = Some(photo);
    }

    /// Successful renders.
    pub fn renders(&self) -> usize {
        self.renders.load(Ordering::SeqCst)
    }
}

impl Renderer for FakeRenderer {
    fn render(&self, item: &SnapshotItem, _aspect: Aspect, out: &Path) -> AppResult<()> {
        if self.hang_on == Some(item.photo_id) {
            loop {
                std::thread::park();
            }
        }
        if self
            .fail_on
            .lock()
            .unwrap()
            .take_if(|p| *p == item.photo_id)
            .is_some()
        {
            return Err(AppError::Invalid("injected render failure".into()));
        }
        let shade = u8::try_from(item.photo_id.0 % 200).unwrap();
        image::RgbImage::from_pixel(8, 10, image::Rgb([shade, 80, 160])).save(out)?;
        self.renders.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Op {
    CreateImage,
    CreateCarousel,
    Status,
    Publish,
    Permalink,
    Quota,
}

/// What the next call of an operation suffers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fault {
    Api(ApiErrorKind),
    /// Never returns, like a process killed mid-request.
    Hang,
    /// Takes effect on Instagram, then never returns.
    HangAfterEffect,
    /// Times out before taking effect.
    Timeout,
    /// Takes effect on Instagram, then times out.
    TimeoutAfterEffect,
}

#[derive(Debug, Default)]
struct Ledger {
    calls: HashMap<Op, usize>,
    in_flight: HashMap<Op, usize>,
    max_in_flight: HashMap<Op, usize>,
    faults: HashMap<Op, VecDeque<Fault>>,
}

/// Counts calls and injects faults around a `MockPublisher`, which plays Instagram.
#[derive(Debug)]
pub struct FaultyPublisher {
    pub instagram: Arc<MockPublisher>,
    ledger: Mutex<Ledger>,
}

impl FaultyPublisher {
    pub fn new(instagram: MockPublisher) -> Self {
        Self {
            instagram: Arc::new(instagram),
            ledger: Mutex::default(),
        }
    }

    pub fn inject(&self, op: Op, fault: Fault) {
        self.ledger
            .lock()
            .unwrap()
            .faults
            .entry(op)
            .or_default()
            .push_back(fault);
    }

    pub fn calls(&self, op: Op) -> usize {
        self.ledger
            .lock()
            .unwrap()
            .calls
            .get(&op)
            .copied()
            .unwrap_or(0)
    }

    /// The most calls of `op` that ever ran at the same time.
    pub fn max_in_flight(&self, op: Op) -> usize {
        self.ledger
            .lock()
            .unwrap()
            .max_in_flight
            .get(&op)
            .copied()
            .unwrap_or(0)
    }

    pub fn published_count(&self) -> u32 {
        self.instagram.published_count()
    }

    pub fn posts(&self) -> Vec<(String, Option<crate::ids::LocationId>)> {
        self.instagram.posts()
    }

    fn begin(&self, op: Op) -> Option<Fault> {
        let mut ledger = self.ledger.lock().unwrap();
        *ledger.calls.entry(op).or_default() += 1;
        let running = {
            let n = ledger.in_flight.entry(op).or_default();
            *n += 1;
            *n
        };
        let max = ledger.max_in_flight.entry(op).or_default();
        *max = (*max).max(running);
        ledger.faults.get_mut(&op).and_then(VecDeque::pop_front)
    }

    fn end(&self, op: Op) {
        if let Some(n) = self.ledger.lock().unwrap().in_flight.get_mut(&op) {
            *n -= 1;
        }
    }

    fn wrap<'a, T: Send + 'a>(
        &'a self,
        op: Op,
        call: BoxFuture<'a, PublishResult<T>>,
    ) -> BoxFuture<'a, PublishResult<T>> {
        Box::pin(async move {
            let timeout = || PublishError::NoAnswer("injected timeout".into());
            let result = match self.begin(op) {
                None => call.await,
                Some(Fault::Api(kind)) => Err(PublishError::Api(ApiError {
                    http_status: 400,
                    code: 0,
                    subcode: None,
                    message: "injected failure".into(),
                    kind,
                })),
                Some(Fault::Timeout) => Err(timeout()),
                Some(Fault::Hang) => std::future::pending().await,
                Some(Fault::HangAfterEffect) => {
                    let _ = call.await;
                    std::future::pending().await
                }
                Some(Fault::TimeoutAfterEffect) => {
                    let _ = call.await;
                    Err(timeout())
                }
            };
            self.end(op);
            result
        })
    }
}

impl Publisher for FaultyPublisher {
    fn create_image_container<'a>(
        &'a self,
        image_url: &'a str,
        role: ImageRole<'a>,
    ) -> BoxFuture<'a, PublishResult<ContainerId>> {
        self.wrap(
            Op::CreateImage,
            self.instagram.create_image_container(image_url, role),
        )
    }

    fn create_carousel_container<'a>(
        &'a self,
        children: &'a [ContainerId],
        post: PostFields<'a>,
    ) -> BoxFuture<'a, PublishResult<ContainerId>> {
        self.wrap(
            Op::CreateCarousel,
            self.instagram.create_carousel_container(children, post),
        )
    }

    fn container_status<'a>(
        &'a self,
        container: &'a ContainerId,
    ) -> BoxFuture<'a, PublishResult<ContainerStatus>> {
        self.wrap(Op::Status, self.instagram.container_status(container))
    }

    fn publish<'a>(&'a self, container: &'a ContainerId) -> BoxFuture<'a, PublishResult<MediaId>> {
        self.wrap(Op::Publish, self.instagram.publish(container))
    }

    fn media_permalink<'a>(
        &'a self,
        media: &'a MediaId,
    ) -> BoxFuture<'a, PublishResult<Option<String>>> {
        self.wrap(Op::Permalink, self.instagram.media_permalink(media))
    }

    fn publishing_quota(&self) -> BoxFuture<'_, PublishResult<Option<Quota>>> {
        self.wrap(Op::Quota, self.instagram.publishing_quota())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StageFault {
    Fail,
    Hang,
}

/// Counts uploads and injects faults around a `MockStager`, which plays the bucket.
#[derive(Debug)]
pub struct FaultyStager {
    pub bucket: MockStager,
    /// What uploads record as their destination.
    pub target: StagingTarget,
    stage_calls: AtomicUsize,
    faults: Mutex<VecDeque<StageFault>>,
    failing_deletes: AtomicUsize,
}

impl FaultyStager {
    pub fn new(bucket: MockStager) -> Self {
        Self::at(bucket, StagingTarget::Mock)
    }

    pub fn at(bucket: MockStager, target: StagingTarget) -> Self {
        Self {
            bucket,
            target,
            stage_calls: AtomicUsize::new(0),
            faults: Mutex::default(),
            failing_deletes: AtomicUsize::new(0),
        }
    }

    /// The next `n` deletes fail and leave their object in place.
    pub fn fail_deletes(&self, n: usize) {
        self.failing_deletes.store(n, Ordering::SeqCst);
    }

    pub fn inject(&self, fault: StageFault) {
        self.faults.lock().unwrap().push_back(fault);
    }

    pub fn stage_calls(&self) -> usize {
        self.stage_calls.load(Ordering::SeqCst)
    }

    pub fn live_keys(&self) -> Vec<String> {
        self.bucket.live_keys()
    }
}

impl Stager for FaultyStager {
    fn stage<'a>(&'a self, local: &'a Path, key: &'a str) -> BoxFuture<'a, AppResult<StagedAsset>> {
        Box::pin(async move {
            self.stage_calls.fetch_add(1, Ordering::SeqCst);
            let fault = self.faults.lock().unwrap().pop_front();
            match fault {
                None => {
                    let asset = self.bucket.stage(local, key).await?;
                    Ok(StagedAsset {
                        target: Some(self.target.clone()),
                        ..asset
                    })
                }
                Some(StageFault::Fail) => Err(AppError::Publish("injected staging failure".into())),
                Some(StageFault::Hang) => std::future::pending().await,
            }
        })
    }

    fn delete<'a>(&'a self, asset: &'a StagedAsset) -> BoxFuture<'a, AppResult<()>> {
        let fail = self
            .failing_deletes
            .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
            .is_ok();
        if fail {
            return Box::pin(async { Err(AppError::Publish("injected delete failure".into())) });
        }
        self.bucket.delete(asset)
    }
}
