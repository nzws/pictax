use std::path::Path;

use tauri::State;

use crate::error::{AppError, AppResult};
use crate::events::AppEvent;
use crate::ids::{PhotoId, RootId};
use crate::library::import::spawn_import;
use crate::library::{
    DaySummary, LibraryRoot, PhotoDetail, PhotoFilter, PhotoSummary, PickStatus, repo, thumbs,
};
use crate::state::AppState;

const MAX_RATING: u8 = 5;

/// Registers a folder (idempotent per path) and starts importing it in the background.
#[tauri::command]
pub async fn add_library_root(state: State<'_, AppState>, path: String) -> AppResult<LibraryRoot> {
    let dir = Path::new(&path)
        .canonicalize()
        .ok()
        .filter(|p| p.is_dir())
        .ok_or_else(|| AppError::Invalid(format!("not a folder: {path}")))?;
    let dir = dir
        .to_str()
        .ok_or_else(|| AppError::Invalid(format!("path is not UTF-8: {path}")))?;
    let root = repo::add_root(&state.db.lock(), dir)?;
    spawn_import(&state, &root)?;
    Ok(root)
}

#[tauri::command]
pub async fn list_library_roots(state: State<'_, AppState>) -> AppResult<Vec<LibraryRoot>> {
    repo::list_roots(&state.db.lock())
}

/// Forgets a root and its photos. Source files and cached thumbnails stay on disk.
#[tauri::command]
pub async fn remove_library_root(state: State<'_, AppState>, root_id: RootId) -> AppResult<()> {
    state.imports.cancel(root_id);
    let removed = repo::remove_root(&mut state.db.lock(), root_id)?;
    state
        .events
        .emit(AppEvent::PhotosChanged { photo_ids: removed });
    state.events.emit(AppEvent::GroupsChanged);
    Ok(())
}

#[tauri::command]
pub async fn rescan_library_root(state: State<'_, AppState>, root_id: RootId) -> AppResult<()> {
    let root = repo::get_root(&state.db.lock(), root_id)?;
    spawn_import(&state, &root)
}

#[tauri::command]
pub async fn list_photos(
    state: State<'_, AppState>,
    filter: PhotoFilter,
) -> AppResult<Vec<PhotoSummary>> {
    repo::list_photos(&state.db.lock(), &state.paths.thumbs, &filter)
}

#[tauri::command]
pub async fn list_days(state: State<'_, AppState>) -> AppResult<Vec<DaySummary>> {
    repo::list_days(&state.db.lock())
}

#[tauri::command]
pub async fn get_photo(state: State<'_, AppState>, photo_id: PhotoId) -> AppResult<PhotoDetail> {
    repo::get_photo(&state.db.lock(), &state.paths.thumbs, photo_id)
}

#[tauri::command]
pub async fn set_photo_status(
    state: State<'_, AppState>,
    photo_ids: Vec<PhotoId>,
    status: PickStatus,
) -> AppResult<()> {
    repo::set_status(&mut state.db.lock(), &photo_ids, status)?;
    state.events.emit(AppEvent::PhotosChanged { photo_ids });
    state.events.emit(AppEvent::GroupsChanged);
    Ok(())
}

#[tauri::command]
pub async fn set_photo_rating(
    state: State<'_, AppState>,
    photo_id: PhotoId,
    rating: u8,
) -> AppResult<()> {
    if rating > MAX_RATING {
        return Err(AppError::Invalid(format!(
            "rating must be 0..={MAX_RATING}, got {rating}"
        )));
    }
    repo::set_rating(&state.db.lock(), photo_id, rating)?;
    state.events.emit(AppEvent::PhotosChanged {
        photo_ids: vec![photo_id],
    });
    Ok(())
}

/// Returns the path of a large display proxy (long edge ~2048px, orientation applied),
/// generating it on first request.
#[tauri::command]
pub async fn get_preview_path(state: State<'_, AppState>, photo_id: PhotoId) -> AppResult<String> {
    let (source, fingerprint) = repo::photo_source(&state.db.lock(), photo_id)?;
    let previews = state.paths.previews.clone();
    let path = tauri::async_runtime::spawn_blocking(move || {
        thumbs::ensure_preview(&previews, &source, &fingerprint)
    })
    .await
    .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))??;
    Ok(path.to_string_lossy().into_owned())
}
