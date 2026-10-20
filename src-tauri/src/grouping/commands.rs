use tauri::State;

use crate::error::{AppError, AppResult};
use crate::grouping::GroupSummary;
use crate::ids::{GroupId, PhotoId};
use crate::state::AppState;

#[tauri::command]
pub async fn list_groups(_state: State<'_, AppState>) -> AppResult<Vec<GroupSummary>> {
    Err(AppError::NotImplemented("list_groups"))
}

/// Rebuilds automatic groups for photos not in a manual group.
#[tauri::command]
pub async fn regroup(_state: State<'_, AppState>) -> AppResult<()> {
    Err(AppError::NotImplemented("regroup"))
}

#[tauri::command]
pub async fn merge_groups(
    _state: State<'_, AppState>,
    _group_ids: Vec<GroupId>,
) -> AppResult<GroupId> {
    Err(AppError::NotImplemented("merge_groups"))
}

/// Splits `group_id` so that `at_photo_id` and every later photo form a new group.
#[tauri::command]
pub async fn split_group(
    _state: State<'_, AppState>,
    _group_id: GroupId,
    _at_photo_id: PhotoId,
) -> AppResult<GroupId> {
    Err(AppError::NotImplemented("split_group"))
}

/// Moves photos into `target`, or into a new group when `target` is `None`.
#[tauri::command]
pub async fn move_photos(
    _state: State<'_, AppState>,
    _photo_ids: Vec<PhotoId>,
    _target: Option<GroupId>,
) -> AppResult<GroupId> {
    Err(AppError::NotImplemented("move_photos"))
}

#[tauri::command]
pub async fn rename_group(
    _state: State<'_, AppState>,
    _group_id: GroupId,
    _name: String,
) -> AppResult<()> {
    Err(AppError::NotImplemented("rename_group"))
}
