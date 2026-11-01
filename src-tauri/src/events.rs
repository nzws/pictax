use serde::Serialize;
use ts_rs::TS;

use crate::ids::PhotoId;
use crate::library::ImportProgress;
use crate::publish::JobSummary;

/// Name of the single Tauri event channel all backend notifications travel on.
pub const CHANNEL: &str = "app-event";

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase", tag = "type")]
#[ts(export)]
pub enum AppEvent {
    #[serde(rename_all = "camelCase")]
    ImportProgress {
        progress: ImportProgress,
    },
    #[serde(rename_all = "camelCase")]
    PhotosChanged {
        photo_ids: Vec<PhotoId>,
    },
    GroupsChanged,
    DraftsChanged,
    LocationsChanged,
    #[serde(rename_all = "camelCase")]
    JobChanged {
        job: Box<JobSummary>,
    },
}

/// Seam between domain code and Tauri so workers can be tested without a window.
pub trait EventSink: Send + Sync + std::fmt::Debug {
    fn emit(&self, event: AppEvent);
}

/// Collects events in memory; used by tests and headless runs.
#[cfg(test)]
#[derive(Debug, Default)]
pub struct RecordingSink {
    events: std::sync::Mutex<Vec<AppEvent>>,
}

#[cfg(test)]
impl RecordingSink {
    pub fn take(&self) -> Vec<AppEvent> {
        std::mem::take(
            &mut *self
                .events
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner),
        )
    }
}

#[cfg(test)]
impl EventSink for RecordingSink {
    fn emit(&self, event: AppEvent) {
        self.events
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push(event);
    }
}
