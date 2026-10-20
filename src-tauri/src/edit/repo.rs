use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

use super::EditRecipe;
use super::render::{self, RenderOptions};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::events::{AppEvent, EventSink};
use crate::ids::PhotoId;

const EXPORT_WIDTH: u32 = 1080;
const EXPORT_QUALITY: u8 = 90;

fn not_found(photo_id: PhotoId) -> AppError {
    AppError::NotFound(format!("photo {photo_id}"))
}

/// The photo's saved recipe, or the default recipe when it was never edited.
pub fn load_recipe(conn: &Connection, photo_id: PhotoId) -> AppResult<EditRecipe> {
    let json: Option<String> = conn
        .query_row(
            "SELECT r.recipe_json FROM photo p LEFT JOIN edit_recipe r ON r.photo_id = p.id \
             WHERE p.id = ?1",
            [photo_id],
            |row| row.get(0),
        )
        .optional()?
        .ok_or_else(|| not_found(photo_id))?;
    parse_stored_recipe(json.as_deref())
}

/// Parses an `edit_recipe.recipe_json` value; a missing row means the default recipe.
pub fn parse_stored_recipe(json: Option<&str>) -> AppResult<EditRecipe> {
    json.map_or_else(
        || Ok(EditRecipe::default()),
        |json| {
            let recipe: EditRecipe = serde_json::from_str(json)?;
            recipe.validate()?;
            Ok(recipe)
        },
    )
}

/// Stores a recipe that the caller has already validated.
pub fn save_recipe(
    conn: &Connection,
    events: &dyn EventSink,
    photo_id: PhotoId,
    recipe: &EditRecipe,
) -> AppResult<()> {
    source_path(conn, photo_id)?;
    let now = OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .map_err(std::io::Error::other)?;
    conn.execute(
        "INSERT INTO edit_recipe (photo_id, recipe_json, updated_at) VALUES (?1, ?2, ?3) \
         ON CONFLICT (photo_id) DO UPDATE SET recipe_json = excluded.recipe_json, \
         updated_at = excluded.updated_at",
        params![photo_id, serde_json::to_string(recipe)?, now],
    )?;
    events.emit(AppEvent::PhotosChanged {
        photo_ids: vec![photo_id],
    });
    Ok(())
}

pub fn source_path(conn: &Connection, photo_id: PhotoId) -> AppResult<PathBuf> {
    conn.query_row(
        "SELECT source_path FROM photo WHERE id = ?1",
        [photo_id],
        |row| row.get::<_, String>(0),
    )
    .optional()?
    .map(PathBuf::from)
    .ok_or_else(|| not_found(photo_id))
}

