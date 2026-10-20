use tauri::State;

use crate::error::AppResult;
use crate::ids::{DraftId, JobId};
use crate::publish::jobs;
use crate::publish::{JobEvent, JobSummary, ReviewResolution};
use crate::state::AppState;

fn act(state: &AppState, job_id: JobId, event: JobEvent) -> AppResult<JobSummary> {
    let job = jobs::act(&state.db, state.events.as_ref(), job_id, event)?;
    state.publish.wake();
    Ok(job)
}

/// Snapshots the draft and queues rendering, staging and container preparation. Never
/// publishes; the job stops at `AwaitingApproval`.
#[tauri::command]
pub async fn enqueue_draft(state: State<'_, AppState>, draft_id: DraftId) -> AppResult<JobSummary> {
    let job = jobs::enqueue(&state.db, state.events.as_ref(), draft_id)?;
    state.publish.wake();
    Ok(job)
}

/// Newest first.
#[tauri::command]
pub async fn list_jobs(state: State<'_, AppState>) -> AppResult<Vec<JobSummary>> {
    jobs::list_summaries(&state.db)
}

/// The user's explicit final approval. Only valid in `AwaitingApproval`; the worker then
/// publishes when the single publish slot is free.
#[tauri::command]
pub async fn approve_publish(state: State<'_, AppState>, job_id: JobId) -> AppResult<JobSummary> {
    act(&state, job_id, JobEvent::Approve)
}

/// Valid until publishing starts. Staged uploads are deleted in the background.
#[tauri::command]
pub async fn cancel_job(state: State<'_, AppState>, job_id: JobId) -> AppResult<JobSummary> {
    act(&state, job_id, JobEvent::Cancel)
}

/// Re-queues a `Failed` job, resuming from its last completed step. It stops at
/// `AwaitingApproval` again.
#[tauri::command]
pub async fn retry_job(state: State<'_, AppState>, job_id: JobId) -> AppResult<JobSummary> {
    act(&state, job_id, JobEvent::Retry)
}

#[tauri::command]
pub async fn resolve_review(
    state: State<'_, AppState>,
    job_id: JobId,
    resolution: ReviewResolution,
) -> AppResult<JobSummary> {
    let job = jobs::resolve_review(&state.db, state.events.as_ref(), job_id, resolution)?;
    state.publish.wake();
    Ok(job)
}
