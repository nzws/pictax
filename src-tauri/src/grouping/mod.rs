use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::db::text_enum_sql;
use crate::error::{AppError, AppResult};
use crate::ids::{GroupId, PhotoId};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum GroupKind {
    /// Created by the clustering pass; may be rebuilt when new photos arrive.
    Auto,
    /// Touched by the user (merge, split, move, rename); never rebuilt automatically.
    Manual,
}

text_enum_sql!(GroupKind {
    Auto => "auto",
    Manual => "manual",
});

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GroupSummary {
    pub id: GroupId,
    pub name: String,
    pub kind: GroupKind,
    pub day: Option<String>,
    pub photo_count: u32,
    pub picked_count: u32,
    pub cover_photo_id: Option<PhotoId>,
    /// Highest automatic score in the group; advisory only.
    pub recommended_photo_id: Option<PhotoId>,
    /// Every photo is hidden from the unhandled list.
    pub hidden: bool,
    /// A photo of the group went into a publish job that was not cancelled.
    pub posted: bool,
}

const GROUP_NAME_MAX_CHARS: usize = 200;

/// Trims a user-entered group name and rejects blank or overlong ones.
pub fn parse_group_name(raw: &str) -> AppResult<String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(AppError::Invalid("group name must not be empty".to_owned()));
    }
    if name.chars().count() > GROUP_NAME_MAX_CHARS {
        return Err(AppError::Invalid(format!(
            "group name must be at most {GROUP_NAME_MAX_CHARS} characters"
        )));
    }
    Ok(name.to_owned())
}

pub mod cluster;
pub mod commands;
pub mod store;
