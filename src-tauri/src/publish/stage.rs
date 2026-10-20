//! Staging puts rendered JPEGs on public HTTPS URLs that Instagram can fetch.

use std::path::{Path, PathBuf};
use std::time::Duration;

use aws_sdk_s3::config::{
    BehaviorVersion, Credentials, Region, RequestChecksumCalculation, ResponseChecksumValidation,
    timeout::TimeoutConfig,
};
use aws_sdk_s3::primitives::ByteStream;

use super::{BoxFuture, StagedAsset, StagingTarget};
use crate::error::{AppError, AppResult};
use crate::ids::JobId;
use crate::settings::StagingSettings;

pub trait Stager: Send + Sync + std::fmt::Debug {
    /// Uploads `local` under `key`. Uploading the same key twice overwrites, so a retried
    /// upload converges on one object.
    fn stage<'a>(&'a self, local: &'a Path, key: &'a str) -> BoxFuture<'a, AppResult<StagedAsset>>;
    /// Succeeds when the object is already gone.
    fn delete<'a>(&'a self, asset: &'a StagedAsset) -> BoxFuture<'a, AppResult<()>>;
}

/// `pictax/<job>/<index>-<blake3>.jpg`: stable across retries of the same render.
pub fn staging_key(job: JobId, index: usize, local: &Path) -> AppResult<String> {
    let mut hasher = blake3::Hasher::new();
    hasher.update_reader(std::fs::File::open(local)?)?;
    Ok(format!(
        "pictax/{job}/{index}-{}.jpg",
        hasher.finalize().to_hex()
    ))
}

/// Copies files into a local directory and hands out unreachable URLs. Used with
/// `MockPublisher`, which never fetches them.
#[derive(Debug)]
pub struct MockStager {
    dir: PathBuf,
    latency: Duration,
}

impl MockStager {
    #[must_use]
    pub const fn new(dir: PathBuf, latency: Duration) -> Self {
        Self { dir, latency }
    }
}

#[cfg(test)]
impl MockStager {
    /// Keys whose copies are still on disk.
    pub fn live_keys(&self) -> Vec<String> {
        let mut keys: Vec<String> = walkdir::WalkDir::new(&self.dir)
            .into_iter()
            .filter_map(Result::ok)
            .filter(|entry| entry.file_type().is_file())
            .filter_map(|entry| {
                entry
                    .path()
                    .strip_prefix(&self.dir)
                    .ok()
                    .map(|p| p.to_string_lossy().into_owned())
            })
            .collect();
        keys.sort();
        keys
    }
}

impl Stager for MockStager {
    fn stage<'a>(&'a self, local: &'a Path, key: &'a str) -> BoxFuture<'a, AppResult<StagedAsset>> {
        Box::pin(async move {
            tokio::time::sleep(self.latency).await;
            let target = self.dir.join(key);
            if let Some(parent) = target.parent() {
                tokio::fs::create_dir_all(parent).await?;
            }
            tokio::fs::copy(local, &target).await?;
            Ok(StagedAsset {
                key: key.to_owned(),
                url: format!("https://mock.invalid/{key}"),
                target: Some(StagingTarget::Mock),
            })
        })
    }

    fn delete<'a>(&'a self, asset: &'a StagedAsset) -> BoxFuture<'a, AppResult<()>> {
        Box::pin(async move {
            match tokio::fs::remove_file(self.dir.join(&asset.key)).await {
                Err(err) if err.kind() != std::io::ErrorKind::NotFound => Err(err.into()),
                _ => Ok(()),
            }
        })
    }
}

/// S3-compatible bucket (Cloudflare R2) behind a public base URL.
#[derive(Debug)]
pub struct R2Stager {
    client: aws_sdk_s3::Client,
    endpoint: String,
    bucket: String,
    public_base_url: String,
}

