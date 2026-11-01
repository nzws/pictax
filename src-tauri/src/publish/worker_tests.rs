use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use super::*;
use crate::draft::location::PostLocation;
use crate::draft::repo as draft_repo;
use crate::events::{AppEvent, RecordingSink};
use crate::ids::{DraftId, LocationId, PhotoId};
use crate::publish::ReviewResolution;
use crate::publish::jobs::fixtures::draft_with_photos;
use crate::publish::publisher::{ApiErrorKind, MockPublisher};
use crate::publish::stage::MockStager;
use crate::publish::testing::{FakeRenderer, Fault, FaultyPublisher, FaultyStager, Op, StageFault};

/// Like the live wiring: the Instagram side needs a signed-in account.
#[derive(Debug)]
struct TestBackends {
    stager: Arc<FaultyStager>,
    staging_moved_to: Arc<Mutex<Option<Arc<FaultyStager>>>>,
    publisher: Arc<dyn Publisher>,
    signed_in: Arc<AtomicBool>,
}

impl Backends for TestBackends {
    fn stager(&self, _kind: PublisherKind) -> AppResult<Arc<dyn Stager>> {
        let moved = self.staging_moved_to.lock().unwrap().clone();
        Ok(moved.unwrap_or_else(|| Arc::clone(&self.stager)))
    }

    fn stager_at(&self, target: &StagingTarget) -> AppResult<Arc<dyn Stager>> {
        let moved = self.staging_moved_to.lock().unwrap().clone();
        [Some(Arc::clone(&self.stager)), moved]
            .into_iter()
            .flatten()
            .find(|stager| stager.target == *target)
            .map(|stager| -> Arc<dyn Stager> { stager })
            .ok_or_else(|| AppError::Invalid("no such bucket".into()))
    }

    fn publisher(&self, _kind: PublisherKind) -> AppResult<Arc<dyn Publisher>> {
        if self.signed_in.load(Ordering::SeqCst) {
            Ok(Arc::clone(&self.publisher))
        } else {
            Err(AppError::Invalid(
                "connect Instagram in Settings first".into(),
            ))
        }
    }
}

/// The database, the cache directory and "Instagram" survive app restarts; a `Process`
/// does not.
struct World {
    db: Db,
    events: Arc<RecordingSink>,
    publisher: Arc<FaultyPublisher>,
    stager: Arc<FaultyStager>,
    /// Another bucket the staging settings were changed to.
    staging_moved_to: Arc<Mutex<Option<Arc<FaultyStager>>>>,
    signed_in: Arc<AtomicBool>,
    dir: tempfile::TempDir,
}

/// One app run: its own runtime and worker. Killing it drops every task mid-flight,
/// like quitting the app.
struct Process {
    runtime: Option<tokio::runtime::Runtime>,
    wake: Arc<Notify>,
}

impl Process {
    fn kill(mut self) {
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
}

const PATIENCE: Duration = Duration::from_secs(10);

impl World {
    fn new() -> Self {
        Self::with_stager_latency(Duration::ZERO)
    }

    fn with_stager_latency(latency: Duration) -> Self {
        let dir = tempfile::tempdir().unwrap();
        Self {
            db: Db::open_in_memory().unwrap(),
            events: Arc::new(RecordingSink::default()),
            publisher: Arc::new(FaultyPublisher::new(MockPublisher::new(
                "ig",
                Duration::ZERO,
                1,
            ))),
            stager: Arc::new(FaultyStager::new(MockStager::new(
                dir.path().join("staging"),
                latency,
            ))),
            staging_moved_to: Arc::default(),
            signed_in: Arc::new(AtomicBool::new(true)),
            dir,
        }
    }

