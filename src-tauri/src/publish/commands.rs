use tauri::State;
use time::OffsetDateTime;

use crate::error::{AppError, AppResult};
use crate::ids::{DraftId, JobId};
use crate::publish::instagram::{self, Endpoints, InstagramStatus};
use crate::publish::jobs;
use crate::publish::secrets::{
    Keychain, SecretKind, SecretStore, Slot, delete_token, load_token, save_token,
};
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

/// The Business Login URL to open in the browser.
#[tauri::command]
pub async fn instagram_auth_url(state: State<'_, AppState>) -> AppResult<String> {
    let settings = crate::settings::load(&state.db.lock())?.instagram;
    let csrf = uuid::Uuid::new_v4().simple().to_string();
    let url = instagram::authorize_url(&settings, &Endpoints::default(), &csrf)?;
    state.publish.remember_oauth_state(csrf);
    Ok(url)
}

/// Finishes sign-in from the address the browser landed on after authorizing.
#[tauri::command]
pub async fn instagram_complete_auth(
    state: State<'_, AppState>,
    redirected_url: String,
) -> AppResult<InstagramStatus> {
    let code = instagram::code_from_redirect(
        &redirected_url,
        state.publish.take_oauth_state().as_deref(),
    )?;
    let settings = crate::settings::load(&state.db.lock())?.instagram;
    let client_secret = Keychain
        .get(Slot::Entered(SecretKind::InstagramClientSecret))?
        .ok_or_else(|| {
            AppError::Invalid("set the Instagram app secret in Settings first".into())
        })?;
    let now = OffsetDateTime::now_utc();
    let token = instagram::exchange_code(
        &instagram::http_client()?,
        &Endpoints::default(),
        &settings,
        &client_secret,
        &code,
        now,
    )
    .await?;
    save_token(&Keychain, &token)?;
    Ok(InstagramStatus::of(Some(&token), now))
}

#[tauri::command]
pub async fn instagram_status() -> AppResult<InstagramStatus> {
    Ok(InstagramStatus::of(
        load_token(&Keychain)?.as_ref(),
        OffsetDateTime::now_utc(),
    ))
}

#[tauri::command]
pub async fn instagram_logout() -> AppResult<InstagramStatus> {
    delete_token(&Keychain)?;
    Ok(InstagramStatus::of(None, OffsetDateTime::now_utc()))
}

/// Stores a secret in the keychain. An empty value removes it.
#[tauri::command]
pub async fn set_secret(kind: SecretKind, value: String) -> AppResult<()> {
    let value = value.trim();
    if value.is_empty() {
        Keychain.delete(Slot::Entered(kind))
    } else {
        Keychain.set(Slot::Entered(kind), value)
    }
}

/// Whether a secret is stored, without revealing it.
#[tauri::command]
pub async fn has_secret(kind: SecretKind) -> AppResult<bool> {
    Ok(Keychain.get(Slot::Entered(kind))?.is_some())
}
