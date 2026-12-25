// Prevents additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod sidecar;
mod updater;
mod watcher;

use sidecar::SidecarState;
use tauri::Manager;
use watcher::WatcherRegistry;

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(WatcherRegistry::default())
        .setup(|app| {
            let sidecar_state = SidecarState::initialize(app.handle());
            app.manage(sidecar_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_backend_connection,
            commands::pick_files,
            commands::pick_directory,
            commands::open_in_explorer,
            commands::open_with_default_app,
            commands::watch_notebook_dir,
            commands::unwatch_notebook_dir,
            updater::download_update_installer,
            updater::list_cached_updates,
            updater::apply_update_and_restart,
            updater::open_update_dir,
        ])
        .build(tauri::generate_context!())
        .expect("error while building NotebookAssistant Tauri shell");

    app.run(|app_handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            app_handle.state::<WatcherRegistry>().unwatch_all();
            if let Some(sidecar) = app_handle.try_state::<SidecarState>() {
                sidecar.shutdown();
            }
        }
    });
}