impl R2Stager {
    pub fn new(settings: &StagingSettings, secret_access_key: &str) -> AppResult<Self> {
        let required = [
            ("endpoint", &settings.endpoint),
            ("bucket", &settings.bucket),
            ("access key id", &settings.access_key_id),
            ("public base URL", &settings.public_base_url),
        ];
        if let Some((name, _)) = required.iter().find(|(_, value)| value.trim().is_empty()) {
            return Err(AppError::Invalid(format!("staging {name} is not set")));
        }
        if !settings.public_base_url.starts_with("https://") {
            return Err(AppError::Invalid(
                "staging public base URL must start with https://".into(),
            ));
        }
        if secret_access_key.is_empty() {
            return Err(AppError::Invalid(
                "staging secret access key is not set".into(),
            ));
        }
        let region = if settings.region.trim().is_empty() {
            "auto".to_owned()
        } else {
            settings.region.trim().to_owned()
        };
        let config = aws_sdk_s3::Config::builder()
            .behavior_version(BehaviorVersion::latest())
            .endpoint_url(settings.endpoint.trim())
            .region(Region::new(region))
            .force_path_style(true)
            .credentials_provider(Credentials::new(
                settings.access_key_id.trim(),
                secret_access_key,
                None,
                None,
                "pictax-settings",
            ))
            // R2 rejects the SDK's default flexible checksums on some operations.
            .request_checksum_calculation(RequestChecksumCalculation::WhenRequired)
            .response_checksum_validation(ResponseChecksumValidation::WhenRequired)
            .timeout_config(
                TimeoutConfig::builder()
                    .connect_timeout(Duration::from_secs(15))
                    .operation_timeout(Duration::from_secs(120))
                    .build(),
            )
            .build();
        Ok(Self {
            client: aws_sdk_s3::Client::from_conf(config),
            endpoint: settings.endpoint.trim().to_owned(),
            bucket: settings.bucket.trim().to_owned(),
            public_base_url: settings.public_base_url.trim_end_matches('/').to_owned(),
        })
    }
}

fn s3_error(action: &str, err: impl std::error::Error) -> AppError {
    AppError::Publish(format!(
        "staging {action} failed: {}",
        aws_sdk_s3::error::DisplayErrorContext(err)
    ))
}

impl Stager for R2Stager {
    fn stage<'a>(&'a self, local: &'a Path, key: &'a str) -> BoxFuture<'a, AppResult<StagedAsset>> {
        Box::pin(async move {
            let body = ByteStream::from_path(local)
                .await
                .map_err(|err| s3_error("read", err))?;
            self.client
                .put_object()
                .bucket(&self.bucket)
                .key(key)
                .content_type("image/jpeg")
                .body(body)
                .send()
                .await
                .map_err(|err| s3_error("upload", err))?;
            Ok(StagedAsset {
                key: key.to_owned(),
                url: format!("{}/{key}", self.public_base_url),
                target: Some(StagingTarget::R2 {
                    endpoint: self.endpoint.clone(),
                    bucket: self.bucket.clone(),
                }),
            })
        })
    }

    fn delete<'a>(&'a self, asset: &'a StagedAsset) -> BoxFuture<'a, AppResult<()>> {
        Box::pin(async move {
            self.client
                .delete_object()
                .bucket(&self.bucket)
                .key(&asset.key)
                .send()
                .await
                .map_err(|err| s3_error("delete", err))?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> StagingSettings {
        StagingSettings {
            endpoint: "https://acct.r2.cloudflarestorage.com".into(),
            bucket: "pictax".into(),
            region: String::new(),
            access_key_id: "AKID".into(),
            public_base_url: "https://cdn.example.com/".into(),
        }
    }

    #[test]
    fn keys_depend_only_on_job_index_and_content() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.jpg");
        let b = dir.path().join("b.jpg");
        std::fs::write(&a, b"same").unwrap();
        std::fs::write(&b, b"same").unwrap();
        let key = staging_key(JobId(7), 2, &a).unwrap();
        assert!(key.starts_with("pictax/7/2-"), "{key}");
        assert_eq!(Path::new(&key).extension(), Some("jpg".as_ref()));
        assert_eq!(key, staging_key(JobId(7), 2, &b).unwrap());
        std::fs::write(&b, b"different").unwrap();
        assert_ne!(key, staging_key(JobId(7), 2, &b).unwrap());
    }

    #[test]
    fn r2_stager_requires_complete_https_settings() {
        assert!(R2Stager::new(&settings(), "secret").is_ok());
        assert!(R2Stager::new(&settings(), "").is_err());
        let mut missing = settings();
        missing.bucket = " ".into();
        assert!(R2Stager::new(&missing, "secret").is_err());
        let mut plain = settings();
        plain.public_base_url = "http://cdn.example.com".into();
        assert!(R2Stager::new(&plain, "secret").is_err());
    }

    #[tokio::test]
    async fn mock_stager_copies_and_deletes() {
        let dir = tempfile::tempdir().unwrap();
        let local = dir.path().join("r.jpg");
        std::fs::write(&local, b"jpeg").unwrap();
        let stager = MockStager::new(dir.path().join("staging"), Duration::ZERO);
        let asset = stager.stage(&local, "pictax/1/0-abc.jpg").await.unwrap();
        assert_eq!(asset.url, "https://mock.invalid/pictax/1/0-abc.jpg");
        assert!(dir.path().join("staging/pictax/1/0-abc.jpg").exists());
        assert_eq!(stager.live_keys(), ["pictax/1/0-abc.jpg"]);
        stager.delete(&asset).await.unwrap();
        stager.delete(&asset).await.unwrap();
        assert_eq!(stager.live_keys(), Vec::<String>::new());
        assert!(!dir.path().join("staging/pictax/1/0-abc.jpg").exists());
    }
}
