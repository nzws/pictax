//! SQL for library roots and photos.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, Row, params};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

use crate::error::{AppError, AppResult};
use crate::grouping::store as groups;
use crate::ids::{PhotoId, RootId};
use crate::library::thumbs::thumb_path;
use crate::library::{
    DaySummary, ImportState, LibraryRoot, PhotoDetail, PhotoFilter, PhotoFormat, PhotoSummary,
    PickStatus,
};

const ROOT_SELECT: &str = "
    SELECT r.id, r.path, r.added_at,
      (SELECT COUNT(*) FROM photo p
        WHERE p.root_id = r.id AND p.import_state != 'missing') AS photo_count
    FROM library_root r";

fn root_from_row(row: &Row<'_>) -> rusqlite::Result<LibraryRoot> {
    Ok(LibraryRoot {
        id: row.get("id")?,
        path: row.get("path")?,
        added_at: row.get("added_at")?,
        photo_count: row.get("photo_count")?,
    })
}

/// Registers `path` as a root, or returns the existing root with that path. A photo
/// belongs to exactly one root, so a folder inside or around an existing root is
/// rejected. `path` must be canonical, as stored paths are.
pub fn add_root(conn: &Connection, path: &str) -> AppResult<LibraryRoot> {
    let new = Path::new(path);
    for root in list_roots(conn)? {
        let existing = Path::new(&root.path);
        if existing == new {
            return Ok(root);
        }
        if new.starts_with(existing) || existing.starts_with(new) {
            return Err(AppError::Invalid(format!(
                "{path} overlaps the library folder {}. A photo can belong to only one \
                 library folder, so remove that folder first or choose one outside it.",
                root.path
            )));
        }
    }
    let now = now_text()?;
    conn.execute(
        "INSERT INTO library_root (path, added_at) VALUES (?1, ?2) ON CONFLICT (path) DO NOTHING",
        (path, now),
    )?;
    Ok(conn.query_row(
        &format!("{ROOT_SELECT} WHERE r.path = ?1"),
        [path],
        root_from_row,
    )?)
}

pub fn get_root(conn: &Connection, id: RootId) -> AppResult<LibraryRoot> {
    conn.query_row(
        &format!("{ROOT_SELECT} WHERE r.id = ?1"),
        [id],
        root_from_row,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("library root {id}")))
}

pub fn list_roots(conn: &Connection) -> AppResult<Vec<LibraryRoot>> {
    let mut stmt = conn.prepare(&format!("{ROOT_SELECT} ORDER BY r.path"))?;
    let roots = stmt
        .query_map([], root_from_row)?
        .collect::<Result<_, _>>()?;
    Ok(roots)
}

/// Roots whose last import did not finish, or that still hold photos awaiting analysis.
pub fn roots_to_resume(conn: &Connection) -> AppResult<Vec<LibraryRoot>> {
    let mut stmt = conn.prepare(&format!(
        "{ROOT_SELECT}
         WHERE r.last_import_completed_at IS NULL
           OR EXISTS (SELECT 1 FROM photo p
                      WHERE p.root_id = r.id AND p.import_state = 'pending')
         ORDER BY r.path"
    ))?;
    let roots = stmt
        .query_map([], root_from_row)?
        .collect::<Result<_, _>>()?;
    Ok(roots)
}

/// Clears the completion mark before an import changes anything, so a crash part way
/// leaves the root marked for resuming.
pub fn mark_import_started(conn: &Connection, root: RootId) -> AppResult<()> {
    conn.execute(
        "UPDATE library_root SET last_import_completed_at = NULL WHERE id = ?1",
        [root],
    )?;
    Ok(())
}

pub fn mark_import_completed(conn: &Connection, root: RootId) -> AppResult<()> {
    conn.execute(
        "UPDATE library_root SET last_import_completed_at = ?2 WHERE id = ?1",
        params![root, now_text()?],
    )?;
    Ok(())
}

fn now_text() -> AppResult<String> {
    OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .map_err(|err| AppError::Invalid(err.to_string()))
}

