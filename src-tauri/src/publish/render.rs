use std::path::Path;

use super::SnapshotItem;
use crate::db::Db;
use crate::edit::Aspect;
use crate::edit::render::{self, RenderOptions};
use crate::error::AppResult;

/// Turns one snapshot item into the JPEG Instagram receives. Blocking; the worker calls
/// it on the blocking pool. Must write `out` completely or fail.
pub trait Renderer: Send + Sync + std::fmt::Debug {
    fn render(&self, item: &SnapshotItem, aspect: Aspect, out: &Path) -> AppResult<()>;
}

/// Renders with the editor's pipeline at the export width and JPEG quality from the
/// current settings, so the posted image matches the editor preview.
#[derive(Debug)]
pub struct EditRenderer {
    pub db: Db,
}

impl Renderer for EditRenderer {
    fn render(&self, item: &SnapshotItem, aspect: Aspect, out: &Path) -> AppResult<()> {
        let settings = crate::settings::load(&self.db.lock())?;
        let opts = RenderOptions {
            output_width: settings.export_width,
        };
        let image = render::render(
            Path::new(&item.source_path),
            &item.recipe,
            Some(aspect),
            &opts,
        )?;
        render::write_jpeg(&image, settings.jpeg_quality, out)
    }
}
