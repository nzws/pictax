use tauri::State;

use crate::draft::{Draft, DraftPatch};
use crate::edit::Aspect;
use crate::error::{AppError, AppResult};
use crate::ids::{DraftId, PhotoId};
use crate::state::AppState;

#[tauri::command]
pub async fn list_drafts(_state: State<'_, AppState>) -> AppResult<Vec<Draft>> {
    Err(AppError::NotImplemented("list_drafts"))
}

#[tauri::command]
pub async fn create_draft(
    _state: State<'_, AppState>,
    _title: String,
    _aspect: Aspect,
    _photo_ids: Vec<PhotoId>,
) -> AppResult<Draft> {
    Err(AppError::NotImplemented("create_draft"))
}

#[tauri::command]
pub async fn update_draft(
    _state: State<'_, AppState>,
    _draft_id: DraftId,
    _patch: DraftPatch,
) -> AppResult<Draft> {
    Err(AppError::NotImplemented("update_draft"))
}

/// Replaces the ordered item list. The first id becomes the cover.
#[tauri::command]
pub async fn set_draft_items(
    _state: State<'_, AppState>,
    _draft_id: DraftId,
    _photo_ids: Vec<PhotoId>,
) -> AppResult<Draft> {
    Err(AppError::NotImplemented("set_draft_items"))
}

#[tauri::command]
pub async fn delete_draft(_state: State<'_, AppState>, _draft_id: DraftId) -> AppResult<()> {
    Err(AppError::NotImplemented("delete_draft"))
}
