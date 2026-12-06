use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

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

impl WatcherRegistry {
    pub fn watch(&self, app: AppHandle, notebook_id: String, root_path: String) -> Result<(), String> {
        let nb_id = notebook_id.clone();
        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                let paths: Vec<String> = event
                    .paths
                    .iter()
                    .filter(|p| {
                        let s = p.to_string_lossy();
                        !s.contains(".notebook") && !s.ends_with(".tmp")
                    })
                    .map(|p| p.to_string_lossy().to_string())
                    .collect();
                if !paths.is_empty() {
                    let _ = app.emit(
                        "fs-changed",
                        FsChangedPayload {
                            notebook_id: nb_id.clone(),
                            paths,
                        },
                    );
                }
            }
        })
        .map_err(|e| format!("Failed to initialize filesystem watcher: {e}"))?;

        let target = Path::new(&root_path);
        if target.exists() {
            watcher
                .watch(target, RecursiveMode::Recursive)
                .map_err(|e| format!("Failed to watch directory {root_path}: {e}"))?;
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
