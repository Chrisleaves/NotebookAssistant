use std::process::Command;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::watcher::WatcherRegistry;

#[derive(Debug, Serialize)]
pub struct BackendConnection {
    pub base_url: String,
    pub token: String,
    pub dev_mode: bool,
}

#[tauri::command]
pub fn get_backend_connection() -> BackendConnection {
    let base_url = std::env::var("NOTEBOOK_API_BASE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:18765".to_string());
    let token = std::env::var("NOTEBOOK_API_TOKEN")
        .unwrap_or_else(|_| "dev-local-token".to_string());
    let dev_mode = std::env::var("NOTEBOOK_DEV_MODE")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(cfg!(debug_assertions));

    BackendConnection {
        base_url,
        token,
        dev_mode,
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn pick_files(
    app: AppHandle,
    multiple: bool,
    extensions: Vec<String>,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let clean_exts: Vec<String> = extensions
            .into_iter()
            .map(|e| e.trim_start_matches('.').to_string())
            .filter(|e| !e.is_empty())
            .collect();
        let ext_refs: Vec<&str> = clean_exts.iter().map(|s| s.as_str()).collect();

        let mut builder = app.dialog().file();
        if !ext_refs.is_empty() {
            builder = builder.add_filter("Supported Documents", &ext_refs);
        }

        if multiple {
            let picked = builder.blocking_pick_files();
            Ok(picked
                .unwrap_or_default()
                .into_iter()
                .filter_map(|p| p.into_path().ok())
                .map(|p| p.to_string_lossy().to_string())
                .collect())
        } else {
            let picked = builder.blocking_pick_file();
            Ok(picked
                .and_then(|p| p.into_path().ok())
                .map(|p| vec![p.to_string_lossy().to_string()])
                .unwrap_or_default())
        }
    })
    .await
    .map_err(|e| format!("File picker task failed: {e}"))?
}

#[tauri::command(rename_all = "snake_case")]
pub async fn pick_directory(
    app: AppHandle,
    default_path: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app.dialog().file();
        if let Some(path) = default_path {
            let trimmed = path.trim();
            if !trimmed.is_empty() && std::path::Path::new(trimmed).exists() {
                builder = builder.set_directory(trimmed);
            }
        }
        let picked = builder.blocking_pick_folder();
        Ok(picked
            .and_then(|p| p.into_path().ok())
            .map(|p| p.to_string_lossy().to_string()))
    })
    .await
    .map_err(|e| format!("Directory picker task failed: {e}"))?
}

#[tauri::command(rename_all = "snake_case")]
pub fn open_in_explorer(abs_path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg("/select,")
            .arg(&abs_path)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = abs_path;
        Err("open_in_explorer is implemented for Windows targets".to_string())
    }
}

#[tauri::command(rename_all = "snake_case")]
pub fn open_with_default_app(abs_path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &abs_path])
            .spawn()
            .map_err(|e| format!("Failed to open file with default app: {e}"))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = abs_path;
        Err("open_with_default_app is implemented for Windows targets".to_string())
    }
}

#[tauri::command(rename_all = "snake_case")]
pub fn watch_notebook_dir(
    app: AppHandle,
    registry: State<'_, WatcherRegistry>,
    notebook_id: String,
    root_path: String,
) -> Result<(), String> {
    registry.watch(app, notebook_id, root_path)
}

#[tauri::command(rename_all = "snake_case")]
pub fn unwatch_notebook_dir(
    registry: State<'_, WatcherRegistry>,
    notebook_id: String,
) -> Result<(), String> {
    registry.unwatch(&notebook_id);
    Ok(())
}
