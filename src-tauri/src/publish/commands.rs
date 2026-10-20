use tauri::State;

use crate::error::{AppError, AppResult};
use crate::ids::{DraftId, JobId};
use crate::publish::{JobSummary, ReviewResolution};
use crate::state::AppState;

/// Snapshots the draft and queues rendering, staging and container preparation. Never
/// publishes; the job stops at `AwaitingApproval`.
#[tauri::command]
pub async fn enqueue_draft(
    _state: State<'_, AppState>,
    _draft_id: DraftId,
) -> AppResult<JobSummary> {
    Err(AppError::NotImplemented("enqueue_draft"))
}

#[tauri::command]
pub async fn list_jobs(_state: State<'_, AppState>) -> AppResult<Vec<JobSummary>> {
    Err(AppError::NotImplemented("list_jobs"))
}

/// The user's explicit final approval. Only valid in `AwaitingApproval`.
#[tauri::command]
pub async fn approve_publish(_state: State<'_, AppState>, _job_id: JobId) -> AppResult<JobSummary> {
    Err(AppError::NotImplemented("approve_publish"))
}

#[tauri::command]
pub async fn cancel_job(_state: State<'_, AppState>, _job_id: JobId) -> AppResult<JobSummary> {
    Err(AppError::NotImplemented("cancel_job"))
}

/// Re-queues a `Failed` job, resuming from its last completed step.
#[tauri::command]
pub async fn retry_job(_state: State<'_, AppState>, _job_id: JobId) -> AppResult<JobSummary> {
    Err(AppError::NotImplemented("retry_job"))
}

#[tauri::command]
pub async fn resolve_review(
    _state: State<'_, AppState>,
    _job_id: JobId,
    _resolution: ReviewResolution,
) -> AppResult<JobSummary> {
    Err(AppError::NotImplemented("resolve_review"))
}
