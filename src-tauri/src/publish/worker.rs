//! The background queue. It renders, stages and prepares queued jobs concurrently, and
//! publishes approved jobs strictly one at a time. Every step records its outputs in
//! `JobProgress` before moving on and skips work already recorded, so a restart at any
//! point converges without repeating renders, uploads or containers.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::{Notify, Semaphore};
use tokio::task::JoinSet;

use super::jobs::{self, JobRow};
use super::publisher::{
    ApiErrorKind, ContainerStatus, ImageRole, PostFields, PublishError, PublishResult, Publisher,
};
use super::render::Renderer;
use super::stage::{Stager, staging_key};
use super::{
    ContainerId, ItemProgress, JobEvent, JobProgress, JobState, MediaId, PublisherKind,
    StagedAsset, StagingTarget, next_state,
};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::events::EventSink;
use crate::ids::JobId;

/// Resolves the staging bucket and Instagram account for a job's publisher kind each time
/// they are needed, so new settings and tokens apply without restarting the worker.
pub trait Backends: Send + Sync + std::fmt::Debug {
    /// Where new uploads go. Never needs the Instagram sign-in, so uploads can be deleted
    /// after a logout.
    fn stager(&self, kind: PublisherKind) -> AppResult<Arc<dyn Stager>>;
    /// Reaches the bucket an earlier upload went to, whatever the settings say now.
    fn stager_at(&self, target: &StagingTarget) -> AppResult<Arc<dyn Stager>>;
    fn publisher(&self, kind: PublisherKind) -> AppResult<Arc<dyn Publisher>>;
}

#[derive(Debug, Clone)]
pub struct WorkerConfig {
    /// Jobs rendering, staging or preparing at once.
    pub job_concurrency: usize,
    /// Renders running at once across all jobs.
    pub render_concurrency: usize,
    /// Uploads and container creations in flight at once across all jobs.
    pub upload_concurrency: usize,
    /// Delay between container status checks. Meta suggests at most one per minute.
    pub poll_interval: Duration,
    pub poll_attempts: u32,
    /// Fallback wake-up when nothing notifies the worker.
    pub tick: Duration,
}

impl Default for WorkerConfig {
    fn default() -> Self {
        Self {
            job_concurrency: 3,
            render_concurrency: 3,
            upload_concurrency: 4,
            poll_interval: Duration::from_secs(15),
            poll_attempts: 20,
            tick: Duration::from_secs(30),
        }
    }
}

const ALREADY_PUBLISHED: &str =
    "Instagram reports this post as already published; cancel the job instead of retrying";

/// Why a step stopped.
enum Stop {
    /// The job left the state this task was driving (the user cancelled it). Nothing to
    /// record.
    Superseded,
    Failed(String),
}

impl From<AppError> for Stop {
    fn from(err: AppError) -> Self {
        match err {
            AppError::Conflict(_) => Self::Superseded,
            other => Self::Failed(other.to_string()),
        }
    }
}

impl From<PublishError> for Stop {
    fn from(err: PublishError) -> Self {
        Self::Failed(err.to_string())
    }
}

type Step<T = ()> = Result<T, Stop>;

#[derive(Debug, Clone)]
pub struct Worker {
    inner: Arc<Inner>,
}

#[derive(Debug)]
struct Inner {
    db: Db,
    events: Arc<dyn EventSink>,
    renders_dir: PathBuf,
    renderer: Arc<dyn Renderer>,
    backends: Arc<dyn Backends>,
    wake: Arc<Notify>,
    config: WorkerConfig,
    job_slots: Arc<Semaphore>,
    publish_slot: Arc<Semaphore>,
    cleanup_slot: Arc<Semaphore>,
    renders: Arc<Semaphore>,
    uploads: Arc<Semaphore>,
}

/// What to do with a container recorded by an earlier run.
#[derive(PartialEq, Eq)]
enum Reuse {
    Keep,
    Recreate,
}