/// Upright pixel size recorded at import.
pub fn photo_dimensions(conn: &Connection, photo_id: PhotoId) -> AppResult<(u32, u32)> {
    let dims: (Option<u32>, Option<u32>) = conn
        .query_row(
            "SELECT width, height FROM photo WHERE id = ?1",
            [photo_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| not_found(photo_id))?;
    match dims {
        (Some(w), Some(h)) if w > 0 && h > 0 => Ok((w, h)),
        _ => Err(AppError::Invalid(format!(
            "photo {photo_id} has no known dimensions yet"
        ))),
    }
}

/// Cache key covering both the recipe and the source file's current size and mtime, so
/// replacing a source in place never serves a stale render.
fn render_key(source: &Path, recipe: &EditRecipe) -> AppResult<String> {
    let meta = std::fs::metadata(source)?;
    let mtime = meta
        .modified()?
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let mut hasher = blake3::Hasher::new();
    hasher.update(&meta.len().to_le_bytes());
    hasher.update(&mtime.to_le_bytes());
    hasher.update(serde_json::to_string(recipe)?.as_bytes());
    Ok(hasher.finalize().to_hex().to_string())
}

/// Renders the photo with its saved recipe at 1080 px wide in its own aspect, reusing an
/// earlier render of the same recipe. Blocking; run it off the async runtime.
pub fn export_photo(db: &Db, renders: &Path, photo_id: PhotoId) -> AppResult<PathBuf> {
    let (source, recipe) = {
        let conn = db.lock();
        (source_path(&conn, photo_id)?, load_recipe(&conn, photo_id)?)
    };
    let key = render_key(&source, &recipe)?;
    let out = renders.join(format!("{photo_id}-{key}.jpg"));
    if !out.exists() {
        let opts = RenderOptions {
            output_width: EXPORT_WIDTH,
        };
        let img = render::render(&source, &recipe, None, &opts)?;
        render::write_jpeg(&img, EXPORT_QUALITY, &out)?;
    }
    Ok(out)
}

#[cfg(test)]
pub mod test_support {
    use rusqlite::{Connection, params};

    use crate::ids::PhotoId;

    /// Inserts a photo row (creating its library root on first use).
    pub fn insert_photo(conn: &Connection, source_path: &str, import_state: &str) -> PhotoId {
        conn.execute(
            "INSERT OR IGNORE INTO library_root (id, path, added_at) VALUES (1, '/lib', 'now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO photo (root_id, source_path, file_size, mtime_ms, fingerprint, format, \
             import_state, width, height) VALUES (1, ?1, 1, 0, 'fp', 'jpeg', ?2, 600, 400)",
            params![source_path, import_state],
        )
        .unwrap();
        PhotoId(conn.last_insert_rowid())
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::insert_photo;
    use super::*;
    use crate::edit::{Adjustments, CropRect};
    use crate::events::RecordingSink;

    fn edited() -> EditRecipe {
        EditRecipe {
            quarter_turns: 1,
            straighten_deg: 3.5,
            crop: CropRect {
                x: 0.1,
                y: 0.1,
                width: 0.5,
                height: 0.5,
            },
            adjustments: Adjustments {
                exposure: 0.5,
                ..Adjustments::NEUTRAL
            },
            ..EditRecipe::default()
        }
    }

    #[test]
    fn unedited_photo_has_default_recipe() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.lock();
        let id = insert_photo(&conn, "/lib/a.jpg", "ready");
        assert_eq!(load_recipe(&conn, id).unwrap(), EditRecipe::default());
        drop(conn);
    }

    #[test]
    fn missing_photo_is_not_found() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.lock();
        assert!(matches!(
            load_recipe(&conn, PhotoId(99)),
            Err(AppError::NotFound(_))
        ));
        let sink = RecordingSink::default();
        assert!(matches!(
            save_recipe(&conn, &sink, PhotoId(99), &edited()),
            Err(AppError::NotFound(_))
        ));
        assert!(sink.take().is_empty());
    }

    #[test]
    fn save_upserts_and_announces_the_photo() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.lock();
        let id = insert_photo(&conn, "/lib/a.jpg", "ready");
        let sink = RecordingSink::default();
        save_recipe(&conn, &sink, id, &EditRecipe::default()).unwrap();
        save_recipe(&conn, &sink, id, &edited()).unwrap();
        assert_eq!(load_recipe(&conn, id).unwrap(), edited());
        drop(conn);
        let events = sink.take();
        assert_eq!(events.len(), 2);
        assert!(
            events
                .iter()
                .all(|e| matches!(e, AppEvent::PhotosChanged { photo_ids } if photo_ids == &[id]))
        );
    }

    #[test]
    fn export_renders_once_per_recipe() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("src.png");
        image::RgbImage::from_pixel(800, 600, image::Rgb([90, 120, 200]))
            .save(&source)
            .unwrap();
        let renders = dir.path().join("renders");
        std::fs::create_dir(&renders).unwrap();
        let db = Db::open_in_memory().unwrap();
        let id = insert_photo(&db.lock(), source.to_str().unwrap(), "ready");

        let first = export_photo(&db, &renders, id).unwrap();
        assert_eq!(export_photo(&db, &renders, id).unwrap(), first);
        let img = image::open(&first).unwrap();
        assert_eq!((img.width(), img.height()), (1080, 810));

        save_recipe(&db.lock(), &RecordingSink::default(), id, &edited()).unwrap();
        let second = export_photo(&db, &renders, id).unwrap();
        assert_ne!(second, first);
        let img = image::open(&second).unwrap();
        assert_eq!((img.width(), img.height()), (1080, 1440));
    }

    #[test]
    fn replacing_the_source_invalidates_the_render() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("src.png");
        image::RgbImage::from_pixel(800, 600, image::Rgb([90, 120, 200]))
            .save(&source)
            .unwrap();
        let renders = dir.path().join("renders");
        std::fs::create_dir(&renders).unwrap();
        let db = Db::open_in_memory().unwrap();
        let id = insert_photo(&db.lock(), source.to_str().unwrap(), "ready");

        let first = export_photo(&db, &renders, id).unwrap();
        image::RgbImage::from_pixel(800, 600, image::Rgb([200, 30, 30]))
            .save(&source)
            .unwrap();
        let file = std::fs::File::options().write(true).open(&source).unwrap();
        file.set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(5))
            .unwrap();
        let second = export_photo(&db, &renders, id).unwrap();
        assert_ne!(second, first);
        let px = image::open(&second).unwrap().to_rgb8().get_pixel(10, 10).0;
        assert!(
            px[0] > 150,
            "render reflects the replaced source, got {px:?}"
        );
    }
}
