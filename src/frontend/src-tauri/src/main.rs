// Prevents additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod sidecar;
mod updater;
mod watcher;

use sidecar::SidecarState;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, WindowEvent};
use watcher::WatcherRegistry;

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(WatcherRegistry::default())
        .setup(|app| {
            let sidecar_state = SidecarState::initialize(app.handle());
            app.manage(sidecar_state);

            // Native Windows System Tray icon (minimize-to-tray support)
            let show_item = MenuItemBuilder::with_id("tray_show", "显示主窗口").build(app)?;
            let quit_item = MenuItemBuilder::with_id("tray_quit", "完全退出").build(app)?;
            let tray_menu = MenuBuilder::new(app)
                .items(&[&show_item, &quit_item])
                .build()?;

            let mut tray_builder = TrayIconBuilder::with_id("na-main-tray")
                .tooltip("NotebookAssistant")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app_handle, event| match event.id().as_ref() {
                    "tray_show" => show_main_window(app_handle),
                    "tray_quit" => {
                        app_handle.state::<WatcherRegistry>().unwatch_all();
                        if let Some(sidecar) = app_handle.try_state::<SidecarState>() {
                            sidecar.shutdown();
                        }
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| match event {
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    }
                    | TrayIconEvent::DoubleClick {
                        button: MouseButton::Left,
                        ..
                    } => {
                        show_main_window(tray.app_handle());
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.emit("na-close-requested", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_backend_connection,
            commands::pick_files,
            commands::pick_directory,
            commands::open_in_explorer,
            commands::open_with_default_app,
            commands::hide_to_tray,
            commands::exit_app,
            commands::watch_notebook_dir,
            commands::unwatch_notebook_dir,
            updater::check_latest_release,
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
