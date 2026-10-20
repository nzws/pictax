//! Background import of one library root: scan, then analyse each new or changed photo in
//! parallel, then regroup. Every step converges, so an interrupted import resumes from the
//! rows still marked `pending`.

use std::collections::hash_map::Entry;
use std::collections::{HashMap, HashSet};
use std::num::NonZeroUsize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use image::imageops;
use time::macros::format_description;
use time::{OffsetDateTime, UtcOffset};

use crate::error::AppResult;
use crate::events::{AppEvent, EventSink};
use crate::grouping::store as groups;
use crate::ids::{PhotoId, RootId};
use crate::imaging::decode_upright;
use crate::library::exif::{self as exif_meta, ExifMeta};
use crate::library::features::{dhash, dhash_to_hex, sharpness};
use crate::library::repo::{self, AnalyzedPhoto, KnownFile, PendingPhoto, ScannedFile};
use crate::library::scan::{self, Scan};
use crate::library::thumbs::{self, THUMB_EDGE, thumb_path};
use crate::library::{ImportProgress, ImportState, LibraryRoot, PhotoFormat};
use crate::state::AppState;

const MAX_WORKERS: usize = 8;
const EMIT_EVERY_PHOTOS: usize = 50;
const EMIT_EVERY: Duration = Duration::from_millis(250);
const CHANGED_IDS_CHUNK: usize = 500;

/// Roots with an import in flight, each with a flag that asks it to stop.
#[derive(Debug, Clone, Default)]
pub struct ImportTracker {
    active: Arc<Mutex<HashMap<RootId, Arc<AtomicBool>>>>,
}

impl ImportTracker {
    /// Claims `root` for one import; `None` while another import of it is running.
    pub fn begin(&self, root: RootId) -> Option<ImportTicket> {
        let cancelled = Arc::new(AtomicBool::new(false));
        match self
            .active
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .entry(root)
        {
            Entry::Occupied(_) => return None,
            Entry::Vacant(slot) => slot.insert(Arc::clone(&cancelled)),
        };
        Some(ImportTicket {
            tracker: self.clone(),
            root,
            cancelled,
        })
    }

    pub fn cancel(&self, root: RootId) {
        if let Some(flag) = self
            .active
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(&root)
        {
            flag.store(true, Ordering::Relaxed);
        }
    }
}

/// Held for the duration of one import; dropping it releases the root.
#[derive(Debug)]
pub struct ImportTicket {
    tracker: ImportTracker,
    root: RootId,
    cancelled: Arc<AtomicBool>,
}

impl ImportTicket {
    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }
}

impl Drop for ImportTicket {
    fn drop(&mut self) {
        self.tracker
            .active
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&self.root);
    }
}

/// Starts importing `root` on a background thread. Does nothing if an import of the same
/// root is already running.
pub fn spawn_import(state: &AppState, root: &LibraryRoot) -> AppResult<()> {
    let Some(ticket) = state.imports.begin(root.id) else {
        return Ok(());
    };
    let state = state.clone();
    let path = PathBuf::from(&root.path);
    thread::Builder::new()
        .name(format!("import-{}", root.id))
        .spawn(move || {
            if let Err(err) = run_import(&state, &ticket, &path) {
                tracing::error!(%err, root = %ticket.root, "import failed");
            }
        })?;
    Ok(())
}

/// Stops any import of the root, forgets the root and its photos, then deletes cached
/// proxies no remaining photo uses. Source files are never touched.
pub fn remove_root(state: &AppState, root_id: RootId) -> AppResult<()> {
    state.imports.cancel(root_id);
    let removed = repo::remove_root(&mut state.db.lock(), root_id)?;
    state.events.emit(AppEvent::PhotosChanged {
        photo_ids: removed.photo_ids,
    });
    state.events.emit(AppEvent::GroupsChanged);
    for fingerprint in &removed.orphaned_fingerprints {
        thumbs::remove_cached(&state.paths.thumbs, &state.paths.previews, fingerprint);
    }
    Ok(())
}

/// Restarts every import that a crash or quit cut short. Safe to call any time, since an
/// import of an up-to-date root only rescans it.
pub fn resume_interrupted(state: &AppState) -> AppResult<()> {
    let roots = repo::roots_to_resume(&state.db.lock())?;
    for root in &roots {
        spawn_import(state, root)?;
    }
    Ok(())
}

