// Prevents additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod sidecar;
mod watcher;

use watcher::WatcherRegistry;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(WatcherRegistry::default())
        .invoke_handler(tauri::generate_handler![
            commands::get_backend_connection,
            commands::pick_files,
            commands::pick_directory,
            commands::open_in_explorer,
            commands::open_with_default_app,
            commands::watch_notebook_dir,
            commands::unwatch_notebook_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NotebookAssistant Tauri shell");
}
