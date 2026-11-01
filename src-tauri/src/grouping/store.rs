//! Group persistence. Every operation runs in one transaction and leaves two invariants:
//! a photo belongs to at most one group (the `group_id` column), and no group is empty.

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

use crate::error::{AppError, AppResult};
use crate::grouping::cluster::{ClusterInput, ClusterParams, cluster, group_label, parse_shot_at};
use crate::grouping::{GroupKind, GroupSummary};
use crate::ids::{GroupId, PhotoId};
use crate::library::features::dhash_from_hex;
use crate::settings;

/// Rebuilds automatic groups from every ready photo that is not in a manual group. An
/// automatic group whose membership is unchanged keeps its id, so running this twice is a
/// no-op.
pub fn regroup(conn: &mut Connection, params: &ClusterParams) -> AppResult<()> {
    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE photo SET group_id = NULL
         WHERE import_state != 'ready'
           AND group_id IN (SELECT id FROM photo_group WHERE kind = 'auto')",
        [],
    )?;
    let inputs = tx
        .prepare(
            "SELECT p.id, p.shot_at, p.gps_lat, p.gps_lon, p.dhash
             FROM photo p LEFT JOIN photo_group g ON g.id = p.group_id
             WHERE p.import_state = 'ready' AND (g.kind IS NULL OR g.kind = 'auto')
             ORDER BY p.shot_at IS NULL, p.shot_at, p.source_path",
        )?
        .query_map([], |row| {
            let lat: Option<f64> = row.get(2)?;
            let lon: Option<f64> = row.get(3)?;
            Ok(ClusterInput {
                id: row.get(0)?,
                shot_at: row
                    .get::<_, Option<String>>(1)?
                    .as_deref()
                    .and_then(parse_shot_at),
                gps: lat.zip(lon),
                dhash: row
                    .get::<_, Option<String>>(4)?
                    .as_deref()
                    .and_then(dhash_from_hex),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let times: HashMap<PhotoId, _> = inputs.iter().map(|p| (p.id, p.shot_at)).collect();

    let mut existing: HashMap<Vec<PhotoId>, GroupId> = HashMap::new();
    for (group_id, members) in auto_memberships(&tx)? {
        existing.insert(members, group_id);
    }

    let created_at = now_text()?;
    for members in cluster(&inputs, params) {
        let time_of = |id: Option<&PhotoId>| id.and_then(|id| times.get(id).copied().flatten());
        let (name, day) = group_label(time_of(members.first()), time_of(members.last()));
        let mut key = members.clone();
        key.sort_unstable();
        let group_id = if let Some(id) = existing.remove(&key) {
            tx.execute(
                "UPDATE photo_group SET name = ?2, day = ?3 WHERE id = ?1",
                params![id, name, day],
            )?;
            id
        } else {
            tx.query_row(
                "INSERT INTO photo_group (name, kind, day, created_at)
                 VALUES (?1, 'auto', ?2, ?3) RETURNING id",
                params![name, day, created_at],
                |row| row.get(0),
            )?
        };
        let mut assign =
            tx.prepare_cached("UPDATE photo SET group_id = ?2, group_order = ?3 WHERE id = ?1")?;
        for (order, id) in (0_i64..).zip(&members) {
            assign.execute(params![id, group_id, order])?;
        }
    }
    prune_empty(&tx)?;
    tx.commit()?;
    Ok(())
}

/// `regroup` with the thresholds from the saved settings.
pub fn regroup_with_saved_settings(conn: &mut Connection) -> AppResult<()> {
    let params = ClusterParams::from(&settings::load(conn)?);
    regroup(conn, &params)
}

fn auto_memberships(tx: &Transaction<'_>) -> AppResult<HashMap<GroupId, Vec<PhotoId>>> {
    let mut members: HashMap<GroupId, Vec<PhotoId>> = HashMap::new();
    let mut stmt = tx.prepare(
        "SELECT p.group_id, p.id FROM photo p JOIN photo_group g ON g.id = p.group_id
         WHERE g.kind = 'auto' ORDER BY p.group_id, p.id",
    )?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    for row in rows {
        let (group_id, photo_id) = row?;
        members.entry(group_id).or_default().push(photo_id);
    }
    Ok(members)
}

/// Deletes every group that has no photos left.
pub fn prune_empty(conn: &Connection) -> AppResult<usize> {
    Ok(conn.execute(
        "DELETE FROM photo_group
         WHERE id NOT IN (SELECT group_id FROM photo WHERE group_id IS NOT NULL)",
        [],
    )?)
}

/// Groups ordered by day, then by their first shot. Cover is the first picked photo, or
/// the first photo; the recommendation is the sharpest ready photo.
/// Photos in the snapshot of any publish job but a cancelled one: queued, published, failed
/// or awaiting review alike, since each already has the user's attention in the queue.
pub const POSTED_PHOTO_IDS: &str = "SELECT json_extract(item.value, '$.photoId')
     FROM publish_job j, json_each(j.snapshot_json, '$.items') item
     WHERE j.state != 'cancelled'";

pub fn list_groups(conn: &Connection) -> AppResult<Vec<GroupSummary>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT g.id, g.name, g.kind, g.day,
           COUNT(p.id) AS photo_count,
           COALESCE(SUM(p.status = 'picked'), 0) AS picked_count,
           (SELECT c.id FROM photo c WHERE c.group_id = g.id
             ORDER BY c.status != 'picked', c.group_order, c.id LIMIT 1) AS cover,
           (SELECT r.id FROM photo r
             WHERE r.group_id = g.id AND r.import_state = 'ready' AND r.sharpness IS NOT NULL
             ORDER BY r.sharpness DESC, r.group_order, r.id LIMIT 1) AS recommended,
           MIN(p.shot_at) AS first_shot,
           COUNT(p.id) > 0 AND SUM(p.hidden) = COUNT(p.id) AS hidden,
           EXISTS (SELECT 1 FROM photo h
             WHERE h.group_id = g.id AND h.id IN ({POSTED_PHOTO_IDS})) AS posted
         FROM photo_group g LEFT JOIN photo p ON p.group_id = g.id
         GROUP BY g.id
         ORDER BY g.day IS NULL, g.day, first_shot IS NULL, first_shot, g.id"
    ))?;
    let groups = stmt
        .query_map([], |row| {
            Ok(GroupSummary {
                id: row.get("id")?,
                name: row.get("name")?,
                kind: row.get("kind")?,
                day: row.get("day")?,
                photo_count: row.get("photo_count")?,
                picked_count: row.get("picked_count")?,
                cover_photo_id: row.get("cover")?,
                recommended_photo_id: row.get("recommended")?,
                hidden: row.get("hidden")?,
                posted: row.get("posted")?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(groups)
}

/// Moves every photo of `group_ids` into the first group, which becomes manual and is
/// re-sorted by time. The others are deleted.
pub fn merge_groups(conn: &mut Connection, group_ids: &[GroupId]) -> AppResult<GroupId> {
    let ids = dedupe(group_ids);
    let (&target, rest) = ids
        .split_first()
        .filter(|(_, rest)| !rest.is_empty())
        .ok_or_else(|| AppError::Invalid("merging needs at least two groups".to_owned()))?;
    let tx = conn.transaction()?;
    for &id in &ids {
        ensure_group(&tx, id)?;
    }
    for &id in rest {
        tx.execute(
            "UPDATE photo SET group_id = ?1 WHERE group_id = ?2",
            params![target, id],
        )?;
        tx.execute("DELETE FROM photo_group WHERE id = ?1", [id])?;
    }
    set_manual(&tx, target)?;
    renumber(&tx, target, Order::Time)?;
    tx.commit()?;
    Ok(target)
}

/// Moves `at_photo` and every photo after it into a new manual group. Splitting at the
/// first photo would leave the original empty, so it is rejected.
pub fn split_group(
    conn: &mut Connection,
    group_id: GroupId,
    at_photo: PhotoId,
) -> AppResult<GroupId> {
    let tx = conn.transaction()?;
    ensure_group(&tx, group_id)?;
    let at_order: i64 = tx
        .query_row(
            "SELECT group_order FROM photo WHERE id = ?1 AND group_id = ?2",
            params![at_photo, group_id],
            |row| row.get(0),
        )
        .optional()?
        .ok_or_else(|| AppError::Invalid(format!("photo {at_photo} is not in group {group_id}")))?;
    let before: i64 = tx.query_row(
        "SELECT COUNT(*) FROM photo WHERE group_id = ?1 AND group_order < ?2",
        params![group_id, at_order],
        |row| row.get(0),
    )?;
    if before == 0 {
        return Err(AppError::Invalid(
            "cannot split a group at its first photo".to_owned(),
        ));
    }
    let new_group = insert_manual(&tx)?;
    tx.execute(
        "UPDATE photo SET group_id = ?1 WHERE group_id = ?2 AND group_order >= ?3",
        params![new_group, group_id, at_order],
    )?;
    set_manual(&tx, group_id)?;
    renumber(&tx, group_id, Order::Current)?;
    renumber(&tx, new_group, Order::Current)?;
    relabel(&tx, new_group)?;
    tx.commit()?;
    Ok(new_group)
}

/// Moves photos into `target`, or a new manual group when `None`. Every group that gains
/// or loses photos becomes manual; groups left empty are deleted.
pub fn move_photos(
    conn: &mut Connection,
    photo_ids: &[PhotoId],
    target: Option<GroupId>,
) -> AppResult<GroupId> {
    let ids = dedupe(photo_ids);
    if ids.is_empty() {
        return Err(AppError::Invalid("no photos to move".to_owned()));
    }
    let tx = conn.transaction()?;
    let mut sources = Vec::new();
    for &id in &ids {
        let group: Option<GroupId> = tx
            .query_row("SELECT group_id FROM photo WHERE id = ?1", [id], |row| {
                row.get(0)
            })
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("photo {id}")))?;
        sources.extend(group);
    }
    let (target, created) = match target {
        Some(id) => {
            ensure_group(&tx, id)?;
            (id, false)
        }
        None => (insert_manual(&tx)?, true),
    };
    for &id in &ids {
        tx.execute(
            "UPDATE photo SET group_id = ?1 WHERE id = ?2",
            params![target, id],
        )?;
    }
    set_manual(&tx, target)?;
    renumber(&tx, target, Order::Time)?;
    for source in dedupe(&sources) {
        if source != target {
            set_manual(&tx, source)?;
            renumber(&tx, source, Order::Current)?;
        }
    }
    if created {
        relabel(&tx, target)?;
    }
    prune_empty(&tx)?;
    tx.commit()?;
    Ok(target)
}

/// Hides every photo of the group from the unhandled list, or shows them again.
pub fn set_group_hidden(conn: &Connection, group_id: GroupId, hidden: bool) -> AppResult<()> {
    if conn
        .query_row(
            "SELECT 1 FROM photo_group WHERE id = ?1",
            [group_id],
            |_| Ok(()),
        )
        .optional()?
        .is_none()
    {
        return Err(AppError::NotFound(format!("group {group_id}")));
    }
    conn.execute(
        "UPDATE photo SET hidden = ?2 WHERE group_id = ?1",
        params![group_id, hidden],
    )?;
    Ok(())
}

/// `name` must already be validated.
pub fn rename_group(conn: &Connection, group_id: GroupId, name: &str) -> AppResult<()> {
    let changed = conn.execute(
        "UPDATE photo_group SET name = ?2, kind = 'manual' WHERE id = ?1",
        params![group_id, name],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("group {group_id}")));
    }
    Ok(())
}

