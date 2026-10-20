//! Production wiring: picks the stager and publisher for a job and builds the worker.

use std::sync::Arc;
use std::time::Duration;

use time::OffsetDateTime;

use super::jobs::read_settings;
use super::publisher::MockPublisher;
use super::render::Renderer;
use super::stage::MockStager;
use super::worker::{Backend, Backends, Worker, WorkerConfig};
use super::{Handle, PublisherKind};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::events::EventSink;
use crate::state::AppPaths;

#[derive(Debug)]
struct LiveBackends {
    mock: Backend,
}

impl Backends for LiveBackends {
    fn get(&self, kind: PublisherKind) -> AppResult<Backend> {
        match kind {
            PublisherKind::Mock => Ok(self.mock.clone()),
            PublisherKind::Instagram => Err(AppError::NotImplemented("publishing to Instagram")),
        }
    }
}

/// The worker the app runs. `renderer` turns snapshot items into JPEGs.
pub fn worker(
    db: &Db,
    paths: &AppPaths,
    events: Arc<dyn EventSink>,
    handle: &Handle,
    renderer: Arc<dyn Renderer>,
) -> AppResult<Worker> {
    let settings = read_settings(&db.lock());
    let run_id = OffsetDateTime::now_utc().unix_timestamp();
    let mock = Backend {
        stager: Arc::new(MockStager::new(
            paths.staging.clone(),
            Duration::from_millis(150),
        )),
        publisher: Arc::new(MockPublisher::new(
            format!("mock{run_id}"),
            Duration::from_millis(150),
            0,
        )),
    };
    let backends = LiveBackends { mock };
    Ok(Worker::new(
        db.clone(),
        events,
        paths.renders.clone(),
        renderer,
        Arc::new(backends),
        handle.notifier(),
        WorkerConfig {
            render_concurrency: usize::from(settings.render_concurrency),
            ..WorkerConfig::default()
        },
    ))
}
