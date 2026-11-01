use tauri::State;

use crate::error::AppResult;
use crate::events::AppEvent;
use crate::grouping::{GroupSummary, parse_group_name, store};
use crate::ids::{GroupId, PhotoId};
use crate::state::AppState;

#[tauri::command]
pub async fn list_groups(state: State<'_, AppState>) -> AppResult<Vec<GroupSummary>> {
    store::list_groups(&state.db.lock())
}

/// Rebuilds automatic groups for photos not in a manual group.
#[tauri::command]
pub async fn regroup(state: State<'_, AppState>) -> AppResult<()> {
    store::regroup_with_saved_settings(&mut state.db.lock())?;
    state.events.emit(AppEvent::GroupsChanged);
    Ok(())
}

#[tauri::command]
pub async fn merge_groups(
    state: State<'_, AppState>,
    group_ids: Vec<GroupId>,
) -> AppResult<GroupId> {
    let merged = store::merge_groups(&mut state.db.lock(), &group_ids)?;
    state.events.emit(AppEvent::GroupsChanged);
    Ok(merged)
}

/// Splits `group_id` so that `at_photo_id` and every later photo form a new group.
#[tauri::command]
pub async fn split_group(
    state: State<'_, AppState>,
    group_id: GroupId,
    at_photo_id: PhotoId,
) -> AppResult<GroupId> {
    let created = store::split_group(&mut state.db.lock(), group_id, at_photo_id)?;
    state.events.emit(AppEvent::GroupsChanged);
    Ok(created)
}

/// Moves photos into `target`, or into a new group when `target` is `None`.
#[tauri::command]
pub async fn move_photos(
    state: State<'_, AppState>,
    photo_ids: Vec<PhotoId>,
    target: Option<GroupId>,
) -> AppResult<GroupId> {
    let target = store::move_photos(&mut state.db.lock(), &photo_ids, target)?;
    state.events.emit(AppEvent::GroupsChanged);
    state.events.emit(AppEvent::PhotosChanged { photo_ids });
    Ok(target)
}

/// Hides the group from the unhandled list, or shows it there again.
#[tauri::command]
pub async fn set_group_hidden(
    state: State<'_, AppState>,
    group_id: GroupId,
    hidden: bool,
) -> AppResult<()> {
    store::set_group_hidden(&state.db.lock(), group_id, hidden)?;
    state.events.emit(AppEvent::GroupsChanged);
    Ok(())
}

#[tauri::command]
pub async fn rename_group(
    state: State<'_, AppState>,
    group_id: GroupId,
    name: String,
) -> AppResult<()> {
    let name = parse_group_name(&name)?;
    store::rename_group(&state.db.lock(), group_id, &name)?;
    state.events.emit(AppEvent::GroupsChanged);
    Ok(())
}