/// Instagram answers a container it no longer has (24 / 2207008) with an error, not a
/// status, so that error means the same as `EXPIRED`.
fn reuse(status: PublishResult<ContainerStatus>) -> Step<Reuse> {
    match status {
        Ok(ContainerStatus::InProgress | ContainerStatus::Finished) => Ok(Reuse::Keep),
        Ok(ContainerStatus::Expired | ContainerStatus::Error(_)) => Ok(Reuse::Recreate),
        Err(PublishError::Api(err)) if err.kind == ApiErrorKind::ContainerExpired => {
            Ok(Reuse::Recreate)
        }
        Ok(ContainerStatus::Published) => Err(Stop::Failed(ALREADY_PUBLISHED.into())),
        Err(err) => Err(err.into()),
    }
}

/// True when Instagram (or our own record of its answer) says the post exists.
async fn instagram_confirms(job: &JobRow, publisher: &dyn Publisher) -> bool {
    if job.progress.media_id.is_some() {
        return true;
    }
    let Some(container) = &job.progress.container else {
        return false;
    };
    matches!(
        publisher.container_status(container).await,
        Ok(ContainerStatus::Published)
    )
}

fn recover_all(conn: &rusqlite::Connection) -> Vec<JobRow> {
    let mut recovered = Vec::new();
    for state in JobState::ALL {
        let Some(next) = next_state(state, JobEvent::Recover) else {
            continue;
        };
        let note = (next == JobState::NeedsReview).then(|| {
            "the app stopped while publishing; check Instagram before resolving".to_owned()
        });
        let ids = jobs::ids_in(conn, state).unwrap_or_else(|err| {
            tracing::warn!(%err, "could not list jobs to recover");
            Vec::new()
        });
        for id in ids {
            match jobs::advance(conn, id, JobEvent::Recover, note.clone(), |_| {}) {
                Ok(job) => recovered.push(job),
                Err(err) => tracing::warn!(job = %id, %err, "could not recover job"),
            }
        }
    }
    recovered
}

impl Worker {
    #[must_use]
    pub fn new(
        db: Db,
        events: Arc<dyn EventSink>,
        renders_dir: PathBuf,
        renderer: Arc<dyn Renderer>,
        backends: Arc<dyn Backends>,
        wake: Arc<Notify>,
        config: WorkerConfig,
    ) -> Self {
        let slots = |n: usize| Arc::new(Semaphore::new(n.max(1)));
        Self {
            inner: Arc::new(Inner {
                job_slots: slots(config.job_concurrency),
                publish_slot: slots(1),
                cleanup_slot: slots(1),
                renders: slots(config.render_concurrency),
                uploads: slots(config.upload_concurrency),
                db,
                events,
                renders_dir,
                renderer,
                backends,
                wake,
                config,
            }),
        }
    }

    /// Recovers jobs a previous run left in flight, then serves the queue forever.
    pub async fn run(self) {
        self.recover();
        self.reconcile_reviews().await;
        loop {
            self.dispatch();
            tokio::select! {
                () = self.inner.wake.notified() => {}
                () = tokio::time::sleep(self.inner.config.tick) => {}
            }
        }
    }

    fn emit(&self, job: &JobRow) {
        jobs::emit(self.inner.events.as_ref(), job);
    }

    fn advance(
        &self,
        id: JobId,
        event: JobEvent,
        error: Option<String>,
        edit: impl FnOnce(&mut JobProgress),
    ) -> AppResult<JobRow> {
        let job = jobs::advance(&self.inner.db.lock(), id, event, error, edit)?;
        self.emit(&job);
        Ok(job)
    }

    fn save(&self, job: &JobRow) -> AppResult<JobRow> {
        let saved = jobs::save_progress(&self.inner.db.lock(), job.id, job.state, &job.progress)?;
        self.emit(&saved);
        Ok(saved)
    }

