//! The whole local workflow with real components: import a folder, group it, pick and
//! edit, compose a draft, queue it, approve it, publish through the mock publisher.
//! Only the Instagram/R2 network edge is mocked.

use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use image::{GenericImageView, RgbImage};

use crate::db::Db;
use crate::edit::{Adjustments, Aspect, CropAspect, EditRecipe};
use crate::events::RecordingSink;
use crate::ids::{DraftId, JobId};
use crate::library::exif::test_support::{ExifSpec, jpeg_with_exif};
use crate::library::{PhotoFilter, PickStatus, import, repo as library};
use crate::publish::jobs::{self, JobRow};
use crate::publish::render::EditRenderer;
use crate::publish::secrets::memory::MemoryStore;
use crate::publish::{Handle, JobEvent, JobState, live};
use crate::state::{AppPaths, AppState};

fn write_scene(dir: &Path, name: &str, colour: [u8; 3], times: &[&str]) {
    for (i, time) in times.iter().enumerate() {
        let mut img = RgbImage::from_pixel(1200, 900, image::Rgb(colour));
        for x in 0..1200u32 {
            let shade = u8::try_from(x * 255 / 1200).unwrap();
            img.put_pixel(
                x,
                450 + u32::try_from(i).unwrap(),
                image::Rgb([shade, shade, shade]),
            );
        }
        let bytes = jpeg_with_exif(
            &img,
            &ExifSpec {
                date_time_original: Some(time),
                offset_time_original: Some("+09:00"),
                gps: None,
                make: Some("FUJIFILM"),
                model: Some("X-T5"),
            },
        );
        std::fs::write(dir.join(format!("{name}-{i}.jpg")), bytes).unwrap();
    }
}

fn wait_for(db: &Db, id: JobId, want: JobState) -> JobRow {
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        let row = jobs::load(&db.lock(), id).unwrap();
        if row.state == want {
            return row;
        }
        assert!(
            !matches!(row.state, JobState::Failed | JobState::NeedsReview),
            "job ended in {:?}: {:?}",
            row.state,
            row.last_error
        );
        assert!(Instant::now() < deadline, "timed out in {:?}", row.state);
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// Imports the folder, checks grouping, picks the first scene, edits one photo and
/// composes a portrait draft from it with the edited photo second.
fn import_pick_and_compose(state: &AppState, sink: &RecordingSink, dir: &Path) -> DraftId {
    let root = library::add_root(&state.db.lock(), dir.to_str().unwrap()).unwrap();
    let ticket = state.imports.begin(root.id).unwrap();
    let progress = import::run_import(state, &ticket, Path::new(&root.path)).unwrap();
    drop(ticket);
    assert_eq!((progress.processed, progress.failed), (5, 0));

    let groups = crate::grouping::store::list_groups(&state.db.lock()).unwrap();
    let sizes: Vec<u32> = groups.iter().map(|g| g.photo_count).collect();
    assert_eq!(sizes, vec![3, 2], "one group per scene");

    let lake = library::list_photos(
        &state.db.lock(),
        &state.paths.thumbs,
        &PhotoFilter {
            group_id: Some(groups[0].id),
            ..PhotoFilter::default()
        },
    )
    .unwrap();
    assert!(lake.iter().all(|p| p.thumb_path.is_some()));
    let ids: Vec<_> = lake.iter().map(|p| p.id).collect();
    library::set_status(&mut state.db.lock(), &ids, PickStatus::Picked).unwrap();

    let brighter = EditRecipe {
        aspect: CropAspect::Fixed(Aspect::Portrait),
        adjustments: Adjustments {
            exposure: 1.0,
            ..Adjustments::NEUTRAL
        },
        ..EditRecipe::default()
    };
    crate::edit::repo::save_recipe(&state.db.lock(), sink, ids[0], &brighter).unwrap();

    let draft = crate::draft::repo::create(
        &state.db.lock(),
        sink,
        "湖",
        Aspect::Portrait,
        &[ids[2], ids[0], ids[1]],
    )
    .unwrap();
    crate::draft::repo::update(
        &state.db.lock(),
        sink,
        draft.id,
        &crate::draft::DraftPatch {
            caption: Some("朝の湖 #lake".into()),
            ..crate::draft::DraftPatch::default()
        },
    )
    .unwrap();

    draft.id
}

#[test]
fn folder_to_published_post_through_the_mock_publisher() {
    let cache = tempfile::tempdir().unwrap();
    let library_dir = tempfile::tempdir().unwrap();
    write_scene(
        library_dir.path(),
        "lake",
        [40, 90, 160],
        &[
            "2026:10:03 09:00:00",
            "2026:10:03 09:00:03",
            "2026:10:03 09:00:06",
        ],
    );
    write_scene(
        library_dir.path(),
        "forest",
        [30, 120, 50],
        &["2026:10:03 15:00:00", "2026:10:03 15:00:04"],
    );
    let before: Vec<(std::path::PathBuf, Vec<u8>)> = std::fs::read_dir(library_dir.path())
        .unwrap()
        .map(|e| {
            let path = e.unwrap().path();
            let bytes = std::fs::read(&path).unwrap();
            (path, bytes)
        })
        .collect();

    let sink = Arc::new(RecordingSink::default());
    let state = AppState {
        db: Db::open_in_memory().unwrap(),
        paths: AppPaths::create(cache.path()).unwrap(),
        events: sink.clone(),
        imports: import::ImportTracker::default(),
        publish: Handle::default(),
    };

    let draft_id = import_pick_and_compose(&state, &sink, library_dir.path());

    let runtime = tokio::runtime::Runtime::new().unwrap();
    let worker = live::worker(
        &state.db,
        &state.paths,
        state.events.clone(),
        &state.publish,
        Arc::new(MemoryStore::default()),
        Arc::new(EditRenderer {
            db: state.db.clone(),
        }),
    )
    .unwrap();
    runtime.spawn(worker.run());

    let job = jobs::enqueue(&state.db, sink.as_ref(), draft_id).unwrap();
    state.publish.wake();
    let ready = wait_for(&state.db, job.id, JobState::AwaitingApproval);
    assert!(
        ready.progress.media_id.is_none(),
        "nothing publishes before approval"
    );
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(
        jobs::load(&state.db.lock(), job.id).unwrap().state,
        JobState::AwaitingApproval,
        "the job waits for approval indefinitely"
    );

    let rendered: Vec<_> = ready
        .progress
        .items
        .iter()
        .map(|item| item.rendered.clone().unwrap())
        .collect();
    assert_eq!(rendered.len(), 3);
    for path in &rendered {
        let img = image::open(path).unwrap();
        assert_eq!(img.dimensions(), (1080, 1350), "portrait export size");
    }
    let edited_index = 1;
    let edited = image::open(&rendered[edited_index]).unwrap().to_rgb8();
    let plain = image::open(&rendered[0]).unwrap().to_rgb8();
    assert!(
        edited.get_pixel(20, 20)[2] > plain.get_pixel(20, 20)[2],
        "the saved exposure edit reaches the published file"
    );

    jobs::act(&state.db, sink.as_ref(), job.id, JobEvent::Approve).unwrap();
    state.publish.wake();
    let published = wait_for(&state.db, job.id, JobState::Published);
    assert!(published.progress.media_id.is_some());

    for (path, bytes) in before {
        assert_eq!(
            std::fs::read(&path).unwrap(),
            bytes,
            "source {path:?} untouched"
        );
    }
}
