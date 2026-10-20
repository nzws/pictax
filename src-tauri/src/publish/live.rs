//! Production wiring: picks the stager and publisher for a job from the current settings
//! and keychain, and builds the worker.

use std::sync::Arc;
use std::time::Duration;

use time::OffsetDateTime;

use super::instagram::{self, Endpoints, InstagramPublisher};
use super::jobs::read_settings;
use super::publisher::MockPublisher;
use super::render::Renderer;
use super::secrets::{SecretKind, SecretStore, Slot, load_token};
use super::stage::{MockStager, R2Stager};
use super::worker::{Backend, Backends, Worker, WorkerConfig};
use super::{Handle, PublisherKind};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::events::EventSink;
use crate::state::AppPaths;

#[derive(Debug)]
struct LiveBackends {
    db: Db,
    secrets: Arc<dyn SecretStore>,
    http: reqwest::Client,
    mock: Backend,
}

impl Backends for LiveBackends {
    fn get(&self, kind: PublisherKind) -> AppResult<Backend> {
        match kind {
            PublisherKind::Mock => Ok(self.mock.clone()),
            PublisherKind::Instagram => {
                let settings = read_settings(&self.db.lock());
                let staging_secret = self
                    .secrets
                    .get(Slot::Entered(SecretKind::StagingSecretAccessKey))?
                    .ok_or_else(|| {
                        AppError::Invalid(
                            "set the staging secret access key in Settings first".into(),
                        )
                    })?;
                let stager = R2Stager::new(&settings.staging, staging_secret.expose())?;
                let token = load_token(self.secrets.as_ref())?.ok_or_else(|| {
                    AppError::Invalid("connect Instagram in Settings first".into())
                })?;
                if token.expires_at <= OffsetDateTime::now_utc() {
                    return Err(AppError::Invalid(
                        "the Instagram sign-in expired; reconnect in Settings".into(),
                    ));
                }
                Ok(Backend {
                    stager: Arc::new(stager),
                    publisher: Arc::new(InstagramPublisher::new(
                        self.http.clone(),
                        &Endpoints::default(),
                        &token,
                    )),
                })
            }
        }
    }
}

/// The worker the app runs. `renderer` turns snapshot items into JPEGs.
pub fn worker(
    db: &Db,
    paths: &AppPaths,
    events: Arc<dyn EventSink>,
    handle: &Handle,
    secrets: Arc<dyn SecretStore>,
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
    let backends = LiveBackends {
        db: db.clone(),
        secrets,
        http: instagram::http_client()?,
        mock,
    };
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