    fn fail(&self, id: JobId, message: String) {
        tracing::warn!(job = %id, %message, "publish job failed");
        if let Err(err) = self.advance(id, JobEvent::Fail, Some(message), |_| {}) {
            tracing::debug!(job = %id, %err, "job moved on before its failure was recorded");
        }
    }

    /// Startup only: whatever `transition` says `Recover` means for each state. Steps
    /// before publishing go back to the queue; an interrupted publish needs review.
    fn recover(&self) {
        let recovered = recover_all(&self.inner.db.lock());
        for job in &recovered {
            self.emit(job);
        }
    }

    /// Confirms jobs under review that Instagram reports as published. Never publishes.
    async fn reconcile_reviews(&self) {
        let ids = jobs::ids_in(&self.inner.db.lock(), JobState::NeedsReview).unwrap_or_default();
        for id in ids {
            let Ok(job) = jobs::load(&self.inner.db.lock(), id) else {
                continue;
            };
            let confirmed = match self.inner.backends.publisher(job.publisher) {
                Ok(publisher) => instagram_confirms(&job, publisher.as_ref()).await,
                Err(_) => job.progress.media_id.is_some(),
            };
            if confirmed {
                let result = self.advance(id, JobEvent::Succeed, None, |progress| {
                    progress.published_at.get_or_insert_with(jobs::now);
                });
                if let Err(err) = result {
                    tracing::warn!(job = %id, %err, "could not confirm reviewed job");
                }
            }
        }
    }

    fn dispatch(&self) {
        while let Ok(permit) = Arc::clone(&self.inner.job_slots).try_acquire_owned() {
            match self.claim_next() {
                Ok(Some(job)) => {
                    let worker = self.clone();
                    tokio::spawn(async move {
                        worker.prepare(job).await;
                        drop(permit);
                        worker.inner.wake.notify_one();
                    });
                }
                Ok(None) => break,
                Err(err) => {
                    tracing::warn!(%err, "could not claim a queued job");
                    break;
                }
            }
        }
        if let Ok(permit) = Arc::clone(&self.inner.publish_slot).try_acquire_owned() {
            let next = jobs::ids_in(&self.inner.db.lock(), JobState::Approved)
                .map(|ids| ids.into_iter().next());
            if let Ok(Some(id)) = next {
                let worker = self.clone();
                tokio::spawn(async move {
                    if let Err(Stop::Failed(message)) = worker.publish(id).await {
                        worker.fail(id, message);
                    }
                    drop(permit);
                    worker.inner.wake.notify_one();
                });
            }
        }
        if let Ok(permit) = Arc::clone(&self.inner.cleanup_slot).try_acquire_owned() {
            let ids = jobs::ids_with_staged_leftovers(&self.inner.db.lock()).unwrap_or_default();
            if !ids.is_empty() {
                let worker = self.clone();
                tokio::spawn(async move {
                    let mut released = false;
                    for id in ids {
                        released |= worker.release_staging(id).await;
                    }
                    drop(permit);
                    // Leftovers recorded while this pass ran wait for the next pass. A pass
                    // that deleted nothing waits for the tick instead of spinning.
                    if released {
                        worker.inner.wake.notify_one();
                    }
                });
            }
        }
    }

    fn claim_next(&self) -> AppResult<Option<JobRow>> {
        let conn = self.inner.db.lock();
        let Some(id) = jobs::ids_in(&conn, JobState::Queued)?.into_iter().next() else {
            return Ok(None);
        };
        let job = jobs::advance(&conn, id, JobEvent::Claim, None, |_| {})?;
        drop(conn);
        self.emit(&job);
        Ok(Some(job))
    }

    async fn prepare(&self, job: JobRow) {
        let id = job.id;
        if let Err(Stop::Failed(message)) = self.drive(job).await {
            self.fail(id, message);
        }
    }

