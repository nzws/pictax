use tauri::State;

use crate::edit::EditRecipe;
use crate::error::{AppError, AppResult};
use crate::ids::PhotoId;
use crate::state::AppState;

#[tauri::command]
pub async fn get_recipe(_state: State<'_, AppState>, _photo_id: PhotoId) -> AppResult<EditRecipe> {
    Err(AppError::NotImplemented("get_recipe"))
}

#[tauri::command]
pub async fn save_recipe(
    _state: State<'_, AppState>,
    _photo_id: PhotoId,
    _recipe: EditRecipe,
) -> AppResult<()> {
    Err(AppError::NotImplemented("save_recipe"))
}

/// Renders the photo with its saved recipe to a JPEG under the cache and returns its path.
#[tauri::command]
pub async fn export_photo(_state: State<'_, AppState>, _photo_id: PhotoId) -> AppResult<String> {
    Err(AppError::NotImplemented("export_photo"))
}
