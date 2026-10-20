use tauri::State;

use crate::draft::{Draft, DraftPatch, parse_title, repo};
use crate::edit::Aspect;
use crate::error::AppResult;
use crate::ids::{DraftId, PhotoId};
use crate::state::AppState;

#[tauri::command]
pub async fn list_drafts(state: State<'_, AppState>) -> AppResult<Vec<Draft>> {
    repo::list(&state.db.lock())
}

#[tauri::command]
pub async fn create_draft(
    state: State<'_, AppState>,
    title: String,
    aspect: Aspect,
    photo_ids: Vec<PhotoId>,
) -> AppResult<Draft> {
    let title = parse_title(&title)?;
    repo::create(
        &state.db.lock(),
        state.events.as_ref(),
        &title,
        aspect,
        &photo_ids,
    )
}

#[tauri::command]
pub async fn update_draft(
    state: State<'_, AppState>,
    draft_id: DraftId,
    patch: DraftPatch,
) -> AppResult<Draft> {
    let patch = DraftPatch {
        title: patch.title.as_deref().map(parse_title).transpose()?,
        ..patch
    };
    repo::update(&state.db.lock(), state.events.as_ref(), draft_id, &patch)
}

/// Replaces the ordered item list. The first id becomes the cover.
#[tauri::command]
pub async fn set_draft_items(
    state: State<'_, AppState>,
    draft_id: DraftId,
    photo_ids: Vec<PhotoId>,
) -> AppResult<Draft> {
    repo::set_items(
        &state.db.lock(),
        state.events.as_ref(),
        draft_id,
        &photo_ids,
    )
}

#[tauri::command]
pub async fn delete_draft(state: State<'_, AppState>, draft_id: DraftId) -> AppResult<()> {
    repo::delete(&state.db.lock(), state.events.as_ref(), draft_id)
}