    /// Runs the preparation steps from wherever the job is until it awaits approval.
    async fn drive(&self, mut job: JobRow) -> Step {
        loop {
            match job.state {
                JobState::Rendering => self.render_all(&mut job).await?,
                JobState::Staging => {
                    let stager = self.inner.backends.stager(job.publisher)?;
                    self.stage_all(&mut job, &stager).await?;
                }
                JobState::Preparing => {
                    let publisher = self.inner.backends.publisher(job.publisher)?;
                    self.prepare_containers(&mut job, &publisher).await?;
                }
                _ => return Ok(()),
            }
            job = self.advance(job.id, JobEvent::StepDone, None, |_| {})?;
        }
    }

    /// Records each finished item as soon as it lands, so a crash keeps every success.
    /// Returns the first failure after all items settle.
    async fn collect<T: Send + 'static>(
        &self,
        job: &mut JobRow,
        tasks: &mut JoinSet<(usize, AppResult<T>)>,
        record: impl Fn(&mut ItemProgress, T),
    ) -> Step {
        let mut first_error = None;
        while let Some(joined) = tasks.join_next().await {
            let (index, result) = joined.map_err(|err| Stop::Failed(err.to_string()))?;
            match result {
                Ok(value) => {
                    if let Some(item) = job.progress.items.get_mut(index) {
                        record(item, value);
                    }
                    *job = self.save(job)?;
                }
                Err(err) => {
                    first_error.get_or_insert_with(|| format!("photo {}: {err}", index + 1));
                }
            }
        }
        first_error.map_or(Ok(()), |message| Err(Stop::Failed(message)))
    }

    async fn render_all(&self, job: &mut JobRow) -> Step {
        let dir = self.inner.renders_dir.join(format!("job-{}", job.id));
        tokio::fs::create_dir_all(&dir)
            .await
            .map_err(AppError::from)?;
        let mut tasks = JoinSet::new();
        let pending = job
            .snapshot
            .items
            .iter()
            .zip(&job.progress.items)
            .enumerate();
        for (index, (item, progress)) in pending {
            if progress.rendered.as_deref().is_some_and(Path::exists) {
                continue;
            }
            let renderer = Arc::clone(&self.inner.renderer);
            let permits = Arc::clone(&self.inner.renders);
            let item = item.clone();
            let aspect = job.snapshot.aspect;
            let out = dir.join(format!("{index}.jpg"));
            tasks.spawn(async move {
                let Ok(_permit) = permits.acquire_owned().await else {
                    return (index, Err(AppError::Publish("worker shut down".into())));
                };
                let outcome = tokio::task::spawn_blocking(move || {
                    let partial = out.with_extension("partial.jpg");
                    renderer.render(&item, aspect, &partial)?;
                    std::fs::rename(&partial, &out)?;
                    Ok::<_, AppError>(out)
                })
                .await
                .unwrap_or_else(|err| Err(AppError::Publish(format!("render task: {err}"))));
                (index, outcome)
            });
        }
        self.collect(job, &mut tasks, |item, path| item.rendered = Some(path))
            .await
    }

    async fn stage_all(&self, job: &mut JobRow, stager: &Arc<dyn Stager>) -> Step {
        let mut tasks = JoinSet::new();
        for (index, item) in job.progress.items.iter().enumerate() {
            if item.staged.is_some() {
                continue;
            }
            let Some(local) = item.rendered.clone() else {
                return Err(Stop::Failed(format!("photo {} has no render", index + 1)));
            };
            let stager = Arc::clone(stager);
            let permits = Arc::clone(&self.inner.uploads);
            let job_id = job.id;
            tasks.spawn(async move {
                let Ok(_permit) = permits.acquire_owned().await else {
                    return (index, Err(AppError::Publish("worker shut down".into())));
                };
                let key = tokio::task::spawn_blocking({
                    let local = local.clone();
                    move || staging_key(job_id, index, &local)
                })
                .await
                .unwrap_or_else(|err| Err(AppError::Publish(format!("hash task: {err}"))));
                let outcome = match key {
                    Ok(key) => stager.stage(&local, &key).await,
                    Err(err) => Err(err),
                };
                (index, outcome)
            });
        }
        let result = self
            .collect(job, &mut tasks, |item, asset| item.staged = Some(asset))
            .await;
        if matches!(result, Err(Stop::Superseded)) {
            self.record_late_uploads(job, &mut tasks).await;
        }
        result
    }

    /// The job was cancelled mid-upload, so uploads that landed afterwards were never
    /// recorded. Lets them settle and records them on the job, where cleanup finds them.
    async fn record_late_uploads(
        &self,
        job: &JobRow,
        tasks: &mut JoinSet<(usize, AppResult<StagedAsset>)>,
    ) {
        let mut late: Vec<(usize, StagedAsset)> = job
            .progress
            .items
            .iter()
            .enumerate()
            .filter_map(|(index, item)| item.staged.clone().map(|asset| (index, asset)))
            .collect();
        while let Some(joined) = tasks.join_next().await {
            if let Ok((index, Ok(asset))) = joined {
                late.push((index, asset));
            }
        }
        let recorded = self.edit_staged(job.id, |items| {
            for (index, asset) in late {
                if let Some(item) = items.get_mut(index) {
                    item.staged.get_or_insert(asset);
                }
            }
        });
        match recorded {
            Ok(saved) => {
                self.emit(&saved);
                self.inner.wake.notify_one();
            }
            Err(err) => tracing::warn!(job = %job.id, %err, "could not record late uploads"),
        }
    }

    /// Changes the staged entries of the job as stored now, whatever its state, in one
    /// read-modify-write, so cleanup and late uploads never overwrite each other.
    fn edit_staged(&self, id: JobId, edit: impl FnOnce(&mut [ItemProgress])) -> AppResult<JobRow> {
        let conn = self.inner.db.lock();
        let mut job = jobs::load(&conn, id)?;
        edit(&mut job.progress.items);
        let saved = jobs::save_progress(&conn, id, job.state, &job.progress);
        drop(conn);
        saved
    }

    async fn prepare_containers(&self, job: &mut JobRow, publisher: &Arc<dyn Publisher>) -> Step {
        self.drop_stale_containers(job, publisher.as_ref()).await?;
        let caption = job.snapshot.caption.clone();
        let location = job.snapshot.location.as_ref().map(|l| l.id.clone());
        let post = PostFields {
            caption: &caption,
            location: location.as_ref(),
        };
        let children = if job.snapshot.is_carousel() {
            Some(self.create_children(job, publisher).await?)
        } else {
            None
        };
        if job.progress.container.is_none() {
            let container = if let Some(children) = &children {
                publisher.create_carousel_container(children, post).await?
            } else {
                let url = job
                    .progress
                    .items
                    .first()
                    .and_then(|item| item.staged.as_ref())
                    .map(|asset| asset.url.clone())
                    .ok_or_else(|| Stop::Failed("the photo was not uploaded".into()))?;
                publisher
                    .create_image_container(&url, ImageRole::Post(post))
                    .await?
            };
            job.progress.container = Some(container);
            *job = self.save(job)?;
        }
        let container = job
            .progress
            .container
            .clone()
            .into_iter()
            .collect::<Vec<_>>();
        self.wait_finished(publisher.as_ref(), &container).await
    }

    /// Forgets containers Instagram can no longer publish. A carousel parent built on a
    /// recreated child is stale too.
    async fn drop_stale_containers(&self, job: &mut JobRow, publisher: &dyn Publisher) -> Step {
        let parent_stale = match job.progress.container.clone() {
            Some(parent) => reuse(publisher.container_status(&parent).await)? == Reuse::Recreate,
            None => false,
        };
        let mut changed = parent_stale;
        if parent_stale {
            job.progress.container = None;
        }
        for item in &mut job.progress.items {
            if let Some(child) = item.container.clone()
                && reuse(publisher.container_status(&child).await)? == Reuse::Recreate
            {
                item.container = None;
                job.progress.container = None;
                changed = true;
            }
        }
        if changed {
            *job = self.save(job)?;
        }
        Ok(())
    }

    async fn create_children(
        &self,
        job: &mut JobRow,
        publisher: &Arc<dyn Publisher>,
    ) -> Step<Vec<ContainerId>> {
        let mut tasks = JoinSet::new();
        for (index, item) in job.progress.items.iter().enumerate() {
            if item.container.is_some() {
                continue;
            }
            let Some(asset) = item.staged.clone() else {
                return Err(Stop::Failed(format!(
                    "photo {} was not uploaded",
                    index + 1
                )));
            };
            let publisher = Arc::clone(publisher);
            let permits = Arc::clone(&self.inner.uploads);
            tasks.spawn(async move {
                let Ok(_permit) = permits.acquire_owned().await else {
                    return (index, Err(AppError::Publish("worker shut down".into())));
                };
                let created = publisher
                    .create_image_container(&asset.url, ImageRole::CarouselItem)
                    .await
                    .map_err(|err| AppError::Publish(err.to_string()));
                (index, created)
            });
        }
        self.collect(job, &mut tasks, |item, container| {
            item.container = Some(container);
        })
        .await?;
        let children: Vec<ContainerId> = job
            .progress
            .items
            .iter()
            .filter_map(|item| item.container.clone())
            .collect();
        self.wait_finished(publisher.as_ref(), &children).await?;
        Ok(children)
    }

    async fn wait_finished(&self, publisher: &dyn Publisher, containers: &[ContainerId]) -> Step {
        let mut pending: Vec<&ContainerId> = containers.iter().collect();
        for round in 0..self.inner.config.poll_attempts.max(1) {
            if round > 0 {
                tokio::time::sleep(self.inner.config.poll_interval).await;
            }
            let mut still = Vec::new();
            for container in pending {
                match publisher.container_status(container).await? {
                    ContainerStatus::Finished => {}
                    ContainerStatus::InProgress => still.push(container),
                    ContainerStatus::Error(message) => {
                        return Err(Stop::Failed(format!(
                            "Instagram could not process an image: {message}"
                        )));
                    }
                    ContainerStatus::Expired => {
                        return Err(Stop::Failed(
                            "a prepared image expired on Instagram; retry to prepare it again"
                                .into(),
                        ));
                    }
                    ContainerStatus::Published => {
                        return Err(Stop::Failed(ALREADY_PUBLISHED.into()));
                    }
                }
            }
            if still.is_empty() {
                return Ok(());
            }
            pending = still;
        }
        Err(Stop::Failed(
            "Instagram is still processing the images; retry later".into(),
        ))
    }

    /// The approved-publish path, the only caller of `media_publish`. `Publishing` is
    /// persisted before the request leaves; an answer that may hide a published post is
    /// checked against the container status and otherwise left for the user to review.
    async fn publish(&self, id: JobId) -> Step {
        let job = jobs::load(&self.inner.db.lock(), id)?;
        if job.state != JobState::Approved {
            return Ok(());
        }
        let publisher = self.inner.backends.publisher(job.publisher)?;
        let publisher = publisher.as_ref();
        let container = job
            .progress
            .container
            .clone()
            .ok_or_else(|| Stop::Failed("the post was not prepared; retry".into()))?;
        match publisher.publishing_quota().await {
            Ok(Some(quota)) if quota.used >= quota.total => {
                return Err(Stop::Failed(format!(
                    "Instagram's publishing limit is used up ({}/{} in 24 hours); retry later",
                    quota.used, quota.total
                )));
            }
            Ok(_) => {}
            Err(err) => tracing::warn!(job = %id, %err, "could not read the publishing quota"),
        }
        match publisher.container_status(&container).await? {
            ContainerStatus::Finished => {}
            ContainerStatus::Published => return Err(Stop::Failed(ALREADY_PUBLISHED.into())),
            ContainerStatus::InProgress => {
                return Err(Stop::Failed(
                    "Instagram is still processing the post; retry".into(),
                ));
            }
            ContainerStatus::Expired | ContainerStatus::Error(_) => {
                return Err(Stop::Failed(
                    "the prepared post expired on Instagram; retry to prepare it again".into(),
                ));
            }
        }
        let job = self.advance(id, JobEvent::BeginPublish, None, |_| {})?;
        let outcome = publisher.publish(&container).await;
        self.settle_publish(job, publisher, outcome).await
    }

    /// Records what `media_publish` did. Only an answer proving nothing was published
    /// returns `Failed`. If recording fails, the job stays `Publishing`, which the next
    /// start turns into `NeedsReview` and reconciles, so a published post is never marked
    /// retryable.
    async fn settle_publish(
        &self,
        mut job: JobRow,
        publisher: &dyn Publisher,
        outcome: Result<MediaId, PublishError>,
    ) -> Step {
        let id = job.id;
        let recorded = match outcome {
            Ok(media) => {
                job.progress.media_id = Some(media.clone());
                if let Err(err) = self.save(&job) {
                    tracing::warn!(job = %id, %err, "could not record the media id");
                }
                let permalink = publisher
                    .media_permalink(&media)
                    .await
                    .unwrap_or_else(|err| {
                        tracing::warn!(job = %id, %err, "could not read the permalink");
                        None
                    });
                self.advance(id, JobEvent::Succeed, None, |progress| {
                    progress.media_id = Some(media);
                    progress.permalink = permalink;
                    progress.published_at = Some(jobs::now());
                })
            }
            Err(err) if instagram_confirms(&job, publisher).await => {
                tracing::info!(job = %id, %err, "publish answer lost but Instagram has the post");
                self.advance(id, JobEvent::Succeed, None, |progress| {
                    progress.published_at.get_or_insert_with(jobs::now);
                })
            }
            Err(err) if err.may_have_taken_effect() => self.advance(
                id,
                JobEvent::OutcomeUnknown,
                Some(format!("{err}; check Instagram before resolving")),
                |_| {},
            ),
            Err(err) => return Err(err.into()),
        };
        if let Err(err) = recorded {
            tracing::error!(job = %id, %err, "could not record the publish outcome");
        }
        Ok(())
    }

    /// Deletes the public copies of a finished or cancelled job. An entry is forgotten
    /// only once its object is gone; the rest stay recorded for the next pass. Returns
    /// whether anything was deleted.
    async fn release_staging(&self, id: JobId) -> bool {
        let Ok(job) = jobs::load(&self.inner.db.lock(), id) else {
            return false;
        };
        let mut gone = Vec::new();
        for (index, item) in job.progress.items.iter().enumerate() {
            let Some(asset) = &item.staged else {
                continue;
            };
            let stager = match &asset.target {
                Some(target) => self.inner.backends.stager_at(target),
                None => self.inner.backends.stager(job.publisher),
            };
            let deleted = match stager {
                Ok(stager) => stager.delete(asset).await,
                Err(err) => Err(err),
            };
            match deleted {
                Ok(()) => gone.push((index, asset.key.clone())),
                Err(err) => {
                    tracing::warn!(job = %id, key = %asset.key, %err, "could not delete staged upload");
                }
            }
        }
        if gone.is_empty() {
            return false;
        }
        let forgotten = self.edit_staged(id, |items| {
            for (index, key) in &gone {
                if let Some(item) = items.get_mut(*index)
                    && item.staged.as_ref().is_some_and(|asset| asset.key == *key)
                {
                    item.staged = None;
                }
            }
        });
        match forgotten {
            Ok(saved) => self.emit(&saved),
            Err(err) => tracing::warn!(job = %id, %err, "could not record staging cleanup"),
        }
        true
    }
}

#[cfg(test)]
#[path = "worker_tests.rs"]
mod tests;