    fn start(&self, renderer: &Arc<FakeRenderer>) -> Process {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap();
        let wake = Arc::new(Notify::new());
        let events: Arc<dyn EventSink> = self.events.clone();
        let renderer: Arc<dyn Renderer> = renderer.clone();
        let publisher: Arc<dyn Publisher> = self.publisher.clone();
        let worker = Worker::new(
            self.db.clone(),
            events,
            self.dir.path().join("renders"),
            renderer,
            Arc::new(TestBackends {
                stager: Arc::clone(&self.stager),
                staging_moved_to: Arc::clone(&self.staging_moved_to),
                publisher,
                signed_in: Arc::clone(&self.signed_in),
            }),
            Arc::clone(&wake),
            WorkerConfig {
                poll_interval: Duration::from_millis(1),
                poll_attempts: 50,
                // Long enough that only explicit wake-ups move the queue.
                tick: Duration::from_secs(600),
                ..WorkerConfig::default()
            },
        );
        runtime.spawn(worker.run());
        Process {
            runtime: Some(runtime),
            wake,
        }
    }

    fn enqueue(&self, photos: usize) -> JobId {
        let draft = draft_with_photos(&self.db, photos);
        self.enqueue_draft(draft)
    }

    fn enqueue_draft(&self, draft: DraftId) -> JobId {
        jobs::enqueue(&self.db, self.events.as_ref(), draft)
            .unwrap()
            .id
    }

    /// What a command does: change the row, then wake the worker.
    fn act(&self, process: &Process, id: JobId, event: JobEvent) -> AppResult<JobRow> {
        let result = jobs::act(&self.db, self.events.as_ref(), id, event).map(|_| self.job(id));
        process.wake.notify_one();
        result
    }

    fn job(&self, id: JobId) -> JobRow {
        jobs::load(&self.db.lock(), id).unwrap()
    }

    fn photos(&self, id: JobId) -> Vec<PhotoId> {
        self.job(id)
            .snapshot
            .items
            .iter()
            .map(|item| item.photo_id)
            .collect()
    }

