use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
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

struct ActiveWatch {
    watch_id: u64,
    notebook_id: String,
    _watcher: RecommendedWatcher,
}

#[derive(Default)]
pub struct WatcherRegistry {
    next_id: AtomicU64,
    active: Mutex<Option<ActiveWatch>>,
}

pub(crate) fn is_relevant_event_kind(kind: &EventKind) -> bool {
    matches!(
        kind,
        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
    )
}

pub(crate) fn should_ignore_watch_path(path: &Path) -> bool {
    if path.components().any(|c| c.as_os_str() == ".notebook") {
        return true;
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy())
        .unwrap_or_default();
    name.contains(".tmp.")
        || name.ends_with(".tmp")
        || name.ends_with("-wal")
        || name.ends_with("-shm")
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
fn resolve_watch_target(root_path: &str, workspace_dir: Option<&Path>) -> Option<PathBuf> {
    let raw = Path::new(root_path);
    if raw.is_absolute() {
        return raw.exists().then(|| raw.to_path_buf());
    }

    if let Some(ws_dir) = workspace_dir {
        let candidate = ws_dir.join(raw);
        if candidate.exists() {
            return Some(candidate);
        }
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
    fn install_active_watch(&self, notebook_id: String, watcher: RecommendedWatcher) -> u64 {
        let watch_id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        if let Ok(mut guard) = self.active.lock() {
            // Single active slot: replacing immediately drops any previous watcher & closes its debounce thread
            *guard = Some(ActiveWatch {
                watch_id,
                notebook_id,
                _watcher: watcher,
            });
        }
        watch_id
    }

    pub fn watch(
        &self,
        app: AppHandle,
        notebook_id: String,
        root_path: String,
        workspace_dir: Option<&Path>,
    ) -> Result<u64, String> {
        let Some(target) = resolve_watch_target(&root_path, workspace_dir) else {
            return Ok(0);
        };

        let (tx, rx) = mpsc::channel::<Vec<String>>();

        // Initialize and register OS directory watches BEFORE spawning debounce thread so errors leak 0 threads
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

        Ok(self.install_active_watch(notebook_id, watcher))
    }

    pub fn unwatch(&self, notebook_id: &str, watch_id: Option<u64>) {
        if let Ok(mut guard) = self.active.lock() {
            let should_remove = match guard.as_ref() {
                Some(curr) => {
                    curr.notebook_id == notebook_id
                        && watch_id.map_or(true, |id| id == 0 || curr.watch_id == id)
                }
                None => false,
            };
            if should_remove {
                *guard = None;
            }
        }
    }

    pub fn unwatch_all(&self) {
        if let Ok(mut guard) = self.active.lock() {
            *guard = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        filter_watch_paths, is_relevant_event_kind, merge_coalesced_paths,
        should_ignore_watch_path, WatcherRegistry,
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
        // User note containing ".notebook" in filename must NOT be ignored
        assert!(!should_ignore_watch_path(Path::new("nb/notes/my.notebook.md")));

        let filtered = filter_watch_paths(&[
            PathBuf::from("nb/.notebook/index.sqlite"),
            PathBuf::from("nb/sources/paper.pdf"),
            PathBuf::from("nb/notes/a.tmp"),
            PathBuf::from("nb/notes/b.md"),
            PathBuf::from("nb/notes/my.notebook.md"),
        ]);
        assert_eq!(
            filtered,
            vec![
                "nb/sources/paper.pdf".to_string(),
                "nb/notes/b.md".to_string(),
                "nb/notes/my.notebook.md".to_string(),
            ]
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

    #[test]
    fn single_active_watch_slot_guards_against_stale_unwatch_race() {
        let reg = WatcherRegistry::default();
        let w1 = notify::recommended_watcher(|_| {}).expect("watcher 1");
        let w2 = notify::recommended_watcher(|_| {}).expect("watcher 2");

        let id1 = reg.install_active_watch("nb_1".to_string(), w1);
        let id2 = reg.install_active_watch("nb_1".to_string(), w2);
        assert!(id2 > id1);

        // Stale unwatch with old watch_id must NOT drop the newer active watcher
        reg.unwatch("nb_1", Some(id1));
        assert!(reg.active.lock().unwrap().as_ref().map(|a| a.watch_id) == Some(id2));

        // Matching watch_id cleanly drops the active watcher
        reg.unwatch("nb_1", Some(id2));
        assert!(reg.active.lock().unwrap().is_none());

        // unwatch_all clears any active watcher unconditionally
        let w3 = notify::recommended_watcher(|_| {}).expect("watcher 3");
        reg.install_active_watch("nb_2".to_string(), w3);
        reg.unwatch_all();
        assert!(reg.active.lock().unwrap().is_none());
    }
}
