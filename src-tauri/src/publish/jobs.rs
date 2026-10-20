//! Persistence of `publish_job` rows and the user-facing job actions. Commands call these
//! and then wake the worker; nothing here touches the network.

use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::de::DeserializeOwned;

use super::{
    JobEvent, JobProgress, JobSnapshot, JobState, JobSummary, MediaId, PublisherKind,
    ReviewResolution, SnapshotItem, transition,
};
use crate::db::Db;
use crate::draft::limits;
use crate::edit::{Aspect, EditRecipe};
use crate::error::{AppError, AppResult};
use crate::events::{AppEvent, EventSink};
use crate::ids::{DraftId, JobId, PhotoId};
use crate::settings::Settings;

#[derive(Debug, Clone)]
pub struct JobRow {
    pub id: JobId,
    pub draft_id: Option<DraftId>,
    pub publisher: PublisherKind,
    pub state: JobState,
    pub snapshot: JobSnapshot,
    pub progress: JobProgress,
    pub attempt_count: u32,
    pub last_error: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl JobRow {
    #[must_use]
    pub fn summary(&self) -> JobSummary {
        let (steps_done, steps_total) = self.progress.steps(self.state == JobState::Published);
        JobSummary {
            id: self.id,
            draft_id: self.draft_id,
            title: self.snapshot.title.clone(),
            caption: self.snapshot.caption.clone(),
            publisher: self.publisher,
            state: self.state,
            item_count: u32::try_from(self.snapshot.items.len()).unwrap_or(u32::MAX),
            cover_photo_id: self.snapshot.items.first().map(|item| item.photo_id),
            rendered_paths: self
                .progress
                .items
                .iter()
                .filter_map(|item| item.rendered.as_ref())
                .map(|path| path.to_string_lossy().into_owned())
                .collect(),
            steps_done,
            steps_total,
            attempt_count: self.attempt_count,
            last_error: self.last_error.clone(),
            media_id: self.progress.media_id.as_ref().map(|m| m.0.clone()),
            permalink: self.progress.permalink.clone(),
            created_at: self.created_at.clone(),
            updated_at: self.updated_at.clone(),
        }
    }
}

pub fn now() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default()
}

/// Stopgap reader for the `settings` row until `settings::load` lands. Missing or
/// unreadable settings fall back to the defaults, which publish to the mock.
pub fn read_settings(conn: &Connection) -> Settings {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value_json FROM setting WHERE key = 'settings'",
            [],
            |row| row.get(0),
        )
        .optional()
        .unwrap_or_else(|err| {
            tracing::warn!(%err, "could not read settings");
            None
        });
    raw.and_then(|json| {
        serde_json::from_str(&json)
            .map_err(|err| tracing::warn!(%err, "settings row is not valid; using defaults"))
            .ok()
    })
    .unwrap_or_default()
}

const SELECT: &str = "SELECT id, draft_id, publisher, state, snapshot_json, progress_json, \
     attempt_count, last_error, created_at, updated_at FROM publish_job";

fn json_column<T: DeserializeOwned>(row: &Row<'_>, idx: usize) -> rusqlite::Result<T> {
    let text: String = row.get(idx)?;
    serde_json::from_str(&text).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(idx, rusqlite::types::Type::Text, Box::new(err))
    })
}

fn invalid_column(idx: usize, what: &str) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(
        idx,
        rusqlite::types::Type::Text,
        format!("unknown {what}").into(),
    )
}

