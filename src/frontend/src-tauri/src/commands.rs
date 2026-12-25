use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::watcher::WatcherRegistry;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Resolve an absolute or workspace-relative path to a normalized OS path and verify it exists.
fn resolve_existing_path(raw_path: &str) -> Result<String, String> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err("目标路径不能为空".to_string());
    }

    let raw = Path::new(trimmed);
    let mut resolved: Option<PathBuf> = None;

    if raw.is_absolute() && raw.exists() {
        resolved = Some(raw.to_path_buf());
    } else if !raw.is_absolute() {
        if let Ok(ws_env) = std::env::var("NOTEBOOK_WORKSPACE_ROOT") {
            let candidate = PathBuf::from(ws_env.trim()).join(raw);
            if candidate.exists() {
                resolved = Some(candidate);
            }
        }
        if resolved.is_none() {
            if let Ok(cwd) = std::env::current_dir() {
                let direct = cwd.join(raw);
                if direct.exists() {
                    resolved = Some(direct);
                } else {
                    for ancestor in cwd.ancestors() {
                        let under_local_ws = ancestor.join("local_workspace").join(raw);
                        if under_local_ws.exists() {
                            resolved = Some(under_local_ws);
                            break;
                        }
                        let under_ancestor = ancestor.join(raw);
                        if under_ancestor.exists() {
                            resolved = Some(under_ancestor);
                            break;
                        }
                    }
                }
            }
        }
    }

    let existing = resolved.ok_or_else(|| format!("目标文件或目录不存在: {trimmed}"))?;
    let canonical = existing.canonicalize().unwrap_or(existing);
    let mut text = canonical.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    {
        if let Some(stripped) = text.strip_prefix(r"\\?\") {
            text = stripped.to_string();
        }
    }
    Ok(text)
}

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
        let target = resolve_existing_path(&abs_path)?;
        Command::new("explorer")
            .arg("/select,")
            .arg(&target)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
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
        let target = resolve_existing_path(&abs_path)?;
        Command::new("cmd")
            .args(["/C", "start", "", &target])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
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
) -> Result<u64, String> {
    registry.watch(app, notebook_id, root_path)
}

#[tauri::command(rename_all = "snake_case")]
pub fn unwatch_notebook_dir(
    registry: State<'_, WatcherRegistry>,
    notebook_id: String,
    watch_id: Option<u64>,
) -> Result<(), String> {
    registry.unwatch(&notebook_id, watch_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::resolve_existing_path;

    #[test]
    fn resolve_existing_path_handles_absolute_relative_and_missing() {
        let missing = resolve_existing_path("definitely_missing_phase2_probe.pptx");
        assert!(missing.is_err());

        let cargo_toml = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
        let resolved_abs = resolve_existing_path(&cargo_toml.to_string_lossy()).expect("abs path");
        assert!(resolved_abs.ends_with("Cargo.toml"));
        assert!(!resolved_abs.starts_with(r"\\?\"));
    }
}