    fn wait_until(&self, id: JobId, what: &str, done: impl Fn(&JobRow) -> bool) -> JobRow {
        let start = Instant::now();
        loop {
            let job = self.job(id);
            if done(&job) {
                return job;
            }
            assert!(
                start.elapsed() < PATIENCE,
                "timed out waiting for {what}; job is {:?} ({:?})",
                job.state,
                job.last_error
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn wait_for(&self, id: JobId, state: JobState) -> JobRow {
        self.wait_until(id, state.as_str(), |job| job.state == state)
    }

    /// Keeps waking the worker, as its periodic tick would, until every upload is gone.
    fn sweep_until_clean(&self, process: &Process) {
        let start = Instant::now();
        while !self.stager.live_keys().is_empty() {
            assert!(
                start.elapsed() < PATIENCE,
                "staged uploads were never deleted"
            );
            process.wake.notify_one();
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn wait_for_cleanup(&self) {
        let start = Instant::now();
        while !self.stager.live_keys().is_empty() {
            assert!(
                start.elapsed() < PATIENCE,
                "staged uploads were not deleted"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }
}

fn count<T>(items: &[T], has: impl Fn(&T) -> bool) -> usize {
    items.iter().filter(|item| has(item)).count()
}

fn rendered(job: &JobRow) -> usize {
    count(&job.progress.items, |item| item.rendered.is_some())
}

fn staged(job: &JobRow) -> usize {
    count(&job.progress.items, |item| item.staged.is_some())
}

fn containers(job: &JobRow) -> usize {
    count(&job.progress.items, |item| item.container.is_some())
}

fn renderer() -> Arc<FakeRenderer> {
    Arc::new(FakeRenderer::default())
}

#[test]
fn prepares_a_carousel_and_stops_before_publishing() {
    let world = World::new();
    let process = world.start(&renderer());
    let id = world.enqueue(3);
    process.wake.notify_one();

    let job = world.wait_for(id, JobState::AwaitingApproval);
    std::thread::sleep(Duration::from_millis(100));

    assert_eq!(world.job(id).state, JobState::AwaitingApproval);
    assert_eq!(world.publisher.calls(Op::Publish), 0);
    assert_eq!(world.publisher.calls(Op::CreateImage), 3);
    assert_eq!(world.publisher.calls(Op::CreateCarousel), 1);
    assert_eq!(world.stager.live_keys().len(), 3);
    let summary = job.summary();
    assert_eq!(summary.rendered_paths.len(), 3);
    assert!(
        summary
            .rendered_paths
            .iter()
            .all(|p| image::open(p).is_ok())
    );
    assert_eq!(summary.steps_done + 1, summary.steps_total);

    let states: Vec<JobState> = world
        .events
        .take()
        .into_iter()
        .filter_map(|event| match event {
            AppEvent::JobChanged { job } if job.id == id => Some(job.state),
            _ => None,
        })
        .fold(Vec::new(), |mut seen, state| {
            if seen.last() != Some(&state) {
                seen.push(state);
            }
            seen
        });
    assert_eq!(
        states,
        [
            JobState::Queued,
            JobState::Rendering,
            JobState::Staging,
            JobState::Preparing,
            JobState::AwaitingApproval
        ]
    );
}

#[test]
fn approval_publishes_exactly_once_and_cleans_up_staging() {
    let world = World::new();
    let process = world.start(&renderer());
    let id = world.enqueue(2);
    process.wake.notify_one();
    world.wait_for(id, JobState::AwaitingApproval);

    world.act(&process, id, JobEvent::Approve).unwrap();
    let job = world.wait_for(id, JobState::Published);
    world.wait_for_cleanup();

    assert_eq!(world.publisher.calls(Op::Publish), 1);
    assert_eq!(world.publisher.published_count(), 1);
    let summary = world.job(id).summary();
    assert!(summary.media_id.is_some());
    assert!(summary.permalink.is_some());
    assert!(job.progress.published_at.is_some());
    assert_eq!(summary.steps_done, summary.steps_total);
    assert!(matches!(
        world.act(&process, id, JobEvent::Cancel),
        Err(AppError::Conflict(_))
    ));
}

#[test]
fn a_single_photo_is_published_without_a_carousel() {
    let world = World::new();
    let process = world.start(&renderer());
    let id = world.enqueue(1);
    process.wake.notify_one();
    world.wait_for(id, JobState::AwaitingApproval);
    world.act(&process, id, JobEvent::Approve).unwrap();
    world.wait_for(id, JobState::Published);

    assert_eq!(world.publisher.calls(Op::CreateImage), 1);
    assert_eq!(world.publisher.calls(Op::CreateCarousel), 0);
    assert_eq!(world.publisher.published_count(), 1);
}

/// Gives the draft a location, the way `set_draft_location` does.
fn locate(world: &World, draft: DraftId, id: &str, name: &str) -> LocationId {
    let location = PostLocation {
        id: LocationId::try_from(id.to_owned()).unwrap(),
        name: name.to_owned(),
    };
    let conn = world.db.lock();
    draft_repo::save_location(&conn, world.events.as_ref(), &location).unwrap();
    draft_repo::set_location(&conn, world.events.as_ref(), draft, Some(&location.id)).unwrap();
    location.id
}

#[test]
fn the_post_carries_the_location_frozen_at_enqueue() {
    for photos in [1, 3] {
        let world = World::new();
        let process = world.start(&renderer());
        let draft = draft_with_photos(&world.db, photos);
        let location = locate(&world, draft, "213385402", "Cafe Aalto");
        let id = world.enqueue_draft(draft);
        assert_eq!(
            world.job(id).summary().location_name.as_deref(),
            Some("Cafe Aalto")
        );
        locate(&world, draft, "42", "Elsewhere");
        process.wake.notify_one();
        world.wait_for(id, JobState::AwaitingApproval);

        assert_eq!(
            world.publisher.posts(),
            [("Harbour #sea".to_owned(), Some(location))],
            "{photos} photos"
        );
    }
}

#[test]
fn a_post_without_a_location_sends_none() {
    let world = World::new();
    let process = world.start(&renderer());
    let id = world.enqueue(2);
    process.wake.notify_one();
    world.wait_for(id, JobState::AwaitingApproval);
    assert_eq!(world.publisher.posts(), [("Harbour #sea".to_owned(), None)]);
}

#[test]
fn approved_jobs_publish_one_at_a_time() {
    let world = World {
        publisher: Arc::new(FaultyPublisher::new(MockPublisher::new(
            "ig",
            Duration::from_millis(30),
            0,
        ))),
        ..World::new()
    };
    let process = world.start(&renderer());
    let ids: Vec<JobId> = (0..3).map(|_| world.enqueue(2)).collect();
    process.wake.notify_one();
    for &id in &ids {
        world.wait_for(id, JobState::AwaitingApproval);
    }
    for &id in &ids {
        world.act(&process, id, JobEvent::Approve).unwrap();
    }
    for &id in &ids {
        world.wait_for(id, JobState::Published);
    }
    assert_eq!(world.publisher.published_count(), 3);
    assert_eq!(world.publisher.max_in_flight(Op::Publish), 1);
}

#[test]
fn a_restart_while_rendering_renders_only_what_is_missing() {
    let world = World::new();
    let id = world.enqueue(3);
    let hung = world.photos(id)[2];
    let first = world.start(&Arc::new(FakeRenderer::hanging_on(hung)));
    world.wait_until(id, "two renders", |job| rendered(job) == 2);
    first.kill();

    let again = renderer();
    let _second = world.start(&again);
    world.wait_for(id, JobState::AwaitingApproval);

    assert_eq!(again.renders(), 1);
    assert_eq!(world.stager.stage_calls(), 3);
    assert_eq!(world.publisher.calls(Op::CreateImage), 3);
    assert_eq!(world.publisher.calls(Op::CreateCarousel), 1);
}

#[test]
fn a_restart_while_staging_uploads_only_what_is_missing() {
    let world = World::new();
    let id = world.enqueue(3);
    world.stager.inject(StageFault::Hang);
    let first = world.start(&renderer());
    world.wait_until(id, "two uploads", |job| {
        job.state == JobState::Staging && staged(job) == 2
    });
    first.kill();

    let again = renderer();
    let _second = world.start(&again);
    world.wait_for(id, JobState::AwaitingApproval);

    assert_eq!(again.renders(), 0);
    assert_eq!(world.stager.stage_calls(), 4);
    assert_eq!(world.stager.live_keys().len(), 3);
    assert_eq!(world.publisher.calls(Op::CreateImage), 3);
}

#[test]
fn a_restart_while_preparing_polls_recorded_containers_instead_of_recreating_them() {
    let world = World::new();
    let id = world.enqueue(3);
    world.publisher.inject(Op::Status, Fault::Hang);
    let first = world.start(&renderer());
    world.wait_until(id, "child containers", |job| containers(job) == 3);
    first.kill();

    let again = renderer();
    let _second = world.start(&again);
    world.wait_for(id, JobState::AwaitingApproval);

    assert_eq!(again.renders(), 0);
    assert_eq!(world.stager.stage_calls(), 3);
    assert_eq!(world.publisher.calls(Op::CreateImage), 3);
    assert_eq!(world.publisher.calls(Op::CreateCarousel), 1);
}

#[test]
fn approval_survives_a_restart_before_the_publish_slot_opens() {
    let world = World::new();
    let first = world.start(&renderer());
    let id = world.enqueue(2);
    first.wake.notify_one();
    world.wait_for(id, JobState::AwaitingApproval);
    first.kill();

    jobs::act(&world.db, world.events.as_ref(), id, JobEvent::Approve).unwrap();
    let second = world.start(&renderer());
    world.wait_for(id, JobState::Published);
    drop(second);

    assert_eq!(world.publisher.calls(Op::Publish), 1);
    assert_eq!(world.publisher.calls(Op::CreateImage), 2);
}

#[test]
fn a_restart_during_publish_needs_review_and_never_republishes() {
    let world = World::new();
    let first = world.start(&renderer());
    let id = world.enqueue(2);
    first.wake.notify_one();
    world.wait_for(id, JobState::AwaitingApproval);
    world.publisher.inject(Op::Publish, Fault::Hang);
    world.act(&first, id, JobEvent::Approve).unwrap();
    world.wait_until(id, "publish request", |_| {
        world.publisher.calls(Op::Publish) == 1
    });
    assert_eq!(world.job(id).state, JobState::Publishing);
    first.kill();

    let second = world.start(&renderer());
    let job = world.wait_for(id, JobState::NeedsReview);
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(world.job(id).state, JobState::NeedsReview);
    assert!(job.last_error.is_some());
    assert_eq!(world.publisher.calls(Op::Publish), 1);
    assert_eq!(world.publisher.published_count(), 0);

    jobs::resolve_review(
        &world.db,
        world.events.as_ref(),
        id,
        ReviewResolution::NotPublished,
    )
    .unwrap();
    world.act(&second, id, JobEvent::Retry).unwrap();
    world.wait_for(id, JobState::AwaitingApproval);
    world.act(&second, id, JobEvent::Approve).unwrap();
    world.wait_for(id, JobState::Published);
    assert_eq!(world.publisher.published_count(), 1);
    assert_eq!(world.publisher.calls(Op::CreateImage), 2);
    assert_eq!(world.publisher.calls(Op::CreateCarousel), 1);
}

#[test]
fn a_restart_after_instagram_published_confirms_instead_of_asking() {
    let world = World::new();
    let first = world.start(&renderer());
    let id = world.enqueue(2);
    first.wake.notify_one();
    world.wait_for(id, JobState::AwaitingApproval);
    world.publisher.inject(Op::Publish, Fault::HangAfterEffect);
    world.act(&first, id, JobEvent::Approve).unwrap();
    world.wait_until(id, "the post to exist", |_| {
        world.publisher.published_count() == 1
    });
    first.kill();

    let _second = world.start(&renderer());
    world.wait_for(id, JobState::Published);
    assert_eq!(world.publisher.calls(Op::Publish), 1);
    world.wait_for_cleanup();
}

#[test]
fn a_publish_timeout_needs_review_unless_instagram_has_the_post() {
    let world = World::new();
    let process = world.start(&renderer());
    let lost = world.enqueue(2);
    let landed = world.enqueue(2);
    process.wake.notify_one();
    world.wait_for(lost, JobState::AwaitingApproval);
    world.wait_for(landed, JobState::AwaitingApproval);

    world.publisher.inject(Op::Publish, Fault::Timeout);
    world.act(&process, lost, JobEvent::Approve).unwrap();
    let job = world.wait_for(lost, JobState::NeedsReview);
    assert!(job.last_error.unwrap().contains("check Instagram"));

    world
        .publisher
        .inject(Op::Publish, Fault::TimeoutAfterEffect);
    world.act(&process, landed, JobEvent::Approve).unwrap();
    world.wait_for(landed, JobState::Published);

    assert_eq!(world.publisher.calls(Op::Publish), 2);
    assert_eq!(world.publisher.published_count(), 1);
}

#[test]
fn a_rejected_publish_fails_and_retry_reuses_the_prepared_containers() {
    let world = World::new();
    let process = world.start(&renderer());
    let id = world.enqueue(3);
    process.wake.notify_one();
    world.wait_for(id, JobState::AwaitingApproval);

    world
        .publisher
        .inject(Op::Publish, Fault::Api(ApiErrorKind::RateLimited));
    world.act(&process, id, JobEvent::Approve).unwrap();
    let failed = world.wait_for(id, JobState::Failed);
    assert!(failed.last_error.unwrap().contains("retry later"));

    world.act(&process, id, JobEvent::Retry).unwrap();
    world.wait_for(id, JobState::AwaitingApproval);
    assert_eq!(world.publisher.calls(Op::CreateImage), 3);
    assert_eq!(world.publisher.calls(Op::CreateCarousel), 1);
    world.act(&process, id, JobEvent::Approve).unwrap();
    let job = world.wait_for(id, JobState::Published);
    assert_eq!(job.attempt_count, 2);
    assert_eq!(world.publisher.published_count(), 1);
}

#[test]
fn retry_resumes_at_the_failed_step() {
    let world = World::new();
    let render = renderer();
    let process = world.start(&render);
    let id = world.enqueue(3);
    world.stager.inject(StageFault::Fail);
    process.wake.notify_one();
    let failed = world.wait_for(id, JobState::Failed);
    assert_eq!(rendered(&failed), 3);
    assert_eq!(staged(&failed), 2);
    assert!(failed.last_error.is_some());

    world.act(&process, id, JobEvent::Retry).unwrap();
    world.wait_for(id, JobState::AwaitingApproval);
    assert_eq!(render.renders(), 3);
    assert_eq!(world.stager.stage_calls(), 4);
}

#[test]
fn a_failed_render_is_retried_alone() {
    let world = World::new();
    let render = renderer();
    let id = world.enqueue(2);
    render.fail_once_on(world.photos(id)[0]);
    let process = world.start(&render);
    world.wait_for(id, JobState::Failed);
    assert_eq!(render.renders(), 1);

    world.act(&process, id, JobEvent::Retry).unwrap();
    world.wait_for(id, JobState::AwaitingApproval);
    assert_eq!(render.renders(), 2);
}

#[test]
fn an_expired_post_fails_on_approval_and_retry_recreates_it() {
    let world = World::new();
    let process = world.start(&renderer());
    let id = world.enqueue(2);
    process.wake.notify_one();
    let ready = world.wait_for(id, JobState::AwaitingApproval);
    world
        .publisher
        .instagram
        .expire(ready.progress.container.as_ref().unwrap());

    world.act(&process, id, JobEvent::Approve).unwrap();
    let failed = world.wait_for(id, JobState::Failed);
    assert!(failed.last_error.unwrap().contains("expired"));
    assert_eq!(world.publisher.calls(Op::Publish), 0);

    world.act(&process, id, JobEvent::Retry).unwrap();
    world.wait_for(id, JobState::AwaitingApproval);
    assert_eq!(world.publisher.calls(Op::CreateImage), 2);
    assert_eq!(world.publisher.calls(Op::CreateCarousel), 2);
    world.act(&process, id, JobEvent::Approve).unwrap();
    world.wait_for(id, JobState::Published);
    assert_eq!(world.publisher.published_count(), 1);
}

#[test]
fn cancelling_a_prepared_job_deletes_its_uploads() {
    let world = World::new();
    let process = world.start(&renderer());
    let id = world.enqueue(2);
    process.wake.notify_one();
    world.wait_for(id, JobState::AwaitingApproval);
    assert_eq!(world.stager.live_keys().len(), 2);

    world.act(&process, id, JobEvent::Cancel).unwrap();
    world.wait_for_cleanup();
    assert_eq!(world.job(id).state, JobState::Cancelled);
    assert_eq!(world.publisher.calls(Op::Publish), 0);
}

#[test]
fn cancelling_mid_upload_leaves_nothing_public() {
    let world = World::with_stager_latency(Duration::from_millis(100));
    let process = world.start(&renderer());
    let id = world.enqueue(3);
    process.wake.notify_one();
    world.wait_for(id, JobState::Staging);

    world.act(&process, id, JobEvent::Cancel).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    world.wait_for_cleanup();
    assert_eq!(world.job(id).state, JobState::Cancelled);
    assert_eq!(world.publisher.calls(Op::CreateImage), 0);
}

#[test]
fn publishing_cannot_be_cancelled() {
    let world = World::new();
    let process = world.start(&renderer());
    let id = world.enqueue(1);
    process.wake.notify_one();
    world.wait_for(id, JobState::AwaitingApproval);
    world.publisher.inject(Op::Publish, Fault::Hang);
    world.act(&process, id, JobEvent::Approve).unwrap();
    world.wait_for(id, JobState::Publishing);

    assert!(matches!(
        world.act(&process, id, JobEvent::Cancel),
        Err(AppError::Conflict(_))
    ));
}

/// Instagram answers 24/2207008 for a container it no longer has. Retry must rebuild the
/// post rather than keep asking about the dead id.
fn retry_rebuilds_after_instagram_loses(
    lose: impl Fn(&FaultyPublisher, &JobRow),
    images_created: usize,
) {
    let world = World::new();
    let process = world.start(&renderer());
    let id = world.enqueue(3);
    process.wake.notify_one();
    let ready = world.wait_for(id, JobState::AwaitingApproval);
    lose(&world.publisher, &ready);

    world.act(&process, id, JobEvent::Approve).unwrap();
    world.wait_for(id, JobState::Failed);
    assert_eq!(world.publisher.calls(Op::Publish), 0);

    world.act(&process, id, JobEvent::Retry).unwrap();
    world.wait_for(id, JobState::AwaitingApproval);
    world.act(&process, id, JobEvent::Approve).unwrap();
    world.wait_for(id, JobState::Published);
    assert_eq!(world.publisher.published_count(), 1);
    assert_eq!(world.publisher.calls(Op::CreateImage), images_created);
    assert_eq!(world.publisher.calls(Op::CreateCarousel), 2);
}

#[test]
fn retry_recreates_a_post_container_instagram_no_longer_has() {
    retry_rebuilds_after_instagram_loses(
        |instagram, ready| {
            instagram
                .instagram
                .forget(ready.progress.container.as_ref().unwrap());
        },
        3,
    );
}

#[test]
fn retry_recreates_a_carousel_item_instagram_no_longer_has() {
    retry_rebuilds_after_instagram_loses(
        |instagram, ready| {
            instagram
                .instagram
                .expire(ready.progress.container.as_ref().unwrap());
            instagram
                .instagram
                .forget(ready.progress.items[1].container.as_ref().unwrap());
        },
        4,
    );
}

#[test]
fn a_failed_delete_is_retried_by_a_later_sweep() {
    let world = World::new();
    let process = world.start(&renderer());
    let id = world.enqueue(2);
    process.wake.notify_one();
    world.wait_for(id, JobState::AwaitingApproval);
    world.stager.fail_deletes(2);

    world.act(&process, id, JobEvent::Cancel).unwrap();
    world.sweep_until_clean(&process);
    assert_eq!(staged(&world.job(id)), 0);
}

#[test]
fn signing_out_does_not_stop_cleanup() {
    let world = World::new();
    let process = world.start(&renderer());
    let id = world.enqueue(2);
    process.wake.notify_one();
    world.wait_for(id, JobState::AwaitingApproval);
    world.signed_in.store(false, Ordering::SeqCst);

    world.act(&process, id, JobEvent::Cancel).unwrap();
    world.sweep_until_clean(&process);
    assert_eq!(staged(&world.job(id)), 0);
}

#[test]
fn uploads_are_deleted_from_the_bucket_they_went_to_after_settings_change() {
    let world = World::new();
    let process = world.start(&renderer());
    let id = world.enqueue(2);
    process.wake.notify_one();
    world.wait_for(id, JobState::AwaitingApproval);
    let elsewhere = Arc::new(FaultyStager::at(
        MockStager::new(world.dir.path().join("other-bucket"), Duration::ZERO),
        StagingTarget::R2 {
            endpoint: "https://other.r2.cloudflarestorage.com".into(),
            bucket: "other".into(),
        },
    ));
    *world.staging_moved_to.lock().unwrap() = Some(elsewhere);

    world.act(&process, id, JobEvent::Cancel).unwrap();
    world.sweep_until_clean(&process);
    assert_eq!(staged(&world.job(id)), 0);
}