/// Runs a whole import synchronously and returns the final progress.
pub fn run_import(
    state: &AppState,
    ticket: &ImportTicket,
    root_path: &Path,
) -> AppResult<ImportProgress> {
    let root = ticket.root;
    let scan = match scan::discover(root_path) {
        Ok(scan) => scan,
        Err(err) => {
            state.events.emit(AppEvent::ImportProgress {
                progress: ImportProgress {
                    root_id: root,
                    discovered: 0,
                    processed: 0,
                    failed: 0,
                    done: true,
                    error: Some(format!("cannot read {}: {err}", root_path.display())),
                },
            });
            return Err(err.into());
        }
    };
    let found = &scan.files;
    repo::mark_import_started(&state.db.lock(), root)?;
    let known = repo::known_files(&state.db.lock(), root)?;
    let plan = plan_scan(&scan, &known, &state.paths.thumbs);
    let touched = repo::apply_scan(&mut state.db.lock(), root, &plan.scanned, &plan.missing)?;
    for chunk in touched.chunks(CHANGED_IDS_CHUNK) {
        state.events.emit(AppEvent::PhotosChanged {
            photo_ids: chunk.to_vec(),
        });
    }

    let pending = repo::pending_photos(&state.db.lock(), root)?;
    let mut progress = ImportProgress {
        root_id: root,
        discovered: count(found.len()),
        processed: count(found.len().saturating_sub(pending.len())),
        failed: 0,
        done: false,
        error: None,
    };
    state.events.emit(AppEvent::ImportProgress {
        progress: progress.clone(),
    });

    analyze_all(state, ticket, &pending, &mut progress);

    groups::regroup_with_saved_settings(&mut state.db.lock())?;
    if !ticket.is_cancelled() {
        repo::mark_import_completed(&state.db.lock(), root)?;
    }
    state.events.emit(AppEvent::GroupsChanged);
    progress.done = true;
    state.events.emit(AppEvent::ImportProgress {
        progress: progress.clone(),
    });
    Ok(progress)
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

#[derive(Debug, Default)]
struct ScanPlan {
    scanned: Vec<ScannedFile>,
    missing: Vec<PathBuf>,
}

/// Decides which files need (re)recording. A file is current when its size and mtime are
/// unchanged and its last outcome still stands; a ready photo also needs its thumbnail.
/// A known file is missing only when the scan proves it gone.
fn plan_scan(scan: &Scan, known: &HashMap<PathBuf, KnownFile>, thumbs: &Path) -> ScanPlan {
    let mut plan = ScanPlan::default();
    for file in &scan.files {
        let current = known.get(&file.path).is_some_and(|k| {
            k.size == file.size
                && k.mtime_ms == file.mtime_ms
                && match k.state {
                    ImportState::Ready => thumb_path(thumbs, &k.fingerprint).exists(),
                    ImportState::Unsupported | ImportState::Failed => true,
                    ImportState::Pending | ImportState::Missing => false,
                }
        });
        if current {
            continue;
        }
        plan.scanned.push(ScannedFile {
            path: file.path.clone(),
            size: file.size,
            mtime_ms: file.mtime_ms,
            format: file.format,
            state: if file.format == PhotoFormat::Unknown {
                ImportState::Unsupported
            } else {
                ImportState::Pending
            },
        });
    }
    let present: HashSet<&Path> = scan.files.iter().map(|f| f.path.as_path()).collect();
    plan.missing = known
        .iter()
        .filter(|(path, k)| {
            k.state != ImportState::Missing
                && !present.contains(path.as_path())
                && scan.confirms_absent(path)
        })
        .map(|(path, _)| path.clone())
        .collect();
    plan.missing.sort();
    plan
}

/// Batches per-photo results into throttled events.
#[derive(Debug)]
struct Reporter<'a> {
    events: &'a dyn EventSink,
    progress: ImportProgress,
    changed: Vec<PhotoId>,
    last_emit: Instant,
}

impl Reporter<'_> {
    fn record(&mut self, id: PhotoId, ok: bool) {
        self.changed.push(id);
        self.progress.processed += 1;
        if !ok {
            self.progress.failed += 1;
        }
        if self.changed.len() >= EMIT_EVERY_PHOTOS || self.last_emit.elapsed() >= EMIT_EVERY {
            self.flush();
        }
    }

    fn flush(&mut self) {
        if self.changed.is_empty() {
            return;
        }
        self.events.emit(AppEvent::PhotosChanged {
            photo_ids: std::mem::take(&mut self.changed),
        });
        self.events.emit(AppEvent::ImportProgress {
            progress: self.progress.clone(),
        });
        self.last_emit = Instant::now();
    }
}

