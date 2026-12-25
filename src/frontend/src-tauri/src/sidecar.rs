//! Production Sidecar Supervisor for bundled Python backend (`na-backend.exe`).
//!
//! - In dev mode (`debug_assertions` or `NOTEBOOK_DEV_MODE=1`): connects directly to the
//!   local VSCode uvicorn server (`127.0.0.1:18765`, `dev-local-token`) without spawning a child.
//! - In packaged release mode: allocates an ephemeral loopback port, generates a 32-byte
//!   cryptographic token, spawns `engine/na-backend.exe` with `CREATE_NO_WINDOW`, attaches it
//!   to a Windows Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`), and verifies `/api/v1/health`.

use std::fs::{self, File};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rand::RngCore;
use tauri::{AppHandle, Manager};

#[cfg(target_os = "windows")]
use std::os::windows::io::AsRawHandle;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct ManagedSidecar {
    child: Child,
    #[cfg(target_os = "windows")]
    job_handle: isize,
}

impl ManagedSidecar {
    fn shutdown(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        #[cfg(target_os = "windows")]
        unsafe {
            if self.job_handle != 0 {
                windows_sys::Win32::Foundation::CloseHandle(
                    self.job_handle as windows_sys::Win32::Foundation::HANDLE,
                );
                self.job_handle = 0;
            }
        }
    }
}

impl Drop for ManagedSidecar {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub struct SidecarState {
    pub base_url: String,
    pub token: String,
    pub dev_mode: bool,
    pub workspace_dir: PathBuf,
    ready: AtomicBool,
    managed: Mutex<Option<ManagedSidecar>>,
}

impl SidecarState {
    pub fn initialize(app: &AppHandle) -> Self {
        let explicit_url = std::env::var("NOTEBOOK_API_BASE_URL").ok().filter(|s| !s.trim().is_empty());
        let env_dev_mode = std::env::var("NOTEBOOK_DEV_MODE")
            .ok()
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"));
        let is_dev = env_dev_mode.unwrap_or(cfg!(debug_assertions)) || explicit_url.is_some();

        if is_dev {
            let base_url = explicit_url.unwrap_or_else(|| "http://127.0.0.1:18765".to_string());
            let token = std::env::var("NOTEBOOK_API_TOKEN")
                .unwrap_or_else(|_| "dev-local-token".to_string());
            let workspace_dir = default_dev_workspace_dir();
            return Self {
                base_url,
                token,
                dev_mode: true,
                workspace_dir,
                ready: AtomicBool::new(true),
                managed: Mutex::new(None),
            };
        }

        let port = allocate_free_port().unwrap_or(18765);
        let token = generate_random_token();
        let base_url = format!("http://127.0.0.1:{port}");
        let workspace_dir = default_production_workspace_dir();
        let _ = std::fs::create_dir_all(&workspace_dir);

        let managed = match locate_bundled_engine(app) {
            Some(engine_exe) => match spawn_engine(&engine_exe, port, &token, &workspace_dir) {
                Ok(m) => Some(m),
                Err(err) => {
                    eprintln!("[NotebookAssistant] Failed to spawn bundled engine: {err}");
                    None
                }
            },
            None => {
                eprintln!("[NotebookAssistant] Bundled engine na-backend.exe not found");
                None
            }
        };

        Self {
            base_url,
            token,
            dev_mode: false,
            workspace_dir,
            ready: AtomicBool::new(false),
            managed: Mutex::new(managed),
        }
    }

