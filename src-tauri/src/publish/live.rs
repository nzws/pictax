//! Production wiring: picks the stager and publisher for a job from the current settings
//! and keychain, and builds the worker.

use std::sync::Arc;
use std::time::Duration;

use time::OffsetDateTime;

use super::instagram::{self, Endpoints, InstagramPublisher};
use super::publisher::{MockPublisher, Publisher};
use super::render::Renderer;
use super::secrets::{SecretKind, SecretStore, Slot, load_token};
use super::stage::{MockStager, R2Stager, Stager};
use super::worker::{Backends, Worker, WorkerConfig};
use super::{Handle, PublisherKind, StagingTarget};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::events::EventSink;
use crate::settings::StagingSettings;
use crate::state::AppPaths;

#[derive(Debug)]
struct LiveBackends {
    db: Db,
    secrets: Arc<dyn SecretStore>,
    http: reqwest::Client,
    mock_stager: Arc<dyn Stager>,
    mock_publisher: Arc<dyn Publisher>,
}

impl LiveBackends {
    /// An R2 stager from the current staging settings after `point` adjusts them. The
    /// access key comes from settings and the secret from the keychain.
    fn r2(&self, point: impl FnOnce(&mut StagingSettings)) -> AppResult<Arc<dyn Stager>> {
        let mut staging = crate::settings::load(&self.db.lock())?.staging;
        point(&mut staging);
        let secret = self
            .secrets
            .get(Slot::Entered(SecretKind::StagingSecretAccessKey))?
            .ok_or_else(|| {
                AppError::Invalid("set the staging secret access key in Settings first".into())
            })?;
        Ok(Arc::new(R2Stager::new(&staging, secret.expose())?))
    }
}

impl Backends for LiveBackends {
    fn stager(&self, kind: PublisherKind) -> AppResult<Arc<dyn Stager>> {
        match kind {
            PublisherKind::Mock => Ok(Arc::clone(&self.mock_stager)),
            PublisherKind::Instagram => self.r2(|_| {}),
        }
    }

    fn stager_at(&self, target: &StagingTarget) -> AppResult<Arc<dyn Stager>> {
        match target {
            StagingTarget::Mock => Ok(Arc::clone(&self.mock_stager)),
            StagingTarget::R2 { endpoint, bucket } => self.r2(|staging| {
                staging.endpoint.clone_from(endpoint);
                staging.bucket.clone_from(bucket);
            }),
        }
    }

    fn publisher(&self, kind: PublisherKind) -> AppResult<Arc<dyn Publisher>> {
        match kind {
            PublisherKind::Mock => Ok(Arc::clone(&self.mock_publisher)),
            PublisherKind::Instagram => {
                let token = load_token(self.secrets.as_ref())?.ok_or_else(|| {
                    AppError::Invalid("connect Instagram in Settings first".into())
                })?;
                if token.expires_at <= OffsetDateTime::now_utc() {
                    return Err(AppError::Invalid(
                        "the Instagram sign-in expired; reconnect in Settings".into(),
                    ));
                }
                Ok(Arc::new(InstagramPublisher::new(
                    self.http.clone(),
                    &Endpoints::default(),
                    &token,
                )))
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
    let settings = crate::settings::load(&db.lock())?;
    let run_id = OffsetDateTime::now_utc().unix_timestamp();
    let backends = LiveBackends {
        db: db.clone(),
        secrets,
        http: instagram::http_client()?,
        mock_stager: Arc::new(MockStager::new(
            paths.staging.clone(),
            Duration::from_millis(150),
        )),
        mock_publisher: Arc::new(MockPublisher::new(
            format!("mock{run_id}"),
            Duration::from_millis(150),
            0,
        )),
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::publish::secrets::memory::MemoryStore;
    use crate::settings::Settings;

    #[test]
    fn staging_is_reachable_without_an_instagram_sign_in() {
        let db = Db::open_in_memory().unwrap();
        crate::settings::save(
            &db.lock(),
            Settings {
                staging: StagingSettings {
                    endpoint: "https://acct.r2.cloudflarestorage.com".into(),
                    bucket: "pictax".into(),
                    region: String::new(),
                    access_key_id: "AKID".into(),
                    public_base_url: "https://cdn.example.com".into(),
                },
                ..Settings::default()
            },
        )
        .unwrap();
        let secrets = MemoryStore::default();
        secrets
            .set(Slot::Entered(SecretKind::StagingSecretAccessKey), "secret")
            .unwrap();
        let backends = LiveBackends {
            db,
            secrets: Arc::new(secrets),
            http: instagram::http_client().unwrap(),
            mock_stager: Arc::new(MockStager::new("unused".into(), Duration::ZERO)),
            mock_publisher: Arc::new(MockPublisher::new("unused", Duration::ZERO, 0)),
        };

        assert!(backends.stager(PublisherKind::Instagram).is_ok());
        assert!(matches!(
            backends.publisher(PublisherKind::Instagram),
            Err(AppError::Invalid(_))
        ));
    }
}
