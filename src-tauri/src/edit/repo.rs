use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

use super::render::{self, RenderOptions};
use super::{Aspect, EditRecipe, level};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::events::{AppEvent, EventSink};
use crate::ids::PhotoId;
use crate::imaging;
use crate::library::{self, thumbs};

const EXPORT_WIDTH: u32 = 1080;
const EXPORT_QUALITY: u8 = 90;
const PREVIEW_WIDTH: u32 = 540;
const PREVIEW_QUALITY: u8 = 85;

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

/// Cache key covering the recipe, the output aspect and the source file's full content, so
/// replacing a source in place never serves a stale render, even with the same size and mtime.
/// Hashing runs at about 1.5 GB/s, small next to decoding the same file.
fn render_key(source: &Path, recipe: &EditRecipe, aspect: Option<Aspect>) -> AppResult<String> {
    let mut hasher = blake3::Hasher::new();
    hasher.update_reader(std::fs::File::open(source)?)?;
    hasher.update(serde_json::to_string(recipe)?.as_bytes());
    hasher.update(serde_json::to_string(&aspect)?.as_bytes());
    Ok(hasher.finalize().to_hex().to_string())
}

/// Renders the photo with its saved recipe into `dir`, reusing an earlier render of the same
/// source, recipe, aspect and width. Blocking; run it off the async runtime.
fn cached_render(
    db: &Db,
    dir: &Path,
    photo_id: PhotoId,
    aspect: Option<Aspect>,
    (output_width, quality): (u32, u8),
) -> AppResult<PathBuf> {
    let (source, recipe) = {
        let conn = db.lock();
        (source_path(&conn, photo_id)?, load_recipe(&conn, photo_id)?)
    };
    let key = render_key(&source, &recipe, aspect)?;
    let out = dir.join(format!("{photo_id}-{key}-{output_width}.jpg"));
    if !out.exists() {
        let img = render::render(&source, &recipe, aspect, &RenderOptions { output_width })?;
        render::write_jpeg(&img, quality, &out)?;
    }
    Ok(out)
}

/// Renders the photo with its saved recipe at 1080 px wide in its own aspect. Blocking.
pub fn export_photo(db: &Db, renders: &Path, photo_id: PhotoId) -> AppResult<PathBuf> {
    cached_render(db, renders, photo_id, None, (EXPORT_WIDTH, EXPORT_QUALITY))
}

/// A 540 px rendering of the photo with its saved recipe, cropped to `aspect` (the photo's own
/// crop when `None`): what a post shows before it is queued. Blocking.
pub fn render_preview(
    db: &Db,
    previews: &Path,
    photo_id: PhotoId,
    aspect: Option<Aspect>,
) -> AppResult<PathBuf> {
    cached_render(
        db,
        previews,
        photo_id,
        aspect,
        (PREVIEW_WIDTH, PREVIEW_QUALITY),
    )
}