fn job_from_row(row: &Row<'_>) -> rusqlite::Result<JobRow> {
    let publisher: String = row.get(2)?;
    let state: String = row.get(3)?;
    let snapshot: JobSnapshot = json_column(row, 4)?;
    let mut progress: JobProgress = json_column(row, 5)?;
    progress
        .items
        .resize_with(snapshot.items.len(), Default::default);
    Ok(JobRow {
        id: row.get(0)?,
        draft_id: row.get(1)?,
        publisher: PublisherKind::parse(&publisher)
            .ok_or_else(|| invalid_column(2, "publisher"))?,
        state: JobState::parse(&state).ok_or_else(|| invalid_column(3, "job state"))?,
        snapshot,
        progress,
        attempt_count: row.get(6)?,
        last_error: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

pub fn load(conn: &Connection, id: JobId) -> AppResult<JobRow> {
    conn.query_row(&format!("{SELECT} WHERE id = ?1"), [id], job_from_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("job {id}")))
}

/// Newest first.
pub fn list(conn: &Connection) -> AppResult<Vec<JobRow>> {
    let mut stmt = conn.prepare(&format!("{SELECT} ORDER BY id DESC"))?;
    let rows = stmt.query_map([], job_from_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Oldest first, so the queue is FIFO.
pub fn ids_in(conn: &Connection, state: JobState) -> AppResult<Vec<JobId>> {
    let mut stmt = conn.prepare("SELECT id FROM publish_job WHERE state = ?1 ORDER BY id")?;
    let rows = stmt.query_map([state.as_str()], |row| row.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Finished or cancelled jobs that still list staged uploads to delete.
pub fn ids_with_staged_leftovers(conn: &Connection) -> AppResult<Vec<JobId>> {
    let mut stmt = conn.prepare(
        "SELECT id FROM publish_job WHERE state IN (?1, ?2) AND EXISTS (\
         SELECT 1 FROM json_each(progress_json, '$.items') \
         WHERE json_extract(value, '$.staged') IS NOT NULL) ORDER BY id",
    )?;
    let rows = stmt.query_map(
        [JobState::Published.as_str(), JobState::Cancelled.as_str()],
        |row| row.get(0),
    )?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Applies `event`, lets `edit` record outputs that belong to the same move, and persists
/// both together. Fails with `Conflict` when the event is not legal in the current state.
pub fn advance(
    conn: &Connection,
    id: JobId,
    event: JobEvent,
    error: Option<String>,
    edit: impl FnOnce(&mut JobProgress),
) -> AppResult<JobRow> {
    let mut job = load(conn, id)?;
    let next = transition(job.state, event)?;
    edit(&mut job.progress);
    let last_error = match (error, event) {
        (Some(message), _) => Some(message),
        (None, JobEvent::Retry | JobEvent::Succeed) => None,
        (None, _) => job.last_error,
    };
    let attempts = job.attempt_count + u32::from(event == JobEvent::Retry);
    let changed = conn.execute(
        "UPDATE publish_job SET state = ?1, progress_json = ?2, attempt_count = ?3, \
         last_error = ?4, updated_at = ?5 WHERE id = ?6 AND state = ?7",
        params![
            next.as_str(),
            serde_json::to_string(&job.progress)?,
            attempts,
            last_error,
            now(),
            id,
            job.state.as_str()
        ],
    )?;
    if changed == 0 {
        return Err(AppError::Conflict(format!("job {id} changed concurrently")));
    }
    load(conn, id)
}

/// Records step outputs without changing state. Fails with `Conflict` when the job has
/// left `expected` (for example, the user cancelled it), so stale work is never recorded.
pub fn save_progress(
    conn: &Connection,
    id: JobId,
    expected: JobState,
    progress: &JobProgress,
) -> AppResult<JobRow> {
    let changed = conn.execute(
        "UPDATE publish_job SET progress_json = ?1, updated_at = ?2 WHERE id = ?3 AND state = ?4",
        params![
            serde_json::to_string(progress)?,
            now(),
            id,
            expected.as_str()
        ],
    )?;
    if changed == 0 {
        return Err(AppError::Conflict(format!(
            "job {id} is no longer {}",
            expected.as_str()
        )));
    }
    load(conn, id)
}

pub fn emit(events: &dyn EventSink, job: &JobRow) {
    events.emit(AppEvent::JobChanged {
        job: Box::new(job.summary()),
    });
}

/// Freezes the draft as it is now. Reads the draft tables directly so the job never
/// depends on the draft module's in-memory shapes.
pub fn build_snapshot(conn: &Connection, draft_id: DraftId) -> AppResult<JobSnapshot> {
    let (title, caption, aspect): (String, String, String) = conn
        .query_row(
            "SELECT title, caption, aspect FROM draft WHERE id = ?1",
            [draft_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("draft {draft_id}")))?;
    let aspect: Aspect = serde_json::from_value(serde_json::Value::String(aspect))?;
    let mut stmt = conn.prepare(
        "SELECT p.id, p.source_path, p.import_state, r.recipe_json FROM draft_item i \
         JOIN photo p ON p.id = i.photo_id LEFT JOIN edit_recipe r ON r.photo_id = p.id \
         WHERE i.draft_id = ?1 ORDER BY i.position",
    )?;
    let rows = stmt.query_map([draft_id], |row| {
        Ok((
            row.get::<_, PhotoId>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, Option<String>>(3)?,
        ))
    })?;
    let mut items = Vec::new();
    for row in rows {
        let (photo_id, source_path, import_state, recipe_json) = row?;
        if matches!(import_state.as_str(), "missing" | "unsupported" | "failed") {
            return Err(AppError::Invalid(format!(
                "photo {photo_id} is {import_state} and cannot be published"
            )));
        }
        let recipe = match recipe_json {
            Some(json) => {
                let recipe: EditRecipe = serde_json::from_str(&json)?;
                recipe.validate()?;
                recipe
            }
            None => EditRecipe::default(),
        };
        items.push(SnapshotItem {
            photo_id,
            source_path,
            recipe,
        });
    }
    if items.is_empty() {
        return Err(AppError::Invalid("the draft has no photos".into()));
    }
    if items.len() > limits::CAROUSEL_MAX_ITEMS {
        return Err(AppError::Invalid(format!(
            "a post can hold at most {} photos, this draft has {}",
            limits::CAROUSEL_MAX_ITEMS,
            items.len()
        )));
    }
    let caption_chars = caption.chars().count();
    if caption_chars > limits::CAPTION_MAX_CHARS {
        return Err(AppError::Invalid(format!(
            "the caption has {caption_chars} characters, Instagram allows {}",
            limits::CAPTION_MAX_CHARS
        )));
    }
    Ok(JobSnapshot {
        title,
        caption,
        aspect,
        items,
    })
}

const fn is_unique_violation(err: &rusqlite::Error) -> bool {
    matches!(
        err,
        rusqlite::Error::SqliteFailure(e, _)
            if e.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE
    )
}

pub fn enqueue(db: &Db, events: &dyn EventSink, draft_id: DraftId) -> AppResult<JobSummary> {
    let conn = db.lock();
    let snapshot = build_snapshot(&conn, draft_id)?;
    let publisher = read_settings(&conn).publisher;
    let progress = JobProgress::new(snapshot.items.len());
    let at = now();
    conn.execute(
        "INSERT INTO publish_job (draft_id, publisher, state, snapshot_json, progress_json, \
         attempt_count, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6)",
        params![
            draft_id,
            publisher.as_str(),
            JobState::Queued.as_str(),
            serde_json::to_string(&snapshot)?,
            serde_json::to_string(&progress)?,
            at
        ],
    )
    .map_err(|err| {
        if is_unique_violation(&err) {
            AppError::Conflict("draft already has an active job".into())
        } else {
            err.into()
        }
    })?;
    let job = load(&conn, JobId(conn.last_insert_rowid()))?;
    drop(conn);
    emit(events, &job);
    Ok(job.summary())
}

pub fn list_summaries(db: &Db) -> AppResult<Vec<JobSummary>> {
    Ok(list(&db.lock())?.iter().map(JobRow::summary).collect())
}

/// A user action with no outputs to record: approve, cancel or retry.
pub fn act(db: &Db, events: &dyn EventSink, id: JobId, event: JobEvent) -> AppResult<JobSummary> {
    let job = advance(&db.lock(), id, event, None, |_| {})?;
    emit(events, &job);
    Ok(job.summary())
}

pub fn resolve_review(
    db: &Db,
    events: &dyn EventSink,
    id: JobId,
    resolution: ReviewResolution,
) -> AppResult<JobSummary> {
    let job = match resolution {
        ReviewResolution::WasPublished { media_id } => {
            let media_id = media_id
                .map(|m| m.trim().to_owned())
                .filter(|m| !m.is_empty());
            advance(&db.lock(), id, JobEvent::Succeed, None, |progress| {
                if let Some(media_id) = media_id {
                    progress.media_id = Some(MediaId(media_id));
                }
                progress.published_at.get_or_insert_with(now);
            })?
        }
        ReviewResolution::NotPublished => advance(
            &db.lock(),
            id,
            JobEvent::ResolveNotPublished,
            Some("marked as not published; retry to prepare it again".into()),
            |_| {},
        )?,
    };
    emit(events, &job);
    Ok(job.summary())
}

#[cfg(test)]
pub mod fixtures {
    use super::*;

    /// Inserts a library root, `photos` ready photos and a draft holding them in order.
    pub fn draft_with_photos(db: &Db, photos: usize) -> DraftId {
        let conn = db.lock();
        conn.execute(
            "INSERT OR IGNORE INTO library_root (id, path, added_at) VALUES (1, '/lib', 'now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO draft (title, caption, aspect, created_at, updated_at) \
             VALUES ('Helsinki', 'Harbour #sea', 'portrait', 'now', 'now')",
            [],
        )
        .unwrap();
        let draft_id = DraftId(conn.last_insert_rowid());
        for position in 0..i64::try_from(photos).unwrap() {
            conn.execute(
                "INSERT INTO photo (root_id, source_path, file_size, mtime_ms, fingerprint, \
                 format, import_state) VALUES (1, ?1, 1, 1, 'f', 'jpeg', 'ready')",
                [format!("/lib/{}-{position}.jpg", draft_id.0)],
            )
            .unwrap();
            let photo_id = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO draft_item (draft_id, photo_id, position) VALUES (?1, ?2, ?3)",
                params![draft_id, photo_id, position],
            )
            .unwrap();
        }
        draft_id
    }
}

#[cfg(test)]
mod tests {
    use super::fixtures::draft_with_photos;
    use super::*;
    use crate::events::RecordingSink;

    fn setup(photos: usize) -> (Db, RecordingSink, DraftId) {
        let db = Db::open_in_memory().unwrap();
        let draft = draft_with_photos(&db, photos);
        (db, RecordingSink::default(), draft)
    }

    #[test]
    fn enqueue_freezes_the_draft_and_announces_the_job() {
        let (db, sink, draft) = setup(2);
        db.lock()
            .execute(
                "INSERT INTO edit_recipe (photo_id, recipe_json, updated_at) VALUES \
                 ((SELECT photo_id FROM draft_item WHERE position = 1), ?1, 'now')",
                [serde_json::to_string(&EditRecipe {
                    quarter_turns: 1,
                    ..EditRecipe::default()
                })
                .unwrap()],
            )
            .unwrap();

        let job = enqueue(&db, &sink, draft).unwrap();

        assert_eq!(job.state, JobState::Queued);
        assert_eq!(job.publisher, PublisherKind::Mock);
        assert_eq!(job.item_count, 2);
        assert_eq!((job.steps_done, job.steps_total), (0, 8));
        assert!(matches!(
            sink.take().as_slice(),
            [AppEvent::JobChanged { job: j }] if j.id == job.id
        ));

        db.lock()
            .execute(
                "UPDATE draft SET caption = 'changed', aspect = 'square' WHERE id = ?1",
                [draft],
            )
            .unwrap();
        db.lock()
            .execute("DELETE FROM draft_item WHERE position = 0", [])
            .unwrap();
        let snapshot = load(&db.lock(), job.id).unwrap().snapshot;
        assert_eq!(snapshot.caption, "Harbour #sea");
        assert_eq!(snapshot.aspect, Aspect::Portrait);
        assert_eq!(snapshot.items.len(), 2);
        assert_eq!(snapshot.items[0].recipe, EditRecipe::default());
        assert_eq!(snapshot.items[1].recipe.quarter_turns, 1);
    }

    #[test]
    fn a_draft_has_at_most_one_active_job() {
        let (db, sink, draft) = setup(1);
        let job = enqueue(&db, &sink, draft).unwrap();
        assert!(matches!(
            enqueue(&db, &sink, draft),
            Err(AppError::Conflict(_))
        ));

        act(&db, &sink, job.id, JobEvent::Cancel).unwrap();
        assert!(enqueue(&db, &sink, draft).is_ok());
    }

    #[test]
    fn rejects_empty_and_oversized_drafts() {
        let (db, sink, _) = setup(0);
        let empty = draft_with_photos(&db, 0);
        assert!(matches!(
            enqueue(&db, &sink, empty),
            Err(AppError::Invalid(_))
        ));
        let eleven = draft_with_photos(&db, 11);
        assert!(matches!(
            enqueue(&db, &sink, eleven),
            Err(AppError::Invalid(_))
        ));
        let ten = draft_with_photos(&db, 10);
        assert!(enqueue(&db, &sink, ten).is_ok());
        assert!(matches!(
            enqueue(&db, &sink, DraftId(999)),
            Err(AppError::NotFound(_))
        ));
    }

    #[test]
    fn rejects_drafts_with_missing_photos() {
        let (db, sink, draft) = setup(2);
        db.lock()
            .execute("UPDATE photo SET import_state = 'missing'", [])
            .unwrap();
        assert!(matches!(
            enqueue(&db, &sink, draft),
            Err(AppError::Invalid(_))
        ));
    }

    #[test]
    fn enqueue_uses_the_configured_publisher() {
        let (db, sink, draft) = setup(1);
        db.lock()
            .execute(
                "INSERT INTO setting (key, value_json) VALUES ('settings', ?1)",
                [r#"{"publisher":"instagram"}"#],
            )
            .unwrap();
        assert_eq!(
            enqueue(&db, &sink, draft).unwrap().publisher,
            PublisherKind::Instagram
        );
    }

    #[test]
    fn approve_is_only_valid_while_awaiting_approval() {
        let (db, sink, draft) = setup(1);
        let job = enqueue(&db, &sink, draft).unwrap();
        assert!(matches!(
            act(&db, &sink, job.id, JobEvent::Approve),
            Err(AppError::Conflict(_))
        ));
        assert!(matches!(
            act(&db, &sink, JobId(42), JobEvent::Approve),
            Err(AppError::NotFound(_))
        ));
    }

    #[test]
    fn retry_counts_attempts_and_clears_the_error() {
        let (db, sink, draft) = setup(1);
        let id = enqueue(&db, &sink, draft).unwrap().id;
        advance(&db.lock(), id, JobEvent::Claim, None, |_| {}).unwrap();
        let failed = advance(&db.lock(), id, JobEvent::Fail, Some("boom".into()), |_| {}).unwrap();
        assert_eq!(failed.last_error.as_deref(), Some("boom"));
        let retried = act(&db, &sink, id, JobEvent::Retry).unwrap();
        assert_eq!(retried.state, JobState::Queued);
        assert_eq!(retried.attempt_count, 2);
        assert_eq!(retried.last_error, None);
    }

    #[test]
    fn save_progress_refuses_a_job_that_moved_on() {
        let (db, sink, draft) = setup(1);
        let id = enqueue(&db, &sink, draft).unwrap().id;
        act(&db, &sink, id, JobEvent::Cancel).unwrap();
        assert!(matches!(
            save_progress(&db.lock(), id, JobState::Queued, &JobProgress::new(1)),
            Err(AppError::Conflict(_))
        ));
    }

    #[test]
    fn resolving_a_review_records_the_users_answer() {
        let (db, sink, draft) = setup(1);
        let id = enqueue(&db, &sink, draft).unwrap().id;
        for event in [
            JobEvent::Claim,
            JobEvent::StepDone,
            JobEvent::StepDone,
            JobEvent::StepDone,
            JobEvent::Approve,
            JobEvent::BeginPublish,
            JobEvent::OutcomeUnknown,
        ] {
            advance(&db.lock(), id, event, None, |_| {}).unwrap();
        }
        let resolved = resolve_review(
            &db,
            &sink,
            id,
            ReviewResolution::WasPublished {
                media_id: Some(" 1789 ".into()),
            },
        )
        .unwrap();
        assert_eq!(resolved.state, JobState::Published);
        assert_eq!(resolved.media_id.as_deref(), Some("1789"));
        assert!(matches!(
            resolve_review(&db, &sink, id, ReviewResolution::NotPublished),
            Err(AppError::Conflict(_))
        ));
    }
}
