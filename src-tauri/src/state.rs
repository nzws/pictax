use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::db::Db;
use crate::error::AppResult;
use crate::events::EventSink;
use crate::library::import::ImportTracker;

/// On-disk locations the app owns. Source photos are never written; everything the app
/// generates lives under `cache`.
#[derive(Debug, Clone)]
pub struct AppPaths {
    pub cache: PathBuf,
    pub thumbs: PathBuf,
    pub previews: PathBuf,
    pub renders: PathBuf,
    pub staging: PathBuf,
}

impl AppPaths {
    pub fn create(cache: &Path) -> AppResult<Self> {
        let paths = Self {
            cache: cache.to_path_buf(),
            thumbs: cache.join("thumbs"),
            previews: cache.join("previews"),
            renders: cache.join("renders"),
            staging: cache.join("mock-staging"),
        };
        for dir in [
            &paths.thumbs,
            &paths.previews,
            &paths.renders,
            &paths.staging,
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
    pub imports: ImportTracker,
}
