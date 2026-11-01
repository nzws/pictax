mod db;
mod draft;
mod edit;
mod error;
mod events;
mod grouping;
mod ids;
mod imaging;
mod library;
mod publish;
mod settings;
mod state;

use std::sync::Arc;

use tauri::{Emitter, Manager};

use crate::events::{AppEvent, EventSink};
use crate::state::{AppPaths, AppState};

#[derive(Debug)]
struct TauriSink(tauri::AppHandle);

impl EventSink for TauriSink {
    fn emit(&self, event: AppEvent) {
        if let Err(err) = self.0.emit(events::CHANNEL, event) {
            tracing::warn!(%err, "failed to emit app event");
        }
    }
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let data_dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&data_dir)?;
    let paths = AppPaths::create(&app.path().app_cache_dir()?)?;
    let db = db::Db::open(&data_dir.join("pictax.sqlite3"))?;
    let events: Arc<dyn EventSink> = Arc::new(TauriSink(app.handle().clone()));
    let publish = publish::Handle::default();
    let secrets: Arc<dyn publish::secrets::SecretStore> = Arc::new(publish::secrets::Keychain);
    let worker = publish::live::worker(
        &db,
        &paths,
        Arc::clone(&events),
        &publish,
        secrets,
        Arc::new(publish::render::EditRenderer { db: db.clone() }),
    )?;
    tauri::async_runtime::spawn(worker.run());
    app.manage(AppState {
        db,
        paths,
        events,
        imports: library::import::ImportTracker::default(),
        publish,
    });
    library::import::resume_interrupted(&app.state::<AppState>())?;
    Ok(())
}

pub fn run() -> Result<(), tauri::Error> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(setup)
        .invoke_handler(tauri::generate_handler![
            library::commands::add_library_root,
            library::commands::list_library_roots,
            library::commands::remove_library_root,
            library::commands::rescan_library_root,
            library::commands::list_photos,
            library::commands::list_days,
            library::commands::get_photo,
            library::commands::set_photo_status,
            library::commands::set_photo_rating,
            library::commands::get_preview_path,
            grouping::commands::list_groups,
            grouping::commands::regroup,
            grouping::commands::merge_groups,
            grouping::commands::split_group,
            grouping::commands::move_photos,
            grouping::commands::rename_group,
            grouping::commands::set_group_hidden,
            edit::commands::get_recipe,
            edit::commands::save_recipe,
            edit::commands::export_photo,
            edit::commands::get_render_preview,
            edit::commands::suggest_straighten,
            draft::commands::list_drafts,
            draft::commands::create_draft,
            draft::commands::update_draft,
            draft::commands::set_draft_items,
            draft::commands::delete_draft,
            draft::commands::set_draft_location,
            draft::commands::list_locations,
            draft::commands::add_location,
            draft::commands::delete_location,
            publish::commands::enqueue_draft,
            publish::commands::list_jobs,
            publish::commands::approve_publish,
            publish::commands::cancel_job,
            publish::commands::retry_job,
            publish::commands::resolve_review,
            publish::commands::instagram_auth_url,
            publish::commands::instagram_complete_auth,
            publish::commands::instagram_status,
            publish::commands::instagram_logout,
            publish::commands::set_secret,
            publish::commands::has_secret,
            settings::commands::get_settings,
            settings::commands::update_settings,
        ])
        .run(tauri::generate_context!())
}

#[cfg(test)]
mod vertical_slice_tests;
