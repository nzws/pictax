//! Staging puts rendered JPEGs on public HTTPS URLs that Instagram can fetch.

use std::path::{Path, PathBuf};
use std::time::Duration;

use super::{BoxFuture, StagedAsset};
use crate::error::AppResult;
use crate::ids::JobId;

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

#[cfg(test)]
mod tests {
    use super::*;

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
