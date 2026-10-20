use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::db::Db;
use crate::error::AppResult;
use crate::events::EventSink;

/// On-disk locations the app owns. Source photos are never written; everything the app
/// generates lives under `cache_dir`.
#[derive(Debug, Clone)]
pub struct AppPaths {
    pub cache_dir: PathBuf,
    pub thumbs_dir: PathBuf,
    pub previews_dir: PathBuf,
    pub renders_dir: PathBuf,
    pub staging_dir: PathBuf,
}

impl AppPaths {
    pub fn create(cache_dir: &Path) -> AppResult<Self> {
        let paths = Self {
            cache_dir: cache_dir.to_path_buf(),
            thumbs_dir: cache_dir.join("thumbs"),
            previews_dir: cache_dir.join("previews"),
            renders_dir: cache_dir.join("renders"),
            staging_dir: cache_dir.join("mock-staging"),
        };
        for dir in [
            &paths.thumbs_dir,
            &paths.previews_dir,
            &paths.renders_dir,
            &paths.staging_dir,
        ] {
            std::fs::create_dir_all(dir)?;
        }
        Ok(paths)
    }
}

#[derive(Debug, Clone)]
pub struct AppState {
    pub db: Db,
    pub paths: AppPaths,
    pub events: Arc<dyn EventSink>,
}
