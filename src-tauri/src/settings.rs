use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::publish::PublisherKind;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct Settings {
    pub publisher: PublisherKind,
    /// Parallel image renders/uploads per job queue.
    pub render_concurrency: u8,
    /// JPEG quality 1..=100 for exported images.
    pub jpeg_quality: u8,
    /// Long edge of exported images in pixels; Instagram accepts 320..=1440 wide.
    pub export_width: u32,
    /// Remove EXIF (including GPS) from exported JPEGs.
    pub strip_exif: bool,
    /// Max gap between consecutive shots in one automatic group.
    pub group_time_gap_secs: u32,
    /// Max distance between consecutive geotagged shots in one automatic group.
    pub group_distance_m: u32,
    /// Max dHash Hamming distance for consecutive shots to count as similar.
    pub group_hash_distance: u8,
    pub staging: StagingSettings,
    pub instagram: InstagramSettings,
}

/// S3-compatible bucket (e.g. Cloudflare R2) that serves staged JPEGs over public HTTPS.
/// Secrets live in the macOS keychain, not here.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct StagingSettings {
    pub endpoint: String,
    pub bucket: String,
    pub region: String,
    pub access_key_id: String,
    pub public_base_url: String,
}

/// Instagram app identifiers. The client secret and tokens live in the macOS keychain.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct InstagramSettings {
    pub app_id: String,
    pub redirect_uri: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            publisher: PublisherKind::Mock,
            render_concurrency: 3,
            jpeg_quality: 92,
            export_width: 1080,
            strip_exif: true,
            group_time_gap_secs: 90,
            group_distance_m: 150,
            group_hash_distance: 18,
            staging: StagingSettings::default(),
            instagram: InstagramSettings::default(),
        }
    }
}

pub mod commands {
    use tauri::State;

    use super::Settings;
    use crate::error::{AppError, AppResult};
    use crate::state::AppState;

    #[tauri::command]
    pub async fn get_settings(_state: State<'_, AppState>) -> AppResult<Settings> {
        Err(AppError::NotImplemented("get_settings"))
    }

    #[tauri::command]
    pub async fn update_settings(
        _state: State<'_, AppState>,
        _settings: Settings,
    ) -> AppResult<Settings> {
        Err(AppError::NotImplemented("update_settings"))
    }
}