fn dedupe<T: PartialEq + Copy>(items: &[T]) -> Vec<T> {
    let mut out = Vec::with_capacity(items.len());
    for &item in items {
        if !out.contains(&item) {
            out.push(item);
        }
    }
    out
}

fn ensure_group(tx: &Transaction<'_>, id: GroupId) -> AppResult<()> {
    tx.query_row("SELECT 1 FROM photo_group WHERE id = ?1", [id], |_| Ok(()))
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("group {id}")))
}

fn set_manual(tx: &Transaction<'_>, id: GroupId) -> AppResult<()> {
    tx.execute(
        "UPDATE photo_group SET kind = ?2 WHERE id = ?1",
        params![id, GroupKind::Manual],
    )?;
    Ok(())
}

/// Creates an unnamed manual group; callers `relabel` it once its photos are in.
fn insert_manual(tx: &Transaction<'_>) -> AppResult<GroupId> {
    Ok(tx.query_row(
        "INSERT INTO photo_group (name, kind, day, created_at)
         VALUES ('', 'manual', NULL, ?1) RETURNING id",
        [now_text()?],
        |row| row.get(0),
    )?)
}

/// Names a group after the time range of its photos.
fn relabel(tx: &Transaction<'_>, id: GroupId) -> AppResult<()> {
    let (first, last): (Option<String>, Option<String>) = tx.query_row(
        "SELECT MIN(shot_at), MAX(shot_at) FROM photo WHERE group_id = ?1",
        [id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let (name, day) = group_label(
        first.as_deref().and_then(parse_shot_at),
        last.as_deref().and_then(parse_shot_at),
    );
    tx.execute(
        "UPDATE photo_group SET name = ?2, day = ?3 WHERE id = ?1",
        params![id, name, day],
    )?;
    Ok(())
}

#[derive(Debug, Clone, Copy)]
enum Order {
    /// Chronological, undated photos last.
    Time,
    /// Keep the existing order, closing gaps.
    Current,
}

fn renumber(tx: &Transaction<'_>, id: GroupId, order: Order) -> AppResult<()> {
    let sql = match order {
        Order::Time => {
            "SELECT id FROM photo WHERE group_id = ?1
             ORDER BY shot_at IS NULL, shot_at, source_path"
        }
        Order::Current => "SELECT id FROM photo WHERE group_id = ?1 ORDER BY group_order, id",
    };
    let members = tx
        .prepare(sql)?
        .query_map([id], |row| row.get(0))?
        .collect::<Result<Vec<PhotoId>, _>>()?;
    let mut update = tx.prepare_cached("UPDATE photo SET group_order = ?2 WHERE id = ?1")?;
    for (index, photo) in (0_i64..).zip(&members) {
        update.execute(params![photo, index])?;
    }
    Ok(())
}

fn now_text() -> AppResult<String> {
    OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .map_err(|err| AppError::Invalid(err.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;
    use crate::grouping::GroupKind;

    const PARAMS: ClusterParams = ClusterParams {
        time_gap_secs: 90,
        distance_m: 150.0,
        hash_distance: 18,
    };

    struct Fixture {
        db: Db,
    }

    impl Fixture {
        fn new() -> Self {
            let db = Db::open_in_memory().unwrap();
            db.lock()
                .execute(
                    "INSERT INTO library_root (id, path, added_at) VALUES (1, '/lib', 'now')",
                    [],
                )
                .unwrap();
            Self { db }
        }

        fn photo(&self, name: &str, shot_at: Option<&str>, state: &str) -> PhotoId {
            self.db
                .lock()
                .query_row(
                    "INSERT INTO photo (root_id, source_path, file_size, mtime_ms, fingerprint,
                       format, import_state, shot_at, dhash, sharpness)
                     VALUES (1, ?1, 1, 0, ?1, 'jpeg', ?2, ?3, '0000000000000000', 0.5)
                     RETURNING id",
                    params![format!("/lib/{name}"), state, shot_at],
                    |row| row.get(0),
                )
                .unwrap()
        }

        fn ready(&self, name: &str, shot_at: &str) -> PhotoId {
            self.photo(name, Some(shot_at), "ready")
        }

        fn regroup(&self) {
            regroup(&mut self.db.lock(), &PARAMS).unwrap();
        }

        /// A publish job in `state` whose snapshot holds `photo`.
        fn job(&self, photo: PhotoId, state: &str) {
            let snapshot = serde_json::json!({
                "title": "t", "caption": "", "aspect": "portrait",
                "items": [{"photoId": photo, "sourcePath": "/lib/x", "recipe": {}}],
            });
            self.db
                .lock()
                .execute(
                    "INSERT INTO publish_job (publisher, state, snapshot_json, progress_json,
                       created_at, updated_at)
                     VALUES ('mock', ?1, ?2, '{}', 'now', 'now')",
                    params![state, snapshot.to_string()],
                )
                .unwrap();
        }

        fn unhandled(&self) -> Vec<PhotoId> {
            let filter = crate::library::PhotoFilter {
                unhandled: Some(true),
                ..Default::default()
            };
            crate::library::repo::list_photos(
                &self.db.lock(),
                std::path::Path::new("/thumbs"),
                &filter,
            )
            .unwrap()
            .into_iter()
            .map(|photo| photo.id)
            .collect()
        }

        fn group(&self, id: GroupId) -> GroupSummary {
            self.groups().into_iter().find(|g| g.id == id).unwrap()
        }

        fn groups(&self) -> Vec<GroupSummary> {
            list_groups(&self.db.lock()).unwrap()
        }

        /// Group id, kind, name and members in group order, for every group.
        fn snapshot(&self) -> Vec<(GroupId, GroupKind, String, Vec<PhotoId>)> {
            self.groups()
                .into_iter()
                .map(|g| (g.id, g.kind, g.name.clone(), self.members(g.id)))
                .collect()
        }

        fn members(&self, group: GroupId) -> Vec<PhotoId> {
            self.db
                .lock()
                .prepare("SELECT id FROM photo WHERE group_id = ?1 ORDER BY group_order")
                .unwrap()
                .query_map([group], |row| row.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        }

        fn group_of(&self, photo: PhotoId) -> Option<GroupId> {
            self.db
                .lock()
                .query_row("SELECT group_id FROM photo WHERE id = ?1", [photo], |row| {
                    row.get(0)
                })
                .unwrap()
        }

        /// No empty groups, and each group's order is a gapless 0..n.
        fn assert_invariants(&self) {
            for group in self.groups() {
                assert!(group.photo_count > 0, "group {} is empty", group.id);
                let orders: Vec<i64> = self
                    .db
                    .lock()
                    .prepare("SELECT group_order FROM photo WHERE group_id = ?1 ORDER BY 1")
                    .unwrap()
                    .query_map([group.id], |row| row.get(0))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap();
                assert_eq!(
                    orders,
                    (0..i64::from(group.photo_count)).collect::<Vec<_>>()
                );
            }
        }
    }

    /// Two scenes of three shots each: 10:00 and 12:00.
    fn two_scenes(f: &Fixture) -> [PhotoId; 6] {
        [
            f.ready("a1.jpg", "2026-10-03T10:00:00"),
            f.ready("a2.jpg", "2026-10-03T10:00:20"),
            f.ready("a3.jpg", "2026-10-03T10:00:40"),
            f.ready("b1.jpg", "2026-10-03T12:00:00"),
            f.ready("b2.jpg", "2026-10-03T12:00:30"),
            f.ready("b3.jpg", "2026-10-03T12:01:00"),
        ]
    }

    #[test]
    fn regroup_is_idempotent() {
        let f = Fixture::new();
        let [a1, a2, a3, b1, b2, b3] = two_scenes(&f);
        f.photo("pending.jpg", None, "pending");
        f.regroup();
        let first = f.snapshot();
        assert_eq!(
            first
                .iter()
                .map(|(_, kind, name, members)| (*kind, name.as_str(), members.clone()))
                .collect::<Vec<_>>(),
            vec![
                (GroupKind::Auto, "2026-10-03 10:00", vec![a1, a2, a3]),
                (GroupKind::Auto, "2026-10-03 12:00–12:01", vec![b1, b2, b3]),
            ]
        );
        f.regroup();
        assert_eq!(f.snapshot(), first);
        f.assert_invariants();
    }

    #[test]
    fn regroup_keeps_manual_groups_and_drops_photos_that_are_no_longer_ready() {
        let f = Fixture::new();
        let [a1, a2, a3, b1, b2, b3] = two_scenes(&f);
        f.regroup();
        let scene_a = f.group_of(a1).unwrap();
        rename_group(&f.db.lock(), scene_a, "Helsinki").unwrap();

        let a4 = f.ready("a4.jpg", "2026-10-03T10:01:00");
        let undated = f.photo("undated.png", None, "ready");
        f.db.lock()
            .execute(
                "UPDATE photo SET import_state = 'missing' WHERE id = ?1",
                [b3],
            )
            .unwrap();
        f.regroup();

        let groups = f.snapshot();
        assert_eq!(groups.len(), 4);
        assert_eq!(
            f.members(scene_a),
            vec![a1, a2, a3],
            "manual group untouched"
        );
        assert_eq!(
            f.members(f.group_of(a4).unwrap()),
            vec![a4],
            "never joins manual"
        );
        assert_eq!(f.members(f.group_of(b1).unwrap()), vec![b1, b2]);
        assert_eq!(f.group_of(b3), None);
        let undated_group = f.group_of(undated).unwrap();
        assert!(
            groups
                .iter()
                .any(|(id, _, name, _)| *id == undated_group && name == "日時不明")
        );
        f.assert_invariants();
    }

    #[test]
    fn merge_combines_into_first_group_sorted_by_time() {
        let f = Fixture::new();
        let [a1, a2, a3, b1, b2, b3] = two_scenes(&f);
        f.regroup();
        let (a, b) = (f.group_of(a1).unwrap(), f.group_of(b1).unwrap());

        let merged = merge_groups(&mut f.db.lock(), &[b, a, b]).unwrap();

        assert_eq!(merged, b);
        assert_eq!(f.members(b), vec![a1, a2, a3, b1, b2, b3]);
        let groups = f.groups();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].kind, GroupKind::Manual);
        f.assert_invariants();
    }

    #[test]
    fn merge_rejects_bad_input() {
        let f = Fixture::new();
        let [a1, ..] = two_scenes(&f);
        f.regroup();
        let a = f.group_of(a1).unwrap();
        assert!(matches!(
            merge_groups(&mut f.db.lock(), &[a, a]),
            Err(AppError::Invalid(_))
        ));
        assert!(matches!(
            merge_groups(&mut f.db.lock(), &[a, GroupId(999)]),
            Err(AppError::NotFound(_))
        ));
        assert_eq!(f.members(a).len(), 3, "failed merge changes nothing");
    }

    #[test]
    fn split_moves_the_tail_into_a_new_manual_group() {
        let f = Fixture::new();
        let [a1, a2, a3, b1, ..] = two_scenes(&f);
        f.regroup();
        let a = f.group_of(a1).unwrap();

        let tail = split_group(&mut f.db.lock(), a, a2).unwrap();

        assert_eq!(f.members(a), vec![a1]);
        assert_eq!(f.members(tail), vec![a2, a3]);
        let kinds: HashMap<GroupId, (GroupKind, String)> = f
            .groups()
            .into_iter()
            .map(|g| (g.id, (g.kind, g.name)))
            .collect();
        assert_eq!(kinds[&a].0, GroupKind::Manual);
        assert_eq!(
            kinds[&tail],
            (GroupKind::Manual, "2026-10-03 10:00".to_owned())
        );
        assert!(matches!(
            split_group(&mut f.db.lock(), a, a1),
            Err(AppError::Invalid(_))
        ));
        assert!(matches!(
            split_group(&mut f.db.lock(), a, b1),
            Err(AppError::Invalid(_))
        ));
        f.assert_invariants();
    }

    #[test]
    fn move_into_existing_group_marks_both_manual_and_deletes_emptied_groups() {
        let f = Fixture::new();
        let [a1, a2, a3, b1, b2, b3] = two_scenes(&f);
        f.regroup();
        let (a, b) = (f.group_of(a1).unwrap(), f.group_of(b1).unwrap());

        assert_eq!(
            move_photos(&mut f.db.lock(), &[b3, b1], Some(a)).unwrap(),
            a
        );
        assert_eq!(f.members(a), vec![a1, a2, a3, b1, b3]);
        assert_eq!(f.members(b), vec![b2]);
        assert!(f.groups().iter().all(|g| g.kind == GroupKind::Manual));

        move_photos(&mut f.db.lock(), &[b2], Some(a)).unwrap();
        assert_eq!(f.groups().len(), 1, "emptied group deleted");
        f.assert_invariants();
    }

    #[test]
    fn move_into_new_group_names_it_after_its_photos() {
        let f = Fixture::new();
        let [a1, _, _, b1, b2, _] = two_scenes(&f);
        f.regroup();
        let a = f.group_of(a1).unwrap();

        let created = move_photos(&mut f.db.lock(), &[b2, b1], None).unwrap();

        assert_eq!(f.members(created), vec![b1, b2]);
        let group = f.groups().into_iter().find(|g| g.id == created).unwrap();
        assert_eq!(group.name, "2026-10-03 12:00");
        assert_eq!(group.day.as_deref(), Some("2026-10-03"));
        assert_eq!(group.kind, GroupKind::Manual);
        assert_eq!(
            f.groups().iter().find(|g| g.id == a).unwrap().kind,
            GroupKind::Auto
        );
        assert!(matches!(
            move_photos(&mut f.db.lock(), &[PhotoId(999)], None),
            Err(AppError::NotFound(_))
        ));
        f.assert_invariants();
    }

    #[test]
    fn summary_reports_counts_cover_and_recommendation() {
        let f = Fixture::new();
        let [a1, a2, a3, ..] = two_scenes(&f);
        f.regroup();
        let conn = f.db.lock();
        conn.execute("UPDATE photo SET sharpness = 0.9 WHERE id = ?1", [a3])
            .unwrap();
        let cover_before = list_groups(&conn).unwrap()[0].cover_photo_id;
        conn.execute("UPDATE photo SET status = 'picked' WHERE id = ?1", [a2])
            .unwrap();
        let group = list_groups(&conn).unwrap().remove(0);
        drop(conn);

        assert_eq!(cover_before, Some(a1));
        assert_eq!(group.photo_count, 3);
        assert_eq!(group.picked_count, 1);
        assert_eq!(group.cover_photo_id, Some(a2));
        assert_eq!(group.recommended_photo_id, Some(a3));
    }

    #[test]
    fn a_group_is_done_once_hidden_or_posted_from() {
        let f = Fixture::new();
        let [a1, a2, a3, b1, b2, b3] = two_scenes(&f);
        f.regroup();
        let (a, b) = (f.group_of(a1).unwrap(), f.group_of(b1).unwrap());
        assert_eq!(f.unhandled(), vec![a1, a2, a3, b1, b2, b3]);

        set_group_hidden(&f.db.lock(), a, true).unwrap();
        f.job(b2, "published");
        f.job(a1, "cancelled");

        assert!(f.group(a).hidden && !f.group(a).posted);
        assert!(!f.group(b).hidden && f.group(b).posted);
        assert_eq!(f.unhandled(), Vec::<PhotoId>::new());

        set_group_hidden(&f.db.lock(), a, false).unwrap();
        assert!(!f.group(a).hidden);
        assert_eq!(f.unhandled(), vec![a1, a2, a3]);
    }

    #[test]
    fn hiding_survives_regrouping() {
        let f = Fixture::new();
        let [a1, ..] = two_scenes(&f);
        f.regroup();
        let group = f.group_of(a1).unwrap();
        set_group_hidden(&f.db.lock(), group, true).unwrap();

        f.regroup();

        assert!(f.group(f.group_of(a1).unwrap()).hidden);
    }

    #[test]
    fn hiding_an_unknown_group_is_rejected() {
        let f = Fixture::new();
        assert!(matches!(
            set_group_hidden(&f.db.lock(), GroupId(999), true),
            Err(AppError::NotFound(_))
        ));
    }
}
