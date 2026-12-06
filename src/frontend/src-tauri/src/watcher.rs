use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
pub struct FsChangedPayload {
    pub notebook_id: String,
    pub paths: Vec<String>,
}

#[derive(Default)]
pub struct WatcherRegistry {
    watchers: Mutex<HashMap<String, RecommendedWatcher>>,
}

/// Resolve absolute or workspace-relative notebook root paths (e.g. `notebooks/nb_xxx`).
fn resolve_watch_target(root_path: &str) -> Option<PathBuf> {
    let raw = Path::new(root_path);
    if raw.is_absolute() {
        return raw.exists().then(|| raw.to_path_buf());
    }

    if let Ok(ws_env) = std::env::var("NOTEBOOK_WORKSPACE_ROOT") {
        let ws = PathBuf::from(ws_env.trim());
        let candidate = ws.join(raw);
        if candidate.exists() {
            return Some(candidate);
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        let direct = cwd.join(raw);
        if direct.exists() {
            return Some(direct);
        }
        for ancestor in cwd.ancestors() {
            let under_local_ws = ancestor.join("local_workspace").join(raw);
            if under_local_ws.exists() {
                return Some(under_local_ws);
            }
            let under_ancestor = ancestor.join(raw);
            if under_ancestor.exists() {
                return Some(under_ancestor);
            }
        }
    }

    None
}

impl WatcherRegistry {
    pub fn watch(&self, app: AppHandle, notebook_id: String, root_path: String) -> Result<(), String> {
        let nb_id = notebook_id.clone();
        let last_emit = Mutex::new(Option::<Instant>::None);

        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                let paths: Vec<String> = event
                    .paths
                    .iter()
                    .filter(|p| {
                        let s = p.to_string_lossy();
                        !s.contains(".notebook")
                            && !s.contains(".tmp.")
                            && !s.ends_with(".tmp")
                            && !s.ends_with("-wal")
                            && !s.ends_with("-shm")
                    })
                    .map(|p| p.to_string_lossy().to_string())
                    .collect();
                if paths.is_empty() {
                    return;
                }
                // Simple 300ms throttle to avoid toast storms during batch import or atomic rename
                if let Ok(mut guard) = last_emit.lock() {
                    let now = Instant::now();
                    if let Some(prev) = *guard {
                        if now.duration_since(prev) < Duration::from_millis(300) {
                            return;
                        }
                    }
                    *guard = Some(now);
                }
                let _ = app.emit(
                    "fs-changed",
                    FsChangedPayload {
                        notebook_id: nb_id.clone(),
                        paths,
                    },
                );
            }
        })
        .map_err(|e| format!("Failed to initialize filesystem watcher: {e}"))?;

        if let Some(target) = resolve_watch_target(&root_path) {
            watcher
                .watch(&target, RecursiveMode::Recursive)
                .map_err(|e| format!("Failed to watch directory {}: {e}", target.display()))?;
        }

        if let Ok(mut guard) = self.watchers.lock() {
            guard.insert(notebook_id, watcher);
        }
        Ok(())
    }

    pub fn unwatch(&self, notebook_id: &str) {
        if let Ok(mut guard) = self.watchers.lock() {
            guard.remove(notebook_id);
        }
    }
}