    pub async fn wait_until_ready(&self, timeout: Duration) {
        if self.dev_mode || self.ready.load(Ordering::Acquire) {
            return;
        }
        let health_url = format!("{}/api/v1/health", self.base_url.trim_end_matches('/'));
        let client = reqwest::Client::builder()
            .timeout(Duration::from_millis(800))
            .build()
            .ok();
        let deadline = Instant::now() + timeout;

        while Instant::now() < deadline {
            // Stop waiting early if child process terminated unexpectedly
            if let Ok(mut guard) = self.managed.lock() {
                if let Some(m) = guard.as_mut() {
                    if let Ok(Some(_status)) = m.child.try_wait() {
                        break;
                    }
                } else {
                    break;
                }
            }

            if let Some(ref c) = client {
                if let Ok(resp) = c
                    .get(&health_url)
                    .header("Authorization", format!("Bearer {}", self.token))
                    .send()
                    .await
                {
                    if resp.status().is_success() {
                        self.ready.store(true, Ordering::Release);
                        return;
                    }
                }
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.managed.lock() {
            if let Some(mut managed) = guard.take() {
                managed.shutdown();
            }
        }
    }
}

fn allocate_free_port() -> Option<u16> {
    TcpListener::bind("127.0.0.1:0")
        .ok()
        .and_then(|listener| listener.local_addr().ok())
        .map(|addr| addr.port())
}

fn generate_random_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    let mut hex = String::with_capacity(64);
    for b in bytes {
        hex.push_str(&format!("{b:02x}"));
    }
    hex
}

fn is_dir_writable(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(format!(".write_probe_{}", std::process::id()));
    match File::create(&probe) {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn default_dev_workspace_dir() -> PathBuf {
    if let Ok(env_ws) = std::env::var("NOTEBOOK_WORKSPACE_ROOT") {
        let trimmed = env_ws.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        for ancestor in cwd.ancestors() {
            let candidate = ancestor.join("local_workspace");
            if candidate.is_dir() {
                return candidate;
            }
        }
    }
    PathBuf::from("./local_workspace")
}

/// Prefer `<install_dir>/data` so all notebooks, notes and indexes stay self-contained
/// inside the user-selected app folder; fall back to `%LOCALAPPDATA%\NotebookAssistant\data`
/// only when installed in a read-only location such as Program Files.
fn default_production_workspace_dir() -> PathBuf {
    if let Ok(env_ws) = std::env::var("NOTEBOOK_WORKSPACE_ROOT") {
        let trimmed = env_ws.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let preferred = exe_dir.join("data");
            if is_dir_writable(&preferred) {
                return preferred;
            }
        }
    }
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        if !local_app.trim().is_empty() {
            return PathBuf::from(local_app).join("NotebookAssistant").join("data");
        }
    }
    PathBuf::from("./local_workspace")
}

fn locate_bundled_engine(app: &AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            candidates.push(exe_dir.join("runtime").join("na-backend.exe"));
            candidates.push(exe_dir.join("resources").join("runtime").join("na-backend.exe"));
            candidates.push(exe_dir.join("engine").join("na-backend.exe"));
            candidates.push(exe_dir.join("resources").join("engine").join("na-backend.exe"));
        }
    }
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("runtime").join("na-backend.exe"));
        candidates.push(res_dir.join("resources").join("runtime").join("na-backend.exe"));
        candidates.push(res_dir.join("engine").join("na-backend.exe"));
        candidates.push(res_dir.join("resources").join("engine").join("na-backend.exe"));
        candidates.push(res_dir.join("na-backend.exe"));
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn spawn_engine(
    engine_exe: &PathBuf,
    port: u16,
    token: &str,
    workspace_dir: &PathBuf,
) -> Result<ManagedSidecar, String> {
    let mut cmd = Command::new(engine_exe);
    if let Some(parent) = engine_exe.parent() {
        cmd.current_dir(parent);
    }
    cmd.env("NOTEBOOK_DEV_MODE", "0")
        .env("NOTEBOOK_HOST", "127.0.0.1")
        .env("NOTEBOOK_PORT", port.to_string())
        .env("NOTEBOOK_API_TOKEN", token)
        .env("NOTEBOOK_WORKSPACE_ROOT", workspace_dir)
        .env("PYTHONUTF8", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn {}: {e}", engine_exe.display()))?;

    #[cfg(target_os = "windows")]
    let job_handle = attach_windows_kill_on_close_job(&child);

    Ok(ManagedSidecar {
        child,
        #[cfg(target_os = "windows")]
        job_handle,
    })
}

#[cfg(target_os = "windows")]
fn attach_windows_kill_on_close_job(child: &Child) -> isize {
    use std::mem::size_of;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return 0;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const _,
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        if ok == 0 {
            CloseHandle(job);
            return 0;
        }
        let assigned = AssignProcessToJobObject(job, child.as_raw_handle() as _);
        if assigned == 0 {
            CloseHandle(job);
            return 0;
        }
        job as isize
    }
}

#[cfg(test)]
mod tests {
    use super::{allocate_free_port, generate_random_token};

    #[test]
    fn allocates_port_and_64_hex_token() {
        let port = allocate_free_port().expect("ephemeral loopback port");
        assert!(port > 0);
        let token = generate_random_token();
        assert_eq!(token.len(), 64);
        assert!(token.chars().all(|c| c.is_ascii_hexdigit()));
    }
}
