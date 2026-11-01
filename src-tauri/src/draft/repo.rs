use rusqlite::{Connection, OptionalExtension, params};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

use super::location::PostLocation;
use super::{Draft, DraftPatch, ItemState, dedupe, validate};
use crate::edit::Aspect;
use crate::edit::repo::parse_stored_recipe;
use crate::error::{AppError, AppResult};
use crate::events::{AppEvent, EventSink};
use crate::ids::{DraftId, JobId, LocationId, PhotoId};
use crate::publish::{JobSnapshot, JobState, SnapshotItem};

fn now() -> AppResult<String> {
    Ok(OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .map_err(std::io::Error::other)?)
}

fn not_found(draft_id: DraftId) -> AppError {
    AppError::NotFound(format!("draft {draft_id}"))
}

pub fn list(conn: &Connection) -> AppResult<Vec<Draft>> {
    let ids = conn
        .prepare("SELECT id FROM draft ORDER BY updated_at DESC, id DESC")?
        .query_map([], |row| row.get(0))?
        .collect::<Result<Vec<DraftId>, _>>()?;
    ids.into_iter().map(|id| get(conn, id)).collect()
}

pub fn get(conn: &Connection, draft_id: DraftId) -> AppResult<Draft> {
    let (title, caption, aspect, created_at, updated_at) = conn
        .query_row(
            "SELECT title, caption, aspect, created_at, updated_at FROM draft WHERE id = ?1",
            [draft_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Aspect>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| not_found(draft_id))?;
    let location = draft_location(conn, draft_id)?;
    let items = conn
        .prepare(
            "SELECT i.photo_id, p.import_state = 'ready' FROM draft_item i \
             JOIN photo p ON p.id = i.photo_id WHERE i.draft_id = ?1 ORDER BY i.position",
        )?
        .query_map([draft_id], |row| {
            Ok(ItemState {
                photo_id: row.get(0)?,
                ready: row.get(1)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Draft {
        id: draft_id,
        issues: validate(&caption, &items),
        photo_ids: items.iter().map(|item| item.photo_id).collect(),
        active_job_id: active_job(conn, draft_id)?,
        title,
        caption,
        aspect,
        location,
        created_at,
        updated_at,
    })
}

fn draft_location(conn: &Connection, draft_id: DraftId) -> AppResult<Option<PostLocation>> {
    Ok(conn
        .query_row(
            "SELECT l.id, l.name FROM draft d JOIN location l ON l.id = d.location_id \
             WHERE d.id = ?1",
            [draft_id],
            |row| {
                Ok(PostLocation {
                    id: row.get(0)?,
                    name: row.get(1)?,
                })
            },
        )
        .optional()?)
}

/// The job still working on this draft, if any. A finished job (published or cancelled)
/// does not hold the draft.
fn active_job(conn: &Connection, draft_id: DraftId) -> AppResult<Option<JobId>> {
    Ok(conn
        .query_row(
            "SELECT id FROM publish_job WHERE draft_id = ?1 AND state NOT IN (?2, ?3)",
            params![
                draft_id,
                JobState::Published.as_str(),
                JobState::Cancelled.as_str()
            ],
            |row| row.get(0),
        )
        .optional()?)
}

/// Creates a draft from a title already checked by `parse_title`.
pub fn create(
    conn: &Connection,
    events: &dyn EventSink,
    title: &str,
    aspect: Aspect,
    photo_ids: &[PhotoId],
) -> AppResult<Draft> {
    let tx = conn.unchecked_transaction()?;
    let now = now()?;
    tx.execute(
        "INSERT INTO draft (title, aspect, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
        params![title, aspect, now],
    )?;
    let draft_id = DraftId(tx.last_insert_rowid());
    write_items(&tx, draft_id, photo_ids)?;
    tx.commit()?;
    events.emit(AppEvent::DraftsChanged);
    get(conn, draft_id)
}

/// Applies a patch whose title, if any, was already checked by `parse_title`. Allowed
/// while a job is active, because the job publishes its own snapshot.
pub fn update(
    conn: &Connection,
    events: &dyn EventSink,
    draft_id: DraftId,
    patch: &DraftPatch,
) -> AppResult<Draft> {
    let changed = conn.execute(
        "UPDATE draft SET title = coalesce(?2, title), caption = coalesce(?3, caption), \
         aspect = coalesce(?4, aspect), updated_at = ?5 WHERE id = ?1",
        params![draft_id, patch.title, patch.caption, patch.aspect, now()?],
    )?;
    if changed == 0 {
        return Err(not_found(draft_id));
    }
    events.emit(AppEvent::DraftsChanged);
    get(conn, draft_id)
}

/// Sets or clears the draft's location. A chosen location moves to the top of the
/// location history.
pub fn set_location(
    conn: &Connection,
    events: &dyn EventSink,
    draft_id: DraftId,
    location_id: Option<&LocationId>,
) -> AppResult<Draft> {
    let tx = conn.unchecked_transaction()?;
    let now = now()?;
    if let Some(location_id) = location_id {
        let used = tx.execute(
            "UPDATE location SET last_used_at = ?2 WHERE id = ?1",
            params![location_id, now],
        )?;
        if used == 0 {
            return Err(AppError::NotFound(format!("location {location_id}")));
        }
    }
    let changed = tx.execute(
        "UPDATE draft SET location_id = ?2, updated_at = ?3 WHERE id = ?1",
        params![draft_id, location_id, now],
    )?;
    if changed == 0 {
        return Err(not_found(draft_id));
    }
    tx.commit()?;
    events.emit(AppEvent::DraftsChanged);
    if location_id.is_some() {
        events.emit(AppEvent::LocationsChanged);
    }
    get(conn, draft_id)
}

/// The location history, most recently used first.
pub fn list_locations(conn: &Connection) -> AppResult<Vec<PostLocation>> {
    Ok(conn
        .prepare("SELECT id, name FROM location ORDER BY last_used_at DESC, rowid DESC")?
        .query_map([], |row| {
            Ok(PostLocation {
                id: row.get(0)?,
                name: row.get(1)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

/// Adds a location to the history, or renames it and moves it to the top when the id is
/// already there. The name was already checked by `location::resolve_name`.
pub fn save_location(
    conn: &Connection,
    events: &dyn EventSink,
    location: &PostLocation,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO location (id, name, last_used_at) VALUES (?1, ?2, ?3) \
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, last_used_at = excluded.last_used_at",
        params![location.id, location.name, now()?],
    )?;
    events.emit(AppEvent::LocationsChanged);
    events.emit(AppEvent::DraftsChanged);
    Ok(())
}

/// Removes a location from the history and from every draft that uses it. Queued jobs
/// keep the copy in their snapshot.
pub fn delete_location(
    conn: &Connection,
    events: &dyn EventSink,
    location_id: &LocationId,
) -> AppResult<()> {
    if conn.execute("DELETE FROM location WHERE id = ?1", [location_id])? == 0 {
        return Err(AppError::NotFound(format!("location {location_id}")));
    }
    events.emit(AppEvent::LocationsChanged);
    events.emit(AppEvent::DraftsChanged);
    Ok(())
}

/// Replaces the ordered items in one transaction. Repeated ids keep their first position.
pub fn set_items(
    conn: &Connection,
    events: &dyn EventSink,
    draft_id: DraftId,
    photo_ids: &[PhotoId],
) -> AppResult<Draft> {
    let tx = conn.unchecked_transaction()?;
    let changed = tx.execute(
        "UPDATE draft SET updated_at = ?2 WHERE id = ?1",
        params![draft_id, now()?],
    )?;
    if changed == 0 {
        return Err(not_found(draft_id));
    }
    tx.execute("DELETE FROM draft_item WHERE draft_id = ?1", [draft_id])?;
    write_items(&tx, draft_id, photo_ids)?;
    tx.commit()?;
    events.emit(AppEvent::DraftsChanged);
    get(conn, draft_id)
}

fn write_items(conn: &Connection, draft_id: DraftId, photo_ids: &[PhotoId]) -> AppResult<()> {
    let mut exists = conn.prepare("SELECT 1 FROM photo WHERE id = ?1")?;
    let mut insert =
        conn.prepare("INSERT INTO draft_item (draft_id, photo_id, position) VALUES (?1, ?2, ?3)")?;
    for (position, photo_id) in (0_i64..).zip(dedupe(photo_ids)) {
        if !exists.exists([photo_id])? {
            return Err(AppError::NotFound(format!("photo {photo_id}")));
        }
        insert.execute(params![draft_id, photo_id, position])?;
    }
    Ok(())
}

/// Deletes the draft unless a job is still working on it.
pub fn delete(conn: &Connection, events: &dyn EventSink, draft_id: DraftId) -> AppResult<()> {
    let tx = conn.unchecked_transaction()?;
    if let Some(job_id) = active_job(&tx, draft_id)? {
        return Err(AppError::Conflict(format!(
            "draft {draft_id} has active publish job {job_id}"
        )));
    }
    if tx.execute("DELETE FROM draft WHERE id = ?1", [draft_id])? == 0 {
        return Err(not_found(draft_id));
    }
    tx.commit()?;
    events.emit(AppEvent::DraftsChanged);
    Ok(())
}

/// Freezes the draft as it is now: text, aspect, and each item's source and current
/// recipe (the default recipe for unedited photos). Publishing reads only this copy.
pub fn load_snapshot(conn: &Connection, draft_id: DraftId) -> AppResult<JobSnapshot> {
    let (title, caption, aspect) = conn
        .query_row(
            "SELECT title, caption, aspect FROM draft WHERE id = ?1",
            [draft_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?
        .ok_or_else(|| not_found(draft_id))?;
    let location = draft_location(conn, draft_id)?;
    let rows = conn
        .prepare(
            "SELECT i.photo_id, p.source_path, r.recipe_json FROM draft_item i \
             JOIN photo p ON p.id = i.photo_id \
             LEFT JOIN edit_recipe r ON r.photo_id = i.photo_id \
             WHERE i.draft_id = ?1 ORDER BY i.position",
        )?
        .query_map([draft_id], |row| {
            Ok((
                row.get::<_, PhotoId>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let items = rows
        .into_iter()
        .map(|(photo_id, source_path, json)| {
            Ok(SnapshotItem {
                photo_id,
                source_path,
                recipe: parse_stored_recipe(json.as_deref())?,
            })
        })
        .collect::<AppResult<_>>()?;
    Ok(JobSnapshot {
        title,
        caption,
        aspect,
        location,
        items,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;
    use crate::draft::DraftIssue;
    use crate::edit::repo::save_recipe;
    use crate::edit::repo::test_support::insert_photo;
    use crate::edit::{CropRect, EditRecipe};
    use crate::events::RecordingSink;

    struct Fixture {
        db: Db,
        sink: RecordingSink,
        photos: Vec<PhotoId>,
    }

    fn fixture() -> Fixture {
        let db = Db::open_in_memory().unwrap();
        let photos = {
            let conn = db.lock();
            (0..4)
                .map(|i| insert_photo(&conn, &format!("/lib/{i}.jpg"), "ready"))
                .collect()
        };
        Fixture {
            db,
            sink: RecordingSink::default(),
            photos,
        }
    }

    fn insert_job(conn: &Connection, draft_id: DraftId, state: JobState) -> JobId {
        conn.execute(
            "INSERT INTO publish_job (draft_id, publisher, state, snapshot_json, progress_json, \
             created_at, updated_at) VALUES (?1, 'mock', ?2, '{}', '{}', 'now', 'now')",
            params![draft_id, state.as_str()],
        )
        .unwrap();
        JobId(conn.last_insert_rowid())
    }

    #[test]
    fn create_dedupes_keeps_order_and_announces() {
        let fx = fixture();
        let [a, b, c, _] = fx.photos[..] else {
            unreachable!()
        };
        let draft = create(
            &fx.db.lock(),
            &fx.sink,
            "Helsinki",
            Aspect::Portrait,
            &[c, a, c, b],
        )
        .unwrap();
        assert_eq!(draft.photo_ids, [c, a, b]);
        assert_eq!(draft.title, "Helsinki");
        assert_eq!(draft.aspect, Aspect::Portrait);
        assert_eq!(draft.issues, []);
        assert_eq!(draft.active_job_id, None);
        assert!(matches!(fx.sink.take()[..], [AppEvent::DraftsChanged]));
    }

    #[test]
    fn set_items_replaces_in_order_without_duplicates() {
        let fx = fixture();
        let [a, b, c, d] = fx.photos[..] else {
            unreachable!()
        };
        let conn = fx.db.lock();
        let draft = create(&conn, &fx.sink, "t", Aspect::Square, &[a, b]).unwrap();
        let updated = set_items(&conn, &fx.sink, draft.id, &[d, b, d, c]).unwrap();
        assert_eq!(updated.photo_ids, [d, b, c]);
        assert_eq!(get(&conn, draft.id).unwrap().photo_ids, [d, b, c]);
        let emptied = set_items(&conn, &fx.sink, draft.id, &[]).unwrap();
        assert_eq!(emptied.issues, [DraftIssue::NoItems]);
        drop(conn);
    }

    #[test]
    fn set_items_with_unknown_photo_changes_nothing() {
        let fx = fixture();
        let [a, b, ..] = fx.photos[..] else {
            unreachable!()
        };
        let conn = fx.db.lock();
        let draft = create(&conn, &fx.sink, "t", Aspect::Square, &[a, b]).unwrap();
        fx.sink.take();
        assert!(matches!(
            set_items(&conn, &fx.sink, draft.id, &[b, PhotoId(999)]),
            Err(AppError::NotFound(_))
        ));
        assert_eq!(get(&conn, draft.id).unwrap().photo_ids, [a, b]);
        drop(conn);
        assert!(fx.sink.take().is_empty());
    }

    #[test]
    fn issues_reflect_photo_availability() {
        let fx = fixture();
        let conn = fx.db.lock();
        let missing = insert_photo(&conn, "/lib/gone.jpg", "missing");
        let draft = create(
            &conn,
            &fx.sink,
            "t",
            Aspect::Square,
            &[fx.photos[0], missing],
        )
        .unwrap();
        drop(conn);
        assert_eq!(
            draft.issues,
            [DraftIssue::PhotoUnavailable { photo_id: missing }]
        );
    }

    #[test]
    fn update_patches_only_given_fields() {
        let fx = fixture();
        let conn = fx.db.lock();
        let draft = create(&conn, &fx.sink, "t", Aspect::Square, &fx.photos[..2]).unwrap();
        let patch = DraftPatch {
            caption: Some("#helsinki".into()),
            ..DraftPatch::default()
        };
        let updated = update(&conn, &fx.sink, draft.id, &patch).unwrap();
        drop(conn);
        assert_eq!(updated.title, "t");
        assert_eq!(updated.caption, "#helsinki");
        assert_eq!(updated.aspect, Aspect::Square);
        assert!(matches!(
            update(&fx.db.lock(), &fx.sink, DraftId(999), &patch),
            Err(AppError::NotFound(_))
        ));
    }

    #[test]
    fn active_job_blocks_delete_until_it_finishes() {
        let fx = fixture();
        let conn = fx.db.lock();
        let draft = create(&conn, &fx.sink, "t", Aspect::Square, &fx.photos[..2]).unwrap();
        let job = insert_job(&conn, draft.id, JobState::AwaitingApproval);
        assert_eq!(get(&conn, draft.id).unwrap().active_job_id, Some(job));
        assert_eq!(list(&conn).unwrap()[0].active_job_id, Some(job));
        assert!(matches!(
            delete(&conn, &fx.sink, draft.id),
            Err(AppError::Conflict(_))
        ));

        conn.execute(
            "UPDATE publish_job SET state = ?2 WHERE id = ?1",
            params![job, JobState::Published.as_str()],
        )
        .unwrap();
        assert_eq!(get(&conn, draft.id).unwrap().active_job_id, None);
        delete(&conn, &fx.sink, draft.id).unwrap();
        assert!(matches!(get(&conn, draft.id), Err(AppError::NotFound(_))));
        drop(conn);
    }

    #[test]
    fn snapshot_freezes_current_recipes() {
        let fx = fixture();
        let [a, b, ..] = fx.photos[..] else {
            unreachable!()
        };
        let conn = fx.db.lock();
        let edited = EditRecipe {
            quarter_turns: 2,
            crop: CropRect {
                x: 0.2,
                y: 0.0,
                width: 0.5,
                height: 1.0,
            },
            ..EditRecipe::default()
        };
        save_recipe(&conn, &fx.sink, a, &edited).unwrap();
        let draft = create(&conn, &fx.sink, "Trip", Aspect::Landscape, &[b, a]).unwrap();
        update(
            &conn,
            &fx.sink,
            draft.id,
            &DraftPatch {
                caption: Some("hello".into()),
                ..DraftPatch::default()
            },
        )
        .unwrap();

        let snapshot = load_snapshot(&conn, draft.id).unwrap();
        save_recipe(&conn, &fx.sink, a, &EditRecipe::default()).unwrap();
        update(
            &conn,
            &fx.sink,
            draft.id,
            &DraftPatch {
                caption: Some("changed".into()),
                ..DraftPatch::default()
            },
        )
        .unwrap();
        drop(conn);

        let stored: JobSnapshot =
            serde_json::from_str(&serde_json::to_string(&snapshot).unwrap()).unwrap();
        assert_eq!(stored, snapshot);
        assert_eq!(snapshot.title, "Trip");
        assert_eq!(snapshot.caption, "hello");
        assert_eq!(snapshot.aspect, Aspect::Landscape);
        let items: Vec<_> = snapshot
            .items
            .iter()
            .map(|i| (i.photo_id, i.source_path.as_str(), i.recipe))
            .collect();
        assert_eq!(
            items,
            [
                (b, "/lib/1.jpg", EditRecipe::default()),
                (a, "/lib/0.jpg", edited)
            ]
        );
    }

    fn location(id: &str, name: &str) -> PostLocation {
        PostLocation {
            id: LocationId::try_from(id.to_owned()).unwrap(),
            name: name.to_owned(),
        }
    }

    #[test]
    fn saving_a_known_location_renames_it_and_moves_it_up() {
        let fx = fixture();
        let conn = fx.db.lock();
        save_location(&conn, &fx.sink, &location("1", "Aalto")).unwrap();
        save_location(&conn, &fx.sink, &location("2", "Fazer")).unwrap();
        assert_eq!(
            list_locations(&conn).unwrap(),
            [location("2", "Fazer"), location("1", "Aalto")]
        );
        save_location(&conn, &fx.sink, &location("1", "Café Aalto")).unwrap();
        assert_eq!(
            list_locations(&conn).unwrap(),
            [location("1", "Café Aalto"), location("2", "Fazer")]
        );
        drop(conn);
    }

    #[test]
    fn choosing_a_location_sets_it_and_moves_it_up() {
        let fx = fixture();
        let conn = fx.db.lock();
        let draft = create(&conn, &fx.sink, "t", Aspect::Square, &fx.photos[..1]).unwrap();
        assert_eq!(draft.location, None);
        save_location(&conn, &fx.sink, &location("1", "Aalto")).unwrap();
        save_location(&conn, &fx.sink, &location("2", "Fazer")).unwrap();
        fx.sink.take();

        let one = location("1", "Aalto");
        let set = set_location(&conn, &fx.sink, draft.id, Some(&one.id)).unwrap();
        assert_eq!(set.location, Some(one.clone()));
        assert_eq!(get(&conn, draft.id).unwrap().location, Some(one.clone()));
        assert_eq!(list_locations(&conn).unwrap().first(), Some(&one));
        assert!(matches!(
            fx.sink.take()[..],
            [AppEvent::DraftsChanged, AppEvent::LocationsChanged]
        ));

        let cleared = set_location(&conn, &fx.sink, draft.id, None).unwrap();
        assert_eq!(cleared.location, None);
        drop(conn);
    }

    #[test]
    fn unknown_location_or_draft_changes_nothing() {
        let fx = fixture();
        let conn = fx.db.lock();
        let draft = create(&conn, &fx.sink, "t", Aspect::Square, &fx.photos[..1]).unwrap();
        let known = location("1", "Aalto");
        save_location(&conn, &fx.sink, &known).unwrap();
        set_location(&conn, &fx.sink, draft.id, Some(&known.id)).unwrap();
        fx.sink.take();

        let unknown = location("9", "?");
        assert!(matches!(
            set_location(&conn, &fx.sink, draft.id, Some(&unknown.id)),
            Err(AppError::NotFound(_))
        ));
        assert!(matches!(
            set_location(&conn, &fx.sink, DraftId(999), Some(&known.id)),
            Err(AppError::NotFound(_))
        ));
        assert_eq!(get(&conn, draft.id).unwrap().location, Some(known));
        drop(conn);
        assert!(fx.sink.take().is_empty());
    }

    #[test]
    fn deleting_a_location_clears_drafts_but_not_snapshots() {
        let fx = fixture();
        let conn = fx.db.lock();
        let draft = create(&conn, &fx.sink, "t", Aspect::Square, &fx.photos[..1]).unwrap();
        let aalto = location("1", "Aalto");
        save_location(&conn, &fx.sink, &aalto).unwrap();
        set_location(&conn, &fx.sink, draft.id, Some(&aalto.id)).unwrap();
        let snapshot = load_snapshot(&conn, draft.id).unwrap();
        assert_eq!(snapshot.location, Some(aalto.clone()));

        delete_location(&conn, &fx.sink, &aalto.id).unwrap();
        assert_eq!(get(&conn, draft.id).unwrap().location, None);
        assert_eq!(list_locations(&conn).unwrap(), []);
        assert_eq!(snapshot.location, Some(aalto.clone()));
        assert!(matches!(
            delete_location(&conn, &fx.sink, &aalto.id),
            Err(AppError::NotFound(_))
        ));
        drop(conn);
    }

    #[test]
    fn snapshots_without_a_location_still_load() {
        let json = r#"{"title":"t","caption":"","aspect":"square","items":[]}"#;
        let snapshot: JobSnapshot = serde_json::from_str(json).unwrap();
        assert_eq!(snapshot.location, None);
    }
}
