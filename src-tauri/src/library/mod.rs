use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::db::text_enum_sql;
use crate::ids::{GroupId, PhotoId, RootId};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum PhotoFormat {
    Jpeg,
    Heic,
    Png,
    Tiff,
    Raw,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ImportState {
    Pending,
    Ready,
    Unsupported,
    Missing,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum PickStatus {
    Unreviewed,
    Picked,
    Rejected,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LibraryRoot {
    pub id: RootId,
    pub path: String,
    pub added_at: String,
    pub photo_count: u32,
}

/// Row shape for grids and lists. Paths are absolute filesystem paths; the frontend turns
/// them into asset URLs.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PhotoSummary {
    pub id: PhotoId,
    pub root_id: RootId,
    pub file_name: String,
    pub format: PhotoFormat,
    pub import_state: ImportState,
    pub shot_at: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub has_gps: bool,
    pub status: PickStatus,
    pub rating: u8,
    pub group_id: Option<GroupId>,
    pub thumb_path: Option<String>,
    pub score: Option<f64>,
    pub edited: bool,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PhotoDetail {
    pub summary: PhotoSummary,
    pub source_path: String,
    pub file_size: u64,
    pub import_error: Option<String>,
    pub camera: Option<String>,
    pub lens: Option<String>,
    pub focal_length_mm: Option<f64>,
    pub aperture: Option<f64>,
    pub exposure_time: Option<String>,
    pub iso: Option<u32>,
    pub gps_lat: Option<f64>,
    pub gps_lon: Option<f64>,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PhotoFilter {
    #[ts(optional)]
    pub root_id: Option<RootId>,
    #[ts(optional)]
    pub group_id: Option<GroupId>,
    /// `YYYY-MM-DD` in the camera's local time.
    #[ts(optional)]
    pub day: Option<String>,
    #[ts(optional)]
    pub status: Option<PickStatus>,
    /// Only photos still to deal with: not hidden, and not in a group (or, ungrouped, not
    /// itself) that went into a publish job other than a cancelled one.
    #[ts(optional)]
    pub unhandled: Option<bool>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportProgress {
    pub root_id: RootId,
    pub discovered: u32,
    pub processed: u32,
    pub failed: u32,
    pub done: bool,
    /// Set when the import could not run at all, as when the folder is unavailable. The
    /// root's photos are left as they were.
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DaySummary {
    pub day: String,
    pub photo_count: u32,
}

text_enum_sql!(PhotoFormat {
    Jpeg => "jpeg",
    Heic => "heic",
    Png => "png",
    Tiff => "tiff",
    Raw => "raw",
    Unknown => "unknown",
});

text_enum_sql!(ImportState {
    Pending => "pending",
    Ready => "ready",
    Unsupported => "unsupported",
    Missing => "missing",
    Failed => "failed",
});

text_enum_sql!(PickStatus {
    Unreviewed => "unreviewed",
    Picked => "picked",
    Rejected => "rejected",
});

pub mod commands;
pub mod exif;
pub mod features;
pub mod import;
pub mod repo;
pub mod scan;
pub mod thumbs;
