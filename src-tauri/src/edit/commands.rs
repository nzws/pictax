use tauri::State;

use crate::edit::geometry::default_crop_for_aspect;
use crate::edit::{CropAspect, CropRect, EditRecipe, repo};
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

/// The crop the editor starts from after the user picks `aspect`.
#[tauri::command]
pub async fn default_crop(
    state: State<'_, AppState>,
    photo_id: PhotoId,
    quarter_turns: u8,
    aspect: CropAspect,
) -> AppResult<CropRect> {
    if quarter_turns > 3 {
        return Err(AppError::Invalid(format!(
            "quarter_turns {quarter_turns} is outside 0..=3"
        )));
    }
    let (w, h) = repo::photo_dimensions(&state.db.lock(), photo_id)?;
    Ok(default_crop_for_aspect(w, h, quarter_turns, aspect))
}