fn analyze_all(
    state: &AppState,
    ticket: &ImportTicket,
    pending: &[PendingPhoto],
    progress: &mut ImportProgress,
) {
    let workers = thread::available_parallelism()
        .map_or(4, NonZeroUsize::get)
        .min(MAX_WORKERS)
        .min(pending.len());
    let next = AtomicUsize::new(0);
    let reporter = Mutex::new(Reporter {
        events: state.events.as_ref(),
        progress: progress.clone(),
        changed: Vec::new(),
        last_emit: Instant::now(),
    });
    thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                while !ticket.is_cancelled() {
                    let Some(photo) = pending.get(next.fetch_add(1, Ordering::Relaxed)) else {
                        break;
                    };
                    let outcome = analyze(photo, &state.paths.thumbs);
                    if let Some(ok) = store_outcome(state, photo, &outcome) {
                        reporter
                            .lock()
                            .unwrap_or_else(PoisonError::into_inner)
                            .record(photo.id, ok);
                    }
                }
            });
        }
    });
    let mut reporter = reporter
        .into_inner()
        .unwrap_or_else(PoisonError::into_inner);
    reporter.flush();
    *progress = reporter.progress;
}

/// Returns whether the photo ended up ready, or `None` when the row it was analysed from
/// is gone or has changed since, so the outcome no longer applies to anything.
fn store_outcome(
    state: &AppState,
    pending: &PendingPhoto,
    outcome: &AppResult<AnalyzedPhoto>,
) -> Option<bool> {
    let stored = match outcome {
        Ok(photo) => repo::record_ready(&state.db.lock(), pending, photo),
        Err(err) => repo::record_failure(&state.db.lock(), pending, &err.to_string()),
    };
    match stored {
        Ok(true) => Some(outcome.is_ok()),
        Ok(false) => None,
        Err(err) => {
            tracing::warn!(%err, id = %pending.id, "cannot record import result");
            Some(false)
        }
    }
}

/// Fingerprints the content, reads metadata, writes the thumbnail and computes similarity
/// signals for one photo. Only reads the source file.
fn analyze(photo: &PendingPhoto, thumbs_dir: &Path) -> AppResult<AnalyzedPhoto> {
    let fingerprint = scan::fingerprint(&photo.path)?;
    let meta = exif_meta::read(&photo.path).unwrap_or_default();
    let image = decode_upright(&photo.path, Some(THUMB_EDGE))?;
    thumbs::write_thumb(&image, thumbs_dir, &fingerprint)?;
    let gray = imageops::grayscale(&image);
    let (width, height) = upright_size(&photo.path, &meta).unzip();
    Ok(AnalyzedPhoto {
        fingerprint,
        width,
        height,
        shot_at: meta.shot_at.clone().or_else(|| mtime_text(photo.mtime_ms)),
        gps: meta.gps,
        camera: meta.camera,
        lens: meta.lens,
        focal_length_mm: meta.focal_length_mm,
        aperture: meta.aperture,
        exposure_time: meta.exposure_time,
        iso: meta.iso,
        dhash: dhash_to_hex(dhash(&gray)),
        sharpness: sharpness(&gray),
    })
}

fn upright_size(path: &Path, meta: &ExifMeta) -> Option<(u32, u32)> {
    let (w, h) = image::image_dimensions(path).ok().or(meta.pixel_size)?;
    Some(if meta.swaps_axes() { (h, w) } else { (w, h) })
}

/// Falls back to the file's modification time in this Mac's zone at that instant, so the
/// photo lands on the day the user saw. UTC only if the zone cannot be read.
fn mtime_text(mtime_ms: i64) -> Option<String> {
    let utc = OffsetDateTime::from_unix_timestamp_nanos(i128::from(mtime_ms) * 1_000_000).ok()?;
    let offset = UtcOffset::local_offset_at(utc).unwrap_or_else(|err| {
        tracing::warn!(%err, "local time zone unknown; dating by UTC");
        UtcOffset::UTC
    });
    local_text(utc, offset)
}