/// The straighten angle that levels the photo, estimated on its upright display proxy, or
/// `None` when it has no dominant line. Quarter turns do not change it, so it ignores the
/// recipe. Blocking.
pub fn suggest_straighten(db: &Db, previews: &Path, photo_id: PhotoId) -> AppResult<Option<f64>> {
    let (source, fingerprint) = library::repo::photo_source(&db.lock(), photo_id)?;
    let proxy = thumbs::ensure_preview(previews, &source, &fingerprint)?;
    let image = imaging::decode_upright(&proxy, None)?;
    Ok(level::estimate_tilt(&image).map(|estimate| estimate.degrees))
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
    use crate::edit::{Adjustments, Aspect, CropRect};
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
    fn render_preview_shows_the_saved_recipe_in_the_requested_aspect() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("src.png");
        image::RgbImage::from_pixel(800, 600, image::Rgb([90, 120, 200]))
            .save(&source)
            .unwrap();
        let previews = dir.path().join("previews");
        std::fs::create_dir(&previews).unwrap();
        let db = Db::open_in_memory().unwrap();
        let id = insert_photo(&db.lock(), source.to_str().unwrap(), "ready");

        let square = render_preview(&db, &previews, id, Some(Aspect::Square)).unwrap();
        assert!(square.starts_with(&previews));
        let img = image::open(&square).unwrap();
        assert_eq!((img.width(), img.height()), (540, 540));
        assert_eq!(
            render_preview(&db, &previews, id, Some(Aspect::Square)).unwrap(),
            square
        );
        let own = render_preview(&db, &previews, id, None).unwrap();
        let img = image::open(&own).unwrap();
        assert_eq!((img.width(), img.height()), (540, 405));

        let brighter = EditRecipe {
            adjustments: Adjustments {
                exposure: 1.0,
                ..Adjustments::NEUTRAL
            },
            ..EditRecipe::default()
        };
        save_recipe(&db.lock(), &RecordingSink::default(), id, &brighter).unwrap();
        let edited = render_preview(&db, &previews, id, Some(Aspect::Square)).unwrap();
        assert_ne!(edited, square);
        let before = image::open(&square)
            .unwrap()
            .to_rgb8()
            .get_pixel(270, 270)
            .0;
        let after = image::open(&edited)
            .unwrap()
            .to_rgb8()
            .get_pixel(270, 270)
            .0;
        assert!(
            after[2] > before[2],
            "the preview shows the saved exposure, {before:?} -> {after:?}"
        );
    }

    #[test]
    fn suggests_the_straighten_that_levels_the_horizon() {
        let dir = tempfile::tempdir().unwrap();
        let previews = dir.path().join("previews");
        std::fs::create_dir(&previews).unwrap();
        let db = Db::open_in_memory().unwrap();
        let tilted = dir.path().join("tilted.png");
        level::scenes::draw(level::scenes::seascape, 3.0)
            .save(&tilted)
            .unwrap();
        let tilted = insert_photo(&db.lock(), tilted.to_str().unwrap(), "ready");
        db.lock()
            .execute(
                "UPDATE photo SET fingerprint = 'tilted' WHERE id = ?1",
                [tilted],
            )
            .unwrap();
        let blank = dir.path().join("blank.png");
        image::RgbImage::from_pixel(900, 600, image::Rgb([90, 120, 200]))
            .save(&blank)
            .unwrap();
        let blank = insert_photo(&db.lock(), blank.to_str().unwrap(), "ready");
        db.lock()
            .execute(
                "UPDATE photo SET fingerprint = 'blank' WHERE id = ?1",
                [blank],
            )
            .unwrap();

        let suggestion = suggest_straighten(&db, &previews, tilted).unwrap().unwrap();
        assert!((suggestion + 3.0).abs() <= 0.3, "suggested {suggestion}");
        assert_eq!(suggest_straighten(&db, &previews, blank).unwrap(), None);
        assert!(matches!(
            suggest_straighten(&db, &previews, PhotoId(99)),
            Err(AppError::NotFound(_))
        ));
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

    #[test]
    fn a_same_size_replacement_with_the_old_mtime_still_invalidates_the_render() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("src.png");
        image::RgbImage::from_pixel(800, 600, image::Rgb([90, 120, 200]))
            .save(&source)
            .unwrap();
        let original = std::fs::metadata(&source).unwrap();
        let renders = dir.path().join("renders");
        std::fs::create_dir(&renders).unwrap();
        let db = Db::open_in_memory().unwrap();
        let id = insert_photo(&db.lock(), source.to_str().unwrap(), "ready");

        let first = export_photo(&db, &renders, id).unwrap();
        image::RgbImage::from_pixel(800, 600, image::Rgb([200, 30, 30]))
            .save(&source)
            .unwrap();
        assert_eq!(std::fs::metadata(&source).unwrap().len(), original.len());
        std::fs::File::options()
            .write(true)
            .open(&source)
            .unwrap()
            .set_modified(original.modified().unwrap())
            .unwrap();

        let second = export_photo(&db, &renders, id).unwrap();
        assert_ne!(second, first, "a new source content gets a new cache entry");
        let px = image::open(&second).unwrap().to_rgb8().get_pixel(10, 10).0;
        assert!(
            px[0] > 150,
            "render reflects the replaced source, got {px:?}"
        );
    }
}
