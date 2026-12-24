use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

const WATCH_DEBOUNCE: Duration = Duration::from_millis(400);
const WATCH_MAX_BURST: Duration = Duration::from_millis(2000);
const MAX_COALESCED_PATHS: usize = 64;

#[derive(Clone, Serialize)]
pub struct FsChangedPayload {
    pub notebook_id: String,
    pub paths: Vec<String>,
}

#[derive(Default)]
pub struct WatcherRegistry {
    watchers: Mutex<HashMap<String, RecommendedWatcher>>,
}

pub(crate) fn is_relevant_event_kind(kind: &EventKind) -> bool {
    matches!(
        kind,
        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
    )
}

pub(crate) fn should_ignore_watch_path(path: &Path) -> bool {
    let s = path.to_string_lossy();
    s.contains(".notebook")
        || s.contains(".tmp.")
        || s.ends_with(".tmp")
        || s.ends_with("-wal")
        || s.ends_with("-shm")
}

pub(crate) fn filter_watch_paths(paths: &[PathBuf]) -> Vec<String> {
    paths
        .iter()
        .filter(|p| !should_ignore_watch_path(p))
        .map(|p| p.to_string_lossy().to_string())
        .collect()
}

pub(crate) fn merge_coalesced_paths(
    pending: &mut Vec<String>,
    seen: &mut HashSet<String>,
    incoming: Vec<String>,
    max_len: usize,
) {
    for path in incoming {
        if pending.len() >= max_len {
            break;
        }
        if seen.insert(path.clone()) {
            pending.push(path);
        }
    }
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
        let Some(target) = resolve_watch_target(&root_path) else {
            return Ok(());
        };

        let (tx, rx) = mpsc::channel::<Vec<String>>();
        let emit_nb_id = notebook_id.clone();
        let emit_app = app.clone();

        std::thread::Builder::new()
            .name(format!("na-watch-{notebook_id}"))
            .spawn(move || {
                while let Ok(first_batch) = rx.recv() {
                    let mut pending = Vec::new();
                    let mut seen = HashSet::new();
                    merge_coalesced_paths(&mut pending, &mut seen, first_batch, MAX_COALESCED_PATHS);

                    let burst_start = Instant::now();
                    let mut deadline = burst_start + WATCH_DEBOUNCE;
                    let max_deadline = burst_start + WATCH_MAX_BURST;

                    loop {
                        let now = Instant::now();
                        if now >= deadline || now >= max_deadline {
                            break;
                        }
                        let wait = std::cmp::min(deadline, max_deadline).saturating_duration_since(now);
                        match rx.recv_timeout(wait) {
                            Ok(more_paths) => {
                                merge_coalesced_paths(
                                    &mut pending,
                                    &mut seen,
                                    more_paths,
                                    MAX_COALESCED_PATHS,
                                );
                                deadline = std::cmp::min(Instant::now() + WATCH_DEBOUNCE, max_deadline);
                            }
                            Err(mpsc::RecvTimeoutError::Timeout) => break,
                            Err(mpsc::RecvTimeoutError::Disconnected) => return,
                        }
                    }

                    if !pending.is_empty() {
                        let _ = emit_app.emit(
                            "fs-changed",
                            FsChangedPayload {
                                notebook_id: emit_nb_id.clone(),
                                paths: pending,
                            },
                        );
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn debounce thread: {e}"))?;

        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                if !is_relevant_event_kind(&event.kind) {
                    return;
                }
                let paths = filter_watch_paths(&event.paths);
                if paths.is_empty() {
                    return;
                }
                let _ = tx.send(paths);
            }
        })
        .map_err(|e| format!("Failed to initialize filesystem watcher: {e}"))?;

        // For managed notebooks (sources/notes/studio present), watch only content subdirectories
        // so SQLite WAL/SHM and render-cache writes inside .notebook/ never wake ReadDirectoryChangesW.
        let managed_subdirs = ["sources", "notes", "studio"]
            .iter()
            .map(|sub| target.join(sub))
            .filter(|p| p.is_dir())
            .collect::<Vec<_>>();

        if managed_subdirs.len() == 3 {
            for sub in &managed_subdirs {
                watcher
                    .watch(sub, RecursiveMode::Recursive)
                    .map_err(|e| format!("Failed to watch directory {}: {e}", sub.display()))?;
            }
        } else {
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

#[cfg(test)]
mod tests {
    use super::{
        filter_watch_paths, is_relevant_event_kind, merge_coalesced_paths,
        should_ignore_watch_path,
    };
    use notify::event::{AccessKind, CreateKind, DataChange, ModifyKind, RemoveKind};
    use notify::EventKind;
    use std::collections::HashSet;
    use std::path::{Path, PathBuf};

    #[test]
    fn filters_out_access_events_and_internal_temp_paths() {
        assert!(!is_relevant_event_kind(&EventKind::Access(AccessKind::Any)));
        assert!(is_relevant_event_kind(&EventKind::Create(CreateKind::File)));
        assert!(is_relevant_event_kind(&EventKind::Modify(ModifyKind::Data(
            DataChange::Any
        ))));
        assert!(is_relevant_event_kind(&EventKind::Remove(RemoveKind::File)));

        assert!(should_ignore_watch_path(Path::new("nb/.notebook/index.sqlite-wal")));
        assert!(should_ignore_watch_path(Path::new("nb/notes/note.md.tmp.123")));
        assert!(!should_ignore_watch_path(Path::new("nb/notes/idea.md")));

        let filtered = filter_watch_paths(&[
            PathBuf::from("nb/.notebook/index.sqlite"),
            PathBuf::from("nb/sources/paper.pdf"),
            PathBuf::from("nb/notes/a.tmp"),
            PathBuf::from("nb/notes/b.md"),
        ]);
        assert_eq!(
            filtered,
            vec!["nb/sources/paper.pdf".to_string(), "nb/notes/b.md".to_string()]
        );
    }

    #[test]
    fn merges_and_caps_coalesced_paths_without_duplicates() {
        let mut pending = Vec::new();
        let mut seen = HashSet::new();
        merge_coalesced_paths(
            &mut pending,
            &mut seen,
            vec!["a.md".into(), "b.pdf".into(), "a.md".into()],
            3,
        );
        merge_coalesced_paths(
            &mut pending,
            &mut seen,
            vec!["b.pdf".into(), "c.docx".into(), "d.pptx".into()],
            3,
        );
        assert_eq!(pending, vec!["a.md", "b.pdf", "c.docx"]);
    }
}
