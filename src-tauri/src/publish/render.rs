use std::path::Path;

use super::SnapshotItem;
use crate::edit::Aspect;
use crate::error::{AppError, AppResult};

/// Turns one snapshot item into the JPEG Instagram receives. Blocking; the worker calls
/// it on the blocking pool. Must write `out` completely or fail.
pub trait Renderer: Send + Sync + std::fmt::Debug {
    fn render(&self, item: &SnapshotItem, aspect: Aspect, out: &Path) -> AppResult<()>;
}

/// Placeholder until the editor's export pipeline is wired in. Jobs fail at `Rendering`
/// with a clear message instead of publishing an unedited image.
#[derive(Debug)]
pub struct MissingRenderer;

impl Renderer for MissingRenderer {
    fn render(&self, _item: &SnapshotItem, _aspect: Aspect, _out: &Path) -> AppResult<()> {
        Err(AppError::NotImplemented("rendering for publish"))
    }
}
