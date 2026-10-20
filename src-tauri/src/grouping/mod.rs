use serde::{Deserialize, Serialize};
use ts_rs::TS;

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
}

pub mod commands;