fn local_text(utc: OffsetDateTime, offset: UtcOffset) -> Option<String> {
    utc.to_offset(offset)
        .format(format_description!(
            "[year]-[month]-[day]T[hour]:[minute]:[second][offset_hour sign:mandatory]:[offset_minute]"
        ))
        .ok()
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use image::RgbImage;

    use super::*;
    use crate::db::Db;
    use crate::error::AppError;
    use crate::events::RecordingSink;
    use crate::grouping::GroupSummary;
    use crate::library::exif::test_support::{ExifSpec, jpeg_with_exif};
    use crate::library::{PhotoFilter, PhotoSummary, PickStatus};
    use crate::state::AppPaths;

    struct Harness {
        state: AppState,
        sink: Arc<RecordingSink>,
        library: tempfile::TempDir,
        _cache: tempfile::TempDir,
        root: LibraryRoot,
    }

    impl Harness {
        fn new() -> Self {
            let cache = tempfile::tempdir().unwrap();
            let library = tempfile::tempdir().unwrap();
            let sink = Arc::new(RecordingSink::default());
            let state = AppState {
                db: Db::open_in_memory().unwrap(),
                paths: AppPaths::create(cache.path()).unwrap(),
                events: sink.clone(),
                imports: ImportTracker::default(),
                publish: crate::publish::Handle::default(),
            };
            let root = repo::add_root(&state.db.lock(), library.path().to_str().unwrap()).unwrap();
            Self {
                state,
                sink,
                library,
                _cache: cache,
                root,
            }
        }

        fn import(&self) -> ImportProgress {
            let ticket = self.state.imports.begin(self.root.id).unwrap();
            run_import(&self.state, &ticket, self.library.path()).unwrap()
        }

        fn write(&self, rel: &str, bytes: &[u8]) -> PathBuf {
            let path = self.library.path().join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, bytes).unwrap();
            path
        }

        fn photos(&self) -> Vec<PhotoSummary> {
            self.photos_where(&PhotoFilter::default())
        }

        fn photos_where(&self, filter: &PhotoFilter) -> Vec<PhotoSummary> {
            repo::list_photos(&self.state.db.lock(), &self.state.paths.thumbs, filter).unwrap()
        }

        fn groups(&self) -> Vec<GroupSummary> {
            groups::list_groups(&self.state.db.lock()).unwrap()
        }

        fn photo_named(&self, name: &str) -> PhotoSummary {
            self.photos()
                .into_iter()
                .find(|p| p.file_name == name)
                .unwrap()
        }
    }

    /// A distinct composition per scene, nudged slightly per shot.
    fn frame(scene: u32, shot: u32) -> RgbImage {
        RgbImage::from_fn(320, 240, |x, y| {
            let v = match scene {
                0 => (x + shot) * 255 / 330,
                1 => 255 - (y + shot) * 255 / 250,
                _ => {
                    if ((x + shot) / 40 + y / 40).is_multiple_of(2) {
                        230
                    } else {
                        20
                    }
                }
            };
            let v = u8::try_from(v).unwrap();
            image::Rgb([v, v / 2, 255 - v])
        })
    }

    fn shot_jpeg(scene: u32, shot: u32) -> Vec<u8> {
        let time = format!("2026:10:03 {:02}:00:{:02}", 9 + scene * 2, shot * 2);
        jpeg_with_exif(
            &frame(scene, shot),
            &ExifSpec {
                date_time_original: Some(&time),
                offset_time_original: Some("+03:00"),
                gps: (scene == 1).then_some((68.4, 27.4)),
                make: Some("FUJIFILM"),
                model: Some("X-T5"),
            },
        )
    }

    fn photo_events(events: &[AppEvent]) -> BTreeSet<PhotoId> {
        events
            .iter()
            .filter_map(|e| match e {
                AppEvent::PhotosChanged { photo_ids } => Some(photo_ids.clone()),
                _ => None,
            })
            .flatten()
            .collect()
    }

    #[test]
    fn imports_a_folder_end_to_end() {
        let h = Harness::new();
        let dirs = ["", "day1/", "day1/deep/"];
        let mut sources = Vec::new();
        for (scene, dir) in (0..3).zip(dirs) {
            for shot in 0..10 {
                sources.push(h.write(
                    &format!("{dir}s{scene}-{shot:02}.jpg"),
                    &shot_jpeg(scene, shot),
                ));
            }
        }
        h.write(".hidden.jpg", &shot_jpeg(0, 0));
        h.write("notes.txt", b"not a photo");
        h.write("day1/anim.gif", b"GIF89a");
        h.write("broken.jpg", b"not really a jpeg");
        RgbImage::from_pixel(40, 30, image::Rgb([1, 2, 3]))
            .save(h.library.path().join("screenshot.png"))
            .unwrap();
        let before: Vec<Vec<u8>> = sources.iter().map(|p| std::fs::read(p).unwrap()).collect();

        let progress = h.import();

        assert_eq!(
            (
                progress.discovered,
                progress.processed,
                progress.failed,
                progress.done
            ),
            (33, 33, 1, true)
        );
        let photos = h.photos();
        assert_eq!(photos.len(), 33);
        let ready: Vec<&PhotoSummary> = photos
            .iter()
            .filter(|p| p.import_state == ImportState::Ready)
            .collect();
        assert_eq!(ready.len(), 31);
        assert!(ready.iter().all(|p| {
            p.thumb_path
                .as_deref()
                .is_some_and(|t| Path::new(t).exists())
        }));
        assert!(
            ready
                .iter()
                .all(|p| p.score.is_some() && p.group_id.is_some())
        );
        assert_eq!(
            h.photo_named("anim.gif").import_state,
            ImportState::Unsupported
        );
        let broken = h.photo_named("broken.jpg");
        assert_eq!(broken.import_state, ImportState::Failed);
        let detail = repo::get_photo(&h.state.db.lock(), &h.state.paths.thumbs, broken.id).unwrap();
        assert!(detail.import_error.is_some());

        let first = h.photo_named("s1-00.jpg");
        assert_eq!(first.shot_at.as_deref(), Some("2026-10-03T11:00:00+03:00"));
        assert_eq!(
            (first.width, first.height, first.has_gps),
            (Some(320), Some(240), true)
        );
        let detail = repo::get_photo(&h.state.db.lock(), &h.state.paths.thumbs, first.id).unwrap();
        assert_eq!(detail.camera.as_deref(), Some("FUJIFILM X-T5"));
        assert!(h.photo_named("screenshot.png").shot_at.is_some());

        let groups = h.groups();
        let sizes: Vec<(u32, Option<&str>)> = groups
            .iter()
            .map(|g| (g.photo_count, g.day.as_deref()))
            .collect();
        assert_eq!(
            sizes.len(),
            4,
            "three scenes plus the screenshot: {sizes:?}"
        );
        assert_eq!(&sizes[..3], &[(10, Some("2026-10-03")); 3]);
        let scene_one = h.photos_where(&PhotoFilter {
            group_id: Some(groups[1].id),
            ..PhotoFilter::default()
        });
        let names: Vec<&str> = scene_one.iter().map(|p| p.file_name.as_str()).collect();
        assert_eq!(names.first(), Some(&"s1-00.jpg"));
        assert_eq!(names.last(), Some(&"s1-09.jpg"));

        let events = h.sink.take();
        let ready_ids: BTreeSet<PhotoId> = ready.iter().map(|p| p.id).collect();
        assert!(photo_events(&events).is_superset(&ready_ids));
        assert!(events.iter().any(|e| matches!(e, AppEvent::GroupsChanged)));
        assert!(matches!(
            events.last(),
            Some(AppEvent::ImportProgress { progress }) if progress.done
        ));

        let after: Vec<Vec<u8>> = sources.iter().map(|p| std::fs::read(p).unwrap()).collect();
        assert_eq!(before, after, "source files are never modified");
    }

    #[test]
    fn rescan_skips_unchanged_files_and_tracks_changes() {
        let h = Harness::new();
        let kept = h.write("a.jpg", &shot_jpeg(0, 0));
        h.write("b.jpg", &shot_jpeg(0, 1));
        let gone = h.write("c.jpg", &shot_jpeg(0, 2));
        h.import();
        let groups_before = h.groups();
        let photos_before = h.photos();
        h.sink.take();

        let progress = h.import();
        assert_eq!((progress.processed, progress.failed), (3, 0));
        assert!(
            photo_events(&h.sink.take()).is_empty(),
            "nothing re-imported"
        );
        assert_eq!(
            h.groups().iter().map(|g| g.id).collect::<Vec<_>>(),
            groups_before.iter().map(|g| g.id).collect::<Vec<_>>(),
            "regroup keeps group ids"
        );

        std::fs::remove_file(&gone).unwrap();
        let bigger = jpeg_with_exif(
            &RgbImage::from_pixel(64, 48, image::Rgb([200, 10, 10])),
            &ExifSpec {
                date_time_original: Some("2026:10:04 08:00:00"),
                ..ExifSpec::default()
            },
        );
        std::fs::write(&kept, bigger).unwrap();
        h.import();

        let a = h.photo_named("a.jpg");
        let c = h.photo_named("c.jpg");
        assert_eq!(a.import_state, ImportState::Ready);
        assert_eq!(a.shot_at.as_deref(), Some("2026-10-04T08:00:00"));
        assert_eq!(a.width, Some(64));
        assert_eq!(a.id, photos_before[0].id, "same row keeps its id");
        assert_eq!(c.import_state, ImportState::Missing);
        assert_eq!(c.group_id, None);
        assert_eq!(h.groups().len(), 2);
    }

    #[test]
    fn filters_and_review_state() {
        let h = Harness::new();
        h.write("a.jpg", &shot_jpeg(0, 0));
        h.write("b.jpg", &shot_jpeg(2, 0));
        h.import();
        let [a, b] = [h.photo_named("a.jpg").id, h.photo_named("b.jpg").id];

        repo::set_status(&mut h.state.db.lock(), &[b], PickStatus::Picked).unwrap();
        repo::set_rating(&h.state.db.lock(), a, 4).unwrap();
        let picked = h.photos_where(&PhotoFilter {
            status: Some(PickStatus::Picked),
            ..PhotoFilter::default()
        });
        assert_eq!(picked.iter().map(|p| p.id).collect::<Vec<_>>(), vec![b]);
        assert_eq!(h.photo_named("a.jpg").rating, 4);
        assert!(matches!(
            repo::set_status(
                &mut h.state.db.lock(),
                &[a, PhotoId(999)],
                PickStatus::Rejected
            ),
            Err(AppError::NotFound(_))
        ));
        assert_eq!(
            h.photo_named("a.jpg").status,
            PickStatus::Unreviewed,
            "all or nothing"
        );

        let days = repo::list_days(&h.state.db.lock()).unwrap();
        assert_eq!(days.len(), 1);
        assert_eq!(
            (days[0].day.as_str(), days[0].photo_count),
            ("2026-10-03", 2)
        );
        let none = h.photos_where(&PhotoFilter {
            day: Some("2026-10-04".to_owned()),
            ..PhotoFilter::default()
        });
        assert!(none.is_empty());

        let roots = repo::list_roots(&h.state.db.lock()).unwrap();
        assert_eq!(roots.len(), 1);
        assert_eq!(roots[0].photo_count, 2);
        let again = repo::add_root(&h.state.db.lock(), &h.root.path).unwrap();
        assert_eq!(again.id, h.root.id, "adding the same folder is idempotent");

        let removed = repo::remove_root(&mut h.state.db.lock(), h.root.id).unwrap();
        assert_eq!(removed.photo_ids.len(), 2);
        assert!(h.photos().is_empty());
        assert!(h.groups().is_empty());
    }

    fn scan_only(state: &AppState, root: &LibraryRoot) {
        let found = scan::discover(Path::new(&root.path)).unwrap();
        let known = repo::known_files(&state.db.lock(), root.id).unwrap();
        let plan = plan_scan(&found, &known, &state.paths.thumbs);
        repo::apply_scan(&mut state.db.lock(), root.id, &plan.scanned, &plan.missing).unwrap();
    }

    #[test]
    fn a_cancelled_worker_cannot_overwrite_another_photo() {
        let h = Harness::new();
        h.write("old.jpg", &shot_jpeg(0, 0));
        scan_only(&h.state, &h.root);
        let stale = repo::pending_photos(&h.state.db.lock(), h.root.id)
            .unwrap()
            .remove(0);
        repo::remove_root(&mut h.state.db.lock(), h.root.id).unwrap();

        let other = tempfile::tempdir().unwrap();
        std::fs::write(other.path().join("new.jpg"), shot_jpeg(1, 0)).unwrap();
        let root = repo::add_root(&h.state.db.lock(), other.path().to_str().unwrap()).unwrap();
        scan_only(&h.state, &root);
        let fresh = h.photo_named("new.jpg");
        assert_ne!(fresh.id, stale.id, "photo ids are never reused");

        let late = AnalyzedPhoto {
            camera: Some("stale worker".to_owned()),
            ..AnalyzedPhoto::default()
        };
        store_outcome(&h.state, &stale, &Ok(late));
        store_outcome(&h.state, &stale, &Err(AppError::Invalid("late".to_owned())));

        let detail = repo::get_photo(&h.state.db.lock(), &h.state.paths.thumbs, fresh.id).unwrap();
        assert_eq!(detail.summary.import_state, ImportState::Pending);
        assert_eq!((detail.camera, detail.import_error), (None, None));
    }

    #[test]
    fn a_stale_outcome_for_a_reused_id_is_dropped() {
        let h = Harness::new();
        h.write("a.jpg", &shot_jpeg(0, 0));
        scan_only(&h.state, &h.root);
        let mut stale = repo::pending_photos(&h.state.db.lock(), h.root.id)
            .unwrap()
            .remove(0);
        stale.path = h.library.path().join("someone-else.jpg");

        store_outcome(&h.state, &stale, &Ok(AnalyzedPhoto::default()));

        assert_eq!(h.photo_named("a.jpg").import_state, ImportState::Pending);
    }

    #[test]
    fn removing_a_root_deletes_proxies_no_other_photo_uses() {
        let h = Harness::new();
        h.write("own.jpg", &shot_jpeg(0, 0));
        h.write("shared.jpg", &shot_jpeg(1, 0));
        h.import();
        let other = tempfile::tempdir().unwrap();
        std::fs::write(other.path().join("copy.jpg"), shot_jpeg(1, 0)).unwrap();
        let other_root =
            repo::add_root(&h.state.db.lock(), other.path().to_str().unwrap()).unwrap();
        let ticket = h.state.imports.begin(other_root.id).unwrap();
        run_import(&h.state, &ticket, other.path()).unwrap();
        drop(ticket);

        let proxies = |name: &str| {
            let id = h.photo_named(name).id;
            let (source, fp) = repo::photo_source(&h.state.db.lock(), id).unwrap();
            let preview = thumbs::ensure_preview(&h.state.paths.previews, &source, &fp).unwrap();
            (thumb_path(&h.state.paths.thumbs, &fp), preview)
        };
        let own = proxies("own.jpg");
        let shared = proxies("shared.jpg");
        assert_eq!(shared, proxies("copy.jpg"), "same content, same proxies");

        remove_root(&h.state, h.root.id).unwrap();

        assert!(!own.0.exists() && !own.1.exists(), "own proxies deleted");
        assert!(
            shared.0.exists() && shared.1.exists(),
            "copy.jpg still uses them"
        );
    }

    #[test]
    fn an_undated_photo_is_dated_by_its_local_modification_time() {
        let h = Harness::new();
        let path = h.library.path().join("screenshot.png");
        RgbImage::from_pixel(40, 30, image::Rgb([1, 2, 3]))
            .save(&path)
            .unwrap();
        let utc = time::macros::datetime!(2026-10-03 20:30:00 UTC);
        std::fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(utc.into())
            .unwrap();

        h.import();

        let local = utc.to_offset(UtcOffset::local_offset_at(utc).unwrap());
        let expected = local
            .format(format_description!(
                "[year]-[month]-[day]T[hour]:[minute]:[second][offset_hour sign:mandatory]:[offset_minute]"
            ))
            .unwrap();
        let shot_at = h.photo_named("screenshot.png").shot_at.unwrap();
        assert_eq!(shot_at, expected);
        let days = repo::list_days(&h.state.db.lock()).unwrap();
        assert_eq!(days[0].day, local.date().to_string());
    }

    #[test]
    fn local_mtime_text_carries_the_offset_and_local_day() {
        let utc = time::macros::datetime!(2026-10-03 20:30:00 UTC);
        assert_eq!(
            local_text(utc, time::macros::offset!(+9)).as_deref(),
            Some("2026-10-04T05:30:00+09:00")
        );
        assert_eq!(
            local_text(utc, UtcOffset::UTC).as_deref(),
            Some("2026-10-03T20:30:00+00:00")
        );
    }

    fn to_resume(h: &Harness) -> Vec<RootId> {
        repo::roots_to_resume(&h.state.db.lock())
            .unwrap()
            .into_iter()
            .map(|r| r.id)
            .collect()
    }

    #[test]
    fn an_interrupted_import_resumes_at_startup() {
        let h = Harness::new();
        h.write("a.jpg", &shot_jpeg(0, 0));
        h.write("b.jpg", &shot_jpeg(0, 1));
        assert_eq!(to_resume(&h), vec![h.root.id], "added but never imported");

        scan_only(&h.state, &h.root);
        assert_eq!(
            to_resume(&h),
            vec![h.root.id],
            "crashed with pending photos"
        );

        h.import();
        assert_eq!(to_resume(&h), Vec::<RootId>::new());
        assert!(
            h.photos()
                .iter()
                .all(|p| p.import_state == ImportState::Ready && p.group_id.is_some())
        );

        let ticket = h.state.imports.begin(h.root.id).unwrap();
        h.state.imports.cancel(h.root.id);
        run_import(&h.state, &ticket, h.library.path()).unwrap();
        drop(ticket);
        assert_eq!(to_resume(&h), vec![h.root.id], "stopped before finishing");

        h.import();
        assert_eq!(to_resume(&h), Vec::<RootId>::new());
    }

    #[test]
    fn a_change_past_the_first_bytes_gets_new_cached_proxies() {
        let h = Harness::new();
        let mut bytes = shot_jpeg(0, 0);
        bytes.resize(200 * 1024, 0);
        let path = h.write("a.jpg", &bytes);
        h.import();
        let id = h.photo_named("a.jpg").id;
        let (_, before) = repo::photo_source(&h.state.db.lock(), id).unwrap();

        bytes[150 * 1024] = 1;
        std::fs::write(&path, &bytes).unwrap();
        let later = std::fs::metadata(&path).unwrap().modified().unwrap() + Duration::from_secs(2);
        std::fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(later)
            .unwrap();
        h.import();

        let (_, after) = repo::photo_source(&h.state.db.lock(), id).unwrap();
        assert_ne!(after, before);
        assert!(thumb_path(&h.state.paths.thumbs, &after).exists());
    }

    fn set_mode(path: &Path, mode: u32) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
    }

    #[test]
    fn an_unreadable_folder_does_not_mark_its_photos_missing() {
        let h = Harness::new();
        h.write("a.jpg", &shot_jpeg(0, 0));
        let locked = h.write("day1/b.jpg", &shot_jpeg(0, 1));
        h.import();

        let dir = locked.parent().unwrap();
        set_mode(dir, 0o000);
        h.import();
        set_mode(dir, 0o755);

        assert_eq!(h.photo_named("b.jpg").import_state, ImportState::Ready);
    }

    #[test]
    fn a_deleted_folder_marks_its_photos_missing() {
        let h = Harness::new();
        h.write("a.jpg", &shot_jpeg(0, 0));
        let gone = h.write("day1/deep/b.jpg", &shot_jpeg(0, 1));
        h.import();

        std::fs::remove_dir_all(gone.parent().unwrap().parent().unwrap()).unwrap();
        h.import();

        assert_eq!(h.photo_named("b.jpg").import_state, ImportState::Missing);
        assert_eq!(h.photo_named("a.jpg").import_state, ImportState::Ready);
    }

    #[test]
    fn an_unavailable_root_fails_without_touching_its_photos() {
        let h = Harness::new();
        h.write("a.jpg", &shot_jpeg(0, 0));
        h.import();
        h.sink.take();

        let unplugged = h.library.path().with_extension("unplugged");
        std::fs::rename(h.library.path(), &unplugged).unwrap();
        let ticket = h.state.imports.begin(h.root.id).unwrap();
        let result = run_import(&h.state, &ticket, h.library.path());
        std::fs::rename(&unplugged, h.library.path()).unwrap();

        assert!(result.is_err());
        assert_eq!(h.photo_named("a.jpg").import_state, ImportState::Ready);
        assert!(matches!(
            h.sink.take().as_slice(),
            [AppEvent::ImportProgress { progress }] if progress.done && progress.error.is_some()
        ));
    }

    #[test]
    fn one_import_per_root_at_a_time() {
        let tracker = ImportTracker::default();
        let ticket = tracker.begin(RootId(1)).unwrap();
        assert!(tracker.begin(RootId(1)).is_none());
        assert!(tracker.begin(RootId(2)).is_some());
        tracker.cancel(RootId(1));
        assert!(ticket.is_cancelled());
        drop(ticket);
        assert!(tracker.begin(RootId(1)).is_some());
    }
}