#[derive(Debug, Default)]
pub struct RemovedRoot {
    pub photo_ids: Vec<PhotoId>,
    /// Fingerprints of removed photos that no remaining photo shares, whose cached
    /// proxies can go.
    pub orphaned_fingerprints: Vec<String>,
}

/// Deletes a root and, through the foreign key cascade, its photos, then any group left
/// empty.
pub fn remove_root(conn: &mut Connection, id: RootId) -> AppResult<RemovedRoot> {
    let tx = conn.transaction()?;
    let removed: Vec<(PhotoId, String)> = tx
        .prepare("SELECT id, fingerprint FROM photo WHERE root_id = ?1")?
        .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    if tx.execute("DELETE FROM library_root WHERE id = ?1", [id])? == 0 {
        return Err(AppError::NotFound(format!("library root {id}")));
    }
    groups::prune_empty(&tx)?;
    let remaining: HashSet<String> = tx
        .prepare("SELECT DISTINCT fingerprint FROM photo")?
        .query_map([], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    tx.commit()?;
    let mut orphaned: Vec<String> = removed
        .iter()
        .map(|(_, fp)| fp)
        .filter(|fp| !fp.is_empty() && !remaining.contains(*fp))
        .cloned()
        .collect();
    orphaned.sort();
    orphaned.dedup();
    Ok(RemovedRoot {
        photo_ids: removed.into_iter().map(|(id, _)| id).collect(),
        orphaned_fingerprints: orphaned,
    })
}

/// What the database knows about a file from the previous scan.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KnownFile {
    pub size: i64,
    pub mtime_ms: i64,
    pub fingerprint: String,
    pub state: ImportState,
}

