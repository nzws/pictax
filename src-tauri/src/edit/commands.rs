use tauri::State;

use crate::edit::{Aspect, EditRecipe, repo};
use crate::error::{AppError, AppResult};
use crate::ids::PhotoId;
use crate::state::AppState;

#[tauri::command]
pub async fn get_recipe(state: State<'_, AppState>, photo_id: PhotoId) -> AppResult<EditRecipe> {
    repo::load_recipe(&state.db.lock(), photo_id)
}

#[tauri::command]
pub async fn save_recipe(
    state: State<'_, AppState>,
    photo_id: PhotoId,
    recipe: EditRecipe,
) -> AppResult<()> {
    recipe.validate()?;
    repo::save_recipe(&state.db.lock(), state.events.as_ref(), photo_id, &recipe)
}

/// Renders the photo with its saved recipe to a JPEG under the cache and returns its path.
#[tauri::command]
pub async fn export_photo(state: State<'_, AppState>, photo_id: PhotoId) -> AppResult<String> {
    let db = state.db.clone();
    let renders = state.paths.renders.clone();
    let path =
        tauri::async_runtime::spawn_blocking(move || repo::export_photo(&db, &renders, photo_id))
            .await
            .map_err(|e| AppError::Io(std::io::Error::other(e)))??;
    Ok(path.to_string_lossy().into_owned())
}

/// The straighten angle that levels the photo's horizon or verticals, or `None` when it has no
/// dominant line.
#[tauri::command]
pub async fn suggest_straighten(
    state: State<'_, AppState>,
    photo_id: PhotoId,
) -> AppResult<Option<f64>> {
    let db = state.db.clone();
    let previews = state.paths.previews.clone();
    tauri::async_runtime::spawn_blocking(move || repo::suggest_straighten(&db, &previews, photo_id))
        .await
        .map_err(|e| AppError::Io(std::io::Error::other(e)))?
}

/// Renders the photo with its saved recipe, cropped to `aspect`, at preview size under the
/// cache and returns its path.
#[tauri::command]
pub async fn get_render_preview(
    state: State<'_, AppState>,
    photo_id: PhotoId,
    aspect: Option<Aspect>,
) -> AppResult<String> {
    let db = state.db.clone();
    let previews = state.paths.previews.clone();
    let path = tauri::async_runtime::spawn_blocking(move || {
        repo::render_preview(&db, &previews, photo_id, aspect)
    })
    .await
    .map_err(|e| AppError::Io(std::io::Error::other(e)))??;
    Ok(path.to_string_lossy().into_owned())
}
