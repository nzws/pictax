use tauri::State;

use crate::error::{AppError, AppResult};
use crate::ids::{PhotoId, RootId};
use crate::library::{DaySummary, LibraryRoot, PhotoDetail, PhotoFilter, PhotoSummary, PickStatus};
use crate::state::AppState;

#[tauri::command]
pub async fn add_library_root(
    _state: State<'_, AppState>,
    _path: String,
) -> AppResult<LibraryRoot> {
    Err(AppError::NotImplemented("add_library_root"))
}

#[tauri::command]
pub async fn list_library_roots(_state: State<'_, AppState>) -> AppResult<Vec<LibraryRoot>> {
    Err(AppError::NotImplemented("list_library_roots"))
}

#[tauri::command]
pub async fn remove_library_root(_state: State<'_, AppState>, _root_id: RootId) -> AppResult<()> {
    Err(AppError::NotImplemented("remove_library_root"))
}

#[tauri::command]
pub async fn rescan_library_root(_state: State<'_, AppState>, _root_id: RootId) -> AppResult<()> {
    Err(AppError::NotImplemented("rescan_library_root"))
}

#[tauri::command]
pub async fn list_photos(
    _state: State<'_, AppState>,
    _filter: PhotoFilter,
) -> AppResult<Vec<PhotoSummary>> {
    Err(AppError::NotImplemented("list_photos"))
}

#[tauri::command]
pub async fn list_days(_state: State<'_, AppState>) -> AppResult<Vec<DaySummary>> {
    Err(AppError::NotImplemented("list_days"))
}

#[tauri::command]
pub async fn get_photo(_state: State<'_, AppState>, _photo_id: PhotoId) -> AppResult<PhotoDetail> {
    Err(AppError::NotImplemented("get_photo"))
}

#[tauri::command]
pub async fn set_photo_status(
    _state: State<'_, AppState>,
    _photo_ids: Vec<PhotoId>,
    _status: PickStatus,
) -> AppResult<()> {
    Err(AppError::NotImplemented("set_photo_status"))
}

#[tauri::command]
pub async fn set_photo_rating(
    _state: State<'_, AppState>,
    _photo_id: PhotoId,
    _rating: u8,
) -> AppResult<()> {
    Err(AppError::NotImplemented("set_photo_rating"))
}

/// Returns the path of a large display proxy (long edge ~2048px, orientation applied),
/// generating it on first request.
#[tauri::command]
pub async fn get_preview_path(
    _state: State<'_, AppState>,
    _photo_id: PhotoId,
) -> AppResult<String> {
    Err(AppError::NotImplemented("get_preview_path"))
}
