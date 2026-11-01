use std::fmt::Display;
use std::ops::RangeInclusive;

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::error::{AppError, AppResult};
use crate::publish::PublisherKind;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct Settings {
    pub publisher: PublisherKind,
    /// Parallel image renders/uploads per job queue.
    pub render_concurrency: u8,
    /// JPEG quality 50..=100 for exported images.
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
    /// Whether the first-launch guide has been finished or skipped.
    pub onboarding_completed: bool,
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

/// Meta app identifiers for Unified login. The app secret and tokens live in the macOS
/// keychain.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct InstagramSettings {
    /// The Meta (Facebook) app id, sent as `client_id`.
    pub app_id: String,
    /// The login configuration id shown under "API setup with Unified login".
    pub config_id: String,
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
            onboarding_completed: false,
        }
    }
}

/// Inclusive ranges accepted by `Settings::validate`.
const RENDER_CONCURRENCY: RangeInclusive<u8> = 1..=8;
const JPEG_QUALITY: RangeInclusive<u8> = 50..=100;
const EXPORT_WIDTH: RangeInclusive<u32> = 320..=1440;
const GROUP_TIME_GAP_SECS: RangeInclusive<u32> = 1..=86_400;
const GROUP_DISTANCE_M: RangeInclusive<u32> = 1..=100_000;
const GROUP_HASH_DISTANCE: RangeInclusive<u8> = 0..=64;

const SETTINGS_KEY: &str = "settings";

impl Settings {
    pub fn validate(&self) -> AppResult<()> {
        check(
            "renderConcurrency",
            self.render_concurrency,
            &RENDER_CONCURRENCY,
        )?;
        check("jpegQuality", self.jpeg_quality, &JPEG_QUALITY)?;
        check("exportWidth", self.export_width, &EXPORT_WIDTH)?;
        check(
            "groupTimeGapSecs",
            self.group_time_gap_secs,
            &GROUP_TIME_GAP_SECS,
        )?;
        check("groupDistanceM", self.group_distance_m, &GROUP_DISTANCE_M)?;
        check(
            "groupHashDistance",
            self.group_hash_distance,
            &GROUP_HASH_DISTANCE,
        )
    }
}

fn check<T: PartialOrd + Display + Copy>(
    name: &str,
    value: T,
    range: &RangeInclusive<T>,
) -> AppResult<()> {
    if range.contains(&value) {
        Ok(())
    } else {
        Err(AppError::Invalid(format!(
            "{name} must be between {} and {}, got {value}",
            range.start(),
            range.end()
        )))
    }
}

/// Reads the saved settings, or the defaults when nothing has been saved yet.
pub fn load(conn: &Connection) -> AppResult<Settings> {
    let json: Option<String> = conn
        .query_row(
            "SELECT value_json FROM setting WHERE key = ?1",
            [SETTINGS_KEY],
            |row| row.get(0),
        )
        .optional()?;
    match json {
        Some(json) => Ok(serde_json::from_str(&json)?),
        None => Ok(Settings::default()),
    }
}

/// Validates and persists `settings`, returning what was stored.
pub fn save(conn: &Connection, settings: Settings) -> AppResult<Settings> {
    settings.validate()?;
    conn.execute(
        "INSERT INTO setting (key, value_json) VALUES (?1, ?2)
         ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json",
        (SETTINGS_KEY, serde_json::to_string(&settings)?),
    )?;
    Ok(settings)
}

pub mod commands {
    use tauri::State;

    use super::Settings;
    use crate::error::AppResult;
    use crate::state::AppState;

    #[tauri::command]
    pub async fn get_settings(state: State<'_, AppState>) -> AppResult<Settings> {
        super::load(&state.db.lock())
    }

    #[tauri::command]
    pub async fn update_settings(
        state: State<'_, AppState>,
        settings: Settings,
    ) -> AppResult<Settings> {
        super::save(&state.db.lock(), settings)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn returns_defaults_until_saved() {
        let db = Db::open_in_memory().unwrap();
        assert_eq!(load(&db.lock()).unwrap(), Settings::default());
    }

    #[test]
    fn saved_settings_round_trip() {
        let db = Db::open_in_memory().unwrap();
        let wanted = Settings {
            jpeg_quality: 80,
            group_time_gap_secs: 30,
            ..Settings::default()
        };
        assert_eq!(save(&db.lock(), wanted.clone()).unwrap(), wanted);
        assert_eq!(load(&db.lock()).unwrap(), wanted);
        let again = Settings {
            export_width: 1440,
            ..wanted
        };
        save(&db.lock(), again.clone()).unwrap();
        assert_eq!(load(&db.lock()).unwrap(), again);
    }

    #[test]
    fn settings_saved_before_onboarding_existed_load_as_not_onboarded() {
        let db = Db::open_in_memory().unwrap();
        let mut stored = serde_json::to_value(Settings {
            jpeg_quality: 80,
            ..Settings::default()
        })
        .unwrap();
        stored
            .as_object_mut()
            .unwrap()
            .remove("onboardingCompleted");
        db.lock()
            .execute(
                "INSERT INTO setting (key, value_json) VALUES (?1, ?2)",
                (SETTINGS_KEY, stored.to_string()),
            )
            .unwrap();
        let loaded = load(&db.lock()).unwrap();
        assert_eq!(loaded.jpeg_quality, 80);
        assert!(!loaded.onboarding_completed);
    }

    #[test]
    fn onboarding_completion_persists() {
        let db = Db::open_in_memory().unwrap();
        let done = Settings {
            onboarding_completed: true,
            ..Settings::default()
        };
        save(&db.lock(), done).unwrap();
        assert!(load(&db.lock()).unwrap().onboarding_completed);
    }

    #[test]
    fn rejects_out_of_range_values_without_saving() {
        let db = Db::open_in_memory().unwrap();
        let cases = [
            Settings {
                render_concurrency: 0,
                ..Settings::default()
            },
            Settings {
                render_concurrency: 9,
                ..Settings::default()
            },
            Settings {
                jpeg_quality: 49,
                ..Settings::default()
            },
            Settings {
                jpeg_quality: 101,
                ..Settings::default()
            },
            Settings {
                export_width: 319,
                ..Settings::default()
            },
            Settings {
                export_width: 1441,
                ..Settings::default()
            },
            Settings {
                group_hash_distance: 65,
                ..Settings::default()
            },
        ];
        for bad in cases {
            assert!(matches!(save(&db.lock(), bad), Err(AppError::Invalid(_))));
        }
        assert_eq!(load(&db.lock()).unwrap(), Settings::default());
    }
}