pub fn known_files(conn: &Connection, root: RootId) -> AppResult<HashMap<PathBuf, KnownFile>> {
    let mut stmt = conn.prepare(
        "SELECT source_path, file_size, mtime_ms, fingerprint, import_state
         FROM photo WHERE root_id = ?1",
    )?;
    let rows = stmt
        .query_map([root], |row| {
            Ok((
                PathBuf::from(row.get::<_, String>(0)?),
                KnownFile {
                    size: row.get(1)?,
                    mtime_ms: row.get(2)?,
                    fingerprint: row.get(3)?,
                    state: row.get(4)?,
                },
            ))
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

/// A new or changed file to (re)record. Unchanged metadata such as status, rating and group
/// survive the upsert. Its fingerprint is cleared until analysis hashes the new content.
#[derive(Debug, Clone)]
pub struct ScannedFile {
    pub path: PathBuf,
    pub size: i64,
    pub mtime_ms: i64,
    pub format: PhotoFormat,
    pub state: ImportState,
}

/// Applies one scan of `root`: upserts `scanned` and marks `missing` paths. A row owned by
/// another root is left alone. Returns the ids of every row it touched.
pub fn apply_scan(
    conn: &mut Connection,
    root: RootId,
    scanned: &[ScannedFile],
    missing: &[PathBuf],
) -> AppResult<Vec<PhotoId>> {
    let tx = conn.transaction()?;
    let mut touched = Vec::with_capacity(scanned.len() + missing.len());
    {
        let mut upsert = tx.prepare(
            "INSERT INTO photo
               (root_id, source_path, file_size, mtime_ms, fingerprint, format, import_state)
             VALUES (?1, ?2, ?3, ?4, '', ?5, ?6)
             ON CONFLICT (source_path) DO UPDATE SET
               file_size = excluded.file_size,
               mtime_ms = excluded.mtime_ms,
               fingerprint = excluded.fingerprint,
               format = excluded.format,
               import_state = excluded.import_state,
               import_error = NULL
             WHERE photo.root_id = excluded.root_id
             RETURNING id",
        )?;
        for file in scanned {
            let id: Option<PhotoId> = upsert
                .query_row(
                    params![
                        root,
                        path_text(&file.path)?,
                        file.size,
                        file.mtime_ms,
                        file.format,
                        file.state,
                    ],
                    |row| row.get(0),
                )
                .optional()?;
            touched.extend(id);
        }
        let mut mark = tx.prepare(
            "UPDATE photo SET import_state = 'missing'
             WHERE source_path = ?1 AND root_id = ?2 AND import_state != 'missing'
             RETURNING id",
        )?;
        for path in missing {
            if let Some(id) = mark
                .query_row(params![path_text(path)?, root], |row| row.get(0))
                .optional()?
            {
                touched.push(id);
            }
        }
    }
    tx.commit()?;
    Ok(touched)
}

fn path_text(path: &Path) -> AppResult<&str> {
    path.to_str()
        .ok_or_else(|| AppError::Invalid(format!("path is not UTF-8: {}", path.display())))
}

/// A photo waiting for its fingerprint, metadata and thumbnail, identified by the file
/// version the scan recorded.
#[derive(Debug, Clone)]
pub struct PendingPhoto {
    pub id: PhotoId,
    pub path: PathBuf,
    pub size: i64,
    pub mtime_ms: i64,
}

pub fn pending_photos(conn: &Connection, root: RootId) -> AppResult<Vec<PendingPhoto>> {
    let mut stmt = conn.prepare(
        "SELECT id, source_path, file_size, mtime_ms FROM photo
         WHERE root_id = ?1 AND import_state = 'pending' ORDER BY source_path",
    )?;
    let rows = stmt
        .query_map([root], |row| {
            Ok(PendingPhoto {
                id: row.get(0)?,
                path: PathBuf::from(row.get::<_, String>(1)?),
                size: row.get(2)?,
                mtime_ms: row.get(3)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

/// Everything the analysis step learned about one photo.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AnalyzedPhoto {
    pub fingerprint: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub shot_at: Option<String>,
    pub gps: Option<(f64, f64)>,
    pub camera: Option<String>,
    pub lens: Option<String>,
    pub focal_length_mm: Option<f64>,
    pub aperture: Option<f64>,
    pub exposure_time: Option<String>,
    pub iso: Option<u32>,
    pub dhash: String,
    pub sharpness: f64,
}

/// Matches only the exact pending row an analysis started from, so an outcome that
/// outlived its row (root removed, file rescanned) changes nothing.
const PENDING_MATCH: &str = "id = ?1 AND source_path = ?2 AND file_size = ?3
    AND mtime_ms = ?4 AND import_state = 'pending'";

/// Stores a successful analysis. Returns `false` when `pending` no longer matches its row.
pub fn record_ready(
    conn: &Connection,
    pending: &PendingPhoto,
    photo: &AnalyzedPhoto,
) -> AppResult<bool> {
    let updated = conn.execute(
        &format!(
            "UPDATE photo SET import_state = 'ready', import_error = NULL, fingerprint = ?5,
               width = ?6, height = ?7, shot_at = ?8, gps_lat = ?9, gps_lon = ?10,
               camera = ?11, lens = ?12, focal_length_mm = ?13, aperture = ?14,
               exposure_time = ?15, iso = ?16, dhash = ?17, sharpness = ?18
             WHERE {PENDING_MATCH}"
        ),
        params![
            pending.id,
            path_text(&pending.path)?,
            pending.size,
            pending.mtime_ms,
            photo.fingerprint,
            photo.width,
            photo.height,
            photo.shot_at,
            photo.gps.map(|g| g.0),
            photo.gps.map(|g| g.1),
            photo.camera,
            photo.lens,
            photo.focal_length_mm,
            photo.aperture,
            photo.exposure_time,
            photo.iso,
            photo.dhash,
            photo.sharpness,
        ],
    )?;
    Ok(updated > 0)
}

/// Stores a failed analysis. Returns `false` when `pending` no longer matches its row.
pub fn record_failure(conn: &Connection, pending: &PendingPhoto, error: &str) -> AppResult<bool> {
    let updated = conn.execute(
        &format!(
            "UPDATE photo SET import_state = 'failed', import_error = ?5 WHERE {PENDING_MATCH}"
        ),
        params![
            pending.id,
            path_text(&pending.path)?,
            pending.size,
            pending.mtime_ms,
            error
        ],
    )?;
    Ok(updated > 0)
}

const SUMMARY_COLUMNS: &str = "
    p.id, p.root_id, p.source_path, p.format, p.import_state, p.shot_at, p.width, p.height,
    p.gps_lat IS NOT NULL AS has_gps, p.status, p.rating, p.group_id, p.fingerprint,
    p.sharpness, EXISTS (SELECT 1 FROM edit_recipe e WHERE e.photo_id = p.id) AS edited";

fn summary_from_row(row: &Row<'_>, thumbs_dir: &Path) -> rusqlite::Result<PhotoSummary> {
    let source_path: String = row.get("source_path")?;
    let fingerprint: String = row.get("fingerprint")?;
    let thumb = thumb_path(thumbs_dir, &fingerprint);
    Ok(PhotoSummary {
        id: row.get("id")?,
        root_id: row.get("root_id")?,
        file_name: Path::new(&source_path)
            .file_name()
            .map_or_else(|| source_path.clone(), |n| n.to_string_lossy().into_owned()),
        format: row.get("format")?,
        import_state: row.get("import_state")?,
        shot_at: row.get("shot_at")?,
        width: row.get("width")?,
        height: row.get("height")?,
        has_gps: row.get("has_gps")?,
        status: row.get("status")?,
        rating: row.get("rating")?,
        group_id: row.get("group_id")?,
        thumb_path: thumb.exists().then(|| thumb.to_string_lossy().into_owned()),
        score: row.get("sharpness")?,
        edited: row.get("edited")?,
    })
}

/// Photos matching every set field of `filter`. A group listing follows the group's order;
/// everything else is chronological, undated photos last.
pub fn list_photos(
    conn: &Connection,
    thumbs_dir: &Path,
    filter: &PhotoFilter,
) -> AppResult<Vec<PhotoSummary>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {SUMMARY_COLUMNS} FROM photo p
         WHERE (?1 IS NULL OR p.root_id = ?1)
           AND (?2 IS NULL OR p.group_id = ?2)
           AND (?3 IS NULL OR substr(p.shot_at, 1, 10) = ?3)
           AND (?4 IS NULL OR p.status = ?4)
           AND (?5 IS NOT 1 OR (p.hidden = 0
             AND p.id NOT IN ({posted})
             AND (p.group_id IS NULL OR NOT EXISTS (
               SELECT 1 FROM photo h WHERE h.group_id = p.group_id AND h.id IN ({posted})))))
         ORDER BY CASE WHEN ?2 IS NULL THEN 0 ELSE p.group_order END,
           p.shot_at IS NULL, p.shot_at, p.source_path",
        posted = groups::POSTED_PHOTO_IDS,
    ))?;
    let photos = stmt
        .query_map(
            params![
                filter.root_id,
                filter.group_id,
                filter.day,
                filter.status,
                filter.unhandled
            ],
            |row| summary_from_row(row, thumbs_dir),
        )?
        .collect::<Result<_, _>>()?;
    Ok(photos)
}

pub fn get_photo(conn: &Connection, thumbs_dir: &Path, id: PhotoId) -> AppResult<PhotoDetail> {
    conn.query_row(
        &format!(
            "SELECT {SUMMARY_COLUMNS}, p.file_size, p.import_error, p.camera, p.lens,
               p.focal_length_mm, p.aperture, p.exposure_time, p.iso, p.gps_lat, p.gps_lon
             FROM photo p WHERE p.id = ?1"
        ),
        [id],
        |row| {
            Ok(PhotoDetail {
                summary: summary_from_row(row, thumbs_dir)?,
                source_path: row.get("source_path")?,
                file_size: u64::try_from(row.get::<_, i64>("file_size")?).unwrap_or_default(),
                import_error: row.get("import_error")?,
                camera: row.get("camera")?,
                lens: row.get("lens")?,
                focal_length_mm: row.get("focal_length_mm")?,
                aperture: row.get("aperture")?,
                exposure_time: row.get("exposure_time")?,
                iso: row.get("iso")?,
                gps_lat: row.get("gps_lat")?,
                gps_lon: row.get("gps_lon")?,
            })
        },
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("photo {id}")))
}

/// Source path and fingerprint, for generating cached proxies. A photo whose content has
/// not been fingerprinted yet has no cache identity.
pub fn photo_source(conn: &Connection, id: PhotoId) -> AppResult<(PathBuf, String)> {
    let (path, fingerprint): (PathBuf, String) = conn
        .query_row(
            "SELECT source_path, fingerprint FROM photo WHERE id = ?1",
            [id],
            |row| Ok((PathBuf::from(row.get::<_, String>(0)?), row.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("photo {id}")))?;
    if fingerprint.is_empty() {
        return Err(AppError::Conflict(format!(
            "photo {id} is not imported yet"
        )));
    }
    Ok((path, fingerprint))
}

pub fn list_days(conn: &Connection) -> AppResult<Vec<DaySummary>> {
    let mut stmt = conn.prepare(
        "SELECT substr(shot_at, 1, 10) AS day, COUNT(*) FROM photo
         WHERE shot_at IS NOT NULL AND import_state != 'missing'
         GROUP BY day ORDER BY day",
    )?;
    let days = stmt
        .query_map([], |row| {
            Ok(DaySummary {
                day: row.get(0)?,
                photo_count: row.get(1)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(days)
}

/// Sets `status` on every photo in `ids`, all or nothing.
pub fn set_status(conn: &mut Connection, ids: &[PhotoId], status: PickStatus) -> AppResult<()> {
    let tx = conn.transaction()?;
    {
        let mut update = tx.prepare("UPDATE photo SET status = ?2 WHERE id = ?1")?;
        for &id in ids {
            if update.execute(params![id, status])? == 0 {
                return Err(AppError::NotFound(format!("photo {id}")));
            }
        }
    }
    tx.commit()?;
    Ok(())
}

/// `rating` must already be validated to 0..=5.
pub fn set_rating(conn: &Connection, id: PhotoId, rating: u8) -> AppResult<()> {
    if conn.execute(
        "UPDATE photo SET rating = ?2 WHERE id = ?1",
        params![id, rating],
    )? == 0
    {
        return Err(AppError::NotFound(format!("photo {id}")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn rejects_a_root_inside_or_around_an_existing_root() {
        let db = Db::open_in_memory().unwrap();
        let photos = add_root(&db.lock(), "/Photos").unwrap();

        for overlapping in ["/Photos/Trip", "/Photos/Trip/Day1", "/"] {
            assert!(
                matches!(add_root(&db.lock(), overlapping), Err(AppError::Invalid(_))),
                "{overlapping} overlaps /Photos"
            );
        }
        assert_eq!(add_root(&db.lock(), "/Photos").unwrap().id, photos.id);
        add_root(&db.lock(), "/Photos2").unwrap();
        assert_eq!(list_roots(&db.lock()).unwrap().len(), 2);
    }

    #[test]
    fn a_scan_never_takes_over_another_roots_photo() {
        let db = Db::open_in_memory().unwrap();
        db.lock()
            .execute_batch(
                "INSERT INTO library_root (id, path, added_at) VALUES (1, '/Photos', 'now');
                 INSERT INTO library_root (id, path, added_at) VALUES (2, '/Photos/Trip', 'now');",
            )
            .unwrap();
        let file = |size| ScannedFile {
            path: PathBuf::from("/Photos/Trip/a.jpg"),
            size,
            mtime_ms: 0,
            format: PhotoFormat::Jpeg,
            state: ImportState::Pending,
        };
        let [owned] = apply_scan(&mut db.lock(), RootId(1), &[file(1)], &[])
            .unwrap()
            .try_into()
            .unwrap();

        let touched = apply_scan(
            &mut db.lock(),
            RootId(2),
            &[file(2)],
            &[PathBuf::from("/Photos/Trip/a.jpg")],
        )
        .unwrap();

        assert_eq!(touched, Vec::<PhotoId>::new());
        let row: (RootId, i64, ImportState) = db
            .lock()
            .query_row(
                "SELECT root_id, file_size, import_state FROM photo WHERE id = ?1",
                [owned],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(row, (RootId(1), 1, ImportState::Pending));
    }
}
