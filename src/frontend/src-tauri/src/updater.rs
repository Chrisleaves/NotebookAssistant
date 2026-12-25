//! Native In-App Update Downloader, SHA-256 Verifier, 5-Version Cache & NSIS Silent Restart.
//!
//! Commands exposed to frontend (`src/api/endpoints/updater.ts`):
//! - `download_update_installer`
//! - `list_cached_updates`
//! - `apply_update_and_restart`
//! - `open_update_dir`

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use chrono::Utc;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, State};

use crate::sidecar::SidecarState;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub const MAX_CACHED_UPDATES: usize = 5;
const MANIFEST_FILENAME: &str = "manifest.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedUpdateEntry {
    pub version: String,
    pub filename: String,
    pub size_bytes: u64,
    pub downloaded_at: String,
    pub sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadProgress {
    pub version: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub speed_bytes_per_sec: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedUpdatesListResult {
    pub dir_path: String,
    pub items: Vec<CachedUpdateEntry>,
    pub max_count: usize,
}

fn normalize_version(raw: &str) -> String {
    raw.trim().trim_start_matches(['v', 'V']).to_string()
}

fn sanitize_installer_filename(raw: &str, version: &str) -> String {
    let base = Path::new(raw)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .trim();
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.to_lowercase().ends_with(".exe") && cleaned.len() > 4 {
        cleaned
    } else {
        format!("NotebookAssistant_{}_x64-setup.exe", normalize_version(version))
    }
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

/// Prefer `<install_dir>/update`, automatically falling back to
/// `%LOCALAPPDATA%\NotebookAssistant\update` when installed under read-only Program Files.
pub fn resolve_update_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(install_dir) = exe.parent() {
            let preferred = install_dir.join("update");
            if is_dir_writable(&preferred) {
                return preferred;
            }
        }
    }
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        if !local_app.trim().is_empty() {
            let fallback = PathBuf::from(local_app)
                .join("NotebookAssistant")
                .join("update");
            let _ = fs::create_dir_all(&fallback);
            return fallback;
        }
    }
    let cwd_fallback = PathBuf::from("update");
    let _ = fs::create_dir_all(&cwd_fallback);
    cwd_fallback
}

fn load_manifest(update_dir: &Path) -> Vec<CachedUpdateEntry> {
    let manifest_path = update_dir.join(MANIFEST_FILENAME);
    let Ok(raw) = fs::read_to_string(&manifest_path) else {
        return Vec::new();
    };
    let parsed: Vec<CachedUpdateEntry> = serde_json::from_str(&raw).unwrap_or_default();
    parsed
        .into_iter()
        .filter(|e| update_dir.join(&e.filename).is_file())
        .collect()
}

fn save_manifest(update_dir: &Path, items: &[CachedUpdateEntry]) -> Result<(), String> {
    let manifest_path = update_dir.join(MANIFEST_FILENAME);
    let tmp_path = update_dir.join(format!("{MANIFEST_FILENAME}.tmp"));
    let json = serde_json::to_string_pretty(items)
        .map_err(|e| format!("序列化更新清单失败: {e}"))?;
    fs::write(&tmp_path, json).map_err(|e| format!("写入更新清单失败: {e}"))?;
    fs::rename(&tmp_path, &manifest_path).map_err(|e| format!("保存更新清单失败: {e}"))?;
    Ok(())
}

/// Retain at most `max_count` cached packages while protecting the currently running version.
fn prune_entries(
    entries: Vec<CachedUpdateEntry>,
    running_version: &str,
    max_count: usize,
) -> (Vec<CachedUpdateEntry>, Vec<CachedUpdateEntry>) {
    let running_norm = normalize_version(running_version);
    let mut deduped: Vec<CachedUpdateEntry> = Vec::new();
    for item in entries {
        let norm = normalize_version(&item.version);
        if !deduped.iter().any(|e| normalize_version(&e.version) == norm) {
            deduped.push(item);
        }
    }
    deduped.sort_by(|a, b| b.downloaded_at.cmp(&a.downloaded_at));

    if deduped.len() <= max_count {
        return (deduped, Vec::new());
    }

    let mut kept: Vec<CachedUpdateEntry> = deduped.iter().take(max_count).cloned().collect();
    let mut removed: Vec<CachedUpdateEntry> = deduped.iter().skip(max_count).cloned().collect();

    if let Some(pos) = removed
        .iter()
        .position(|e| normalize_version(&e.version) == running_norm)
    {
        let protected = removed.remove(pos);
        if let Some(evicted) = kept.pop() {
            removed.push(evicted);
        }
        kept.push(protected);
    }
    (kept, removed)
}

fn compute_file_sha256(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("读取安装包失败: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf).map_err(|e| format!("校验安装包失败: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn download_update_installer(
    app: AppHandle,
    version: String,
    url: String,
    filename: String,
    expected_sha256: Option<String>,
    notes: Option<String>,
) -> Result<CachedUpdateEntry, String> {
    let trimmed_url = url.trim();
    if !(trimmed_url.starts_with("https://") || trimmed_url.starts_with("http://")) {
        return Err("无效的更新下载地址".to_string());
    }

    let norm_ver = normalize_version(&version);
    let safe_filename = sanitize_installer_filename(&filename, &norm_ver);
    let update_dir = resolve_update_dir();
    let final_path = update_dir.join(&safe_filename);
    let part_path = update_dir.join(format!("{safe_filename}.part"));

    let client = reqwest::Client::builder()
        .user_agent(format!("NotebookAssistant/{}", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("初始化下载客户端失败: {e}"))?;

    let resp = client
        .get(trimmed_url)
        .send()
        .await
        .map_err(|e| format!("下载更新失败: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("下载更新失败 (HTTP {})", resp.status().as_u16()));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut out = File::create(&part_path).map_err(|e| format!("创建临时下载文件失败: {e}"))?;
    let mut hasher = Sha256::new();
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let started_at = Instant::now();
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                let _ = fs::remove_file(&part_path);
                return Err(format!("下载流中断: {e}"));
            }
        };
        if let Err(e) = out.write_all(&chunk) {
            let _ = fs::remove_file(&part_path);
            return Err(format!("写入更新安装包失败: {e}"));
        }
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(120) {
            last_emit = Instant::now();
            let elapsed = started_at.elapsed().as_secs_f64().max(0.1);
            let speed = (downloaded as f64 / elapsed) as u64;
            let percent = if total_bytes > 0 {
                ((downloaded.saturating_mul(100)) / total_bytes).min(99) as u8
            } else {
                50
            };
            let _ = app.emit(
                "update-download-progress",
                UpdateDownloadProgress {
                    version: norm_ver.clone(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent,
                    speed_bytes_per_sec: speed,
                },
            );
        }
    }

    let _ = out.flush();
    drop(out);

    let actual_sha: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if let Some(ref expected) = expected_sha256 {
        let clean_exp = expected.trim().to_lowercase();
        if !clean_exp.is_empty() && clean_exp != actual_sha {
            let _ = fs::remove_file(&part_path);
            return Err("安装包 SHA-256 校验未通过，已自动丢弃损坏文件".to_string());
        }
    }

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&part_path, &final_path).map_err(|e| format!("保存更新安装包失败: {e}"))?;

    let _ = app.emit(
        "update-download-progress",
        UpdateDownloadProgress {
            version: norm_ver.clone(),
            downloaded_bytes: downloaded,
            total_bytes: total_bytes.max(downloaded),
            percent: 100,
            speed_bytes_per_sec: (downloaded as f64 / started_at.elapsed().as_secs_f64().max(0.1))
                as u64,
        },
    );

    let entry = CachedUpdateEntry {
        version: norm_ver,
        filename: safe_filename,
        size_bytes: downloaded,
        downloaded_at: Utc::now().to_rfc3339(),
        sha256: Some(actual_sha),
        notes,
    };

    let mut current = load_manifest(&update_dir);
    current.insert(0, entry.clone());
    let (kept, removed) = prune_entries(current, env!("CARGO_PKG_VERSION"), MAX_CACHED_UPDATES);
    for old in removed {
        let old_file = update_dir.join(&old.filename);
        if old_file != final_path {
            let _ = fs::remove_file(old_file);
        }
    }
    save_manifest(&update_dir, &kept)?;

    Ok(entry)
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_cached_updates() -> Result<CachedUpdatesListResult, String> {
    let update_dir = resolve_update_dir();
    let entries = load_manifest(&update_dir);
    let (kept, _) = prune_entries(entries, env!("CARGO_PKG_VERSION"), MAX_CACHED_UPDATES);
    Ok(CachedUpdatesListResult {
        dir_path: update_dir.to_string_lossy().to_string(),
        items: kept,
        max_count: MAX_CACHED_UPDATES,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn apply_update_and_restart(
    app: AppHandle,
    sidecar: State<'_, SidecarState>,
    version: String,
) -> Result<(), String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, sidecar, version);
        return Err("静默覆盖安装仅支持 Windows 桌面端".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        let norm_ver = normalize_version(&version);
        let update_dir = resolve_update_dir();
        let entries = load_manifest(&update_dir);
        let target = entries
            .into_iter()
            .find(|e| normalize_version(&e.version) == norm_ver)
            .ok_or_else(|| format!("未找到 v{norm_ver} 的本地更新安装包"))?;

        let installer_path = update_dir.join(&target.filename);
        if !installer_path.is_file() {
            return Err(format!("本地安装包文件不存在: {}", target.filename));
        }

        if let Some(ref recorded_sha) = target.sha256 {
            let clean_recorded = recorded_sha.trim().to_lowercase();
            if !clean_recorded.is_empty() {
                let actual = compute_file_sha256(&installer_path)?;
                if actual != clean_recorded {
                    return Err("本地缓存安装包校验失败，请重新下载".to_string());
                }
            }
        }

        let current_exe = std::env::current_exe()
            .map_err(|e| format!("无法获取当前程序路径: {e}"))?;
        let install_dir = current_exe
            .parent()
            .ok_or_else(|| "无法确定当前安装目录".to_string())?;
        let current_pid = std::process::id();

        let helper_script = std::env::temp_dir().join(format!("na_apply_update_{current_pid}.cmd"));
        let script_body = format!(
            "@echo off\r\n\
            chcp 65001 >nul\r\n\
            set \"PID={pid}\"\r\n\
            set \"INSTALLER={installer}\"\r\n\
            set \"TARGET_DIR={target_dir}\"\r\n\
            set \"APP_EXE={app_exe}\"\r\n\
            for /L %%I in (1,1,30) do (\r\n\
              tasklist /FI \"PID eq %PID%\" 2>NUL | find /I \"%PID%\" >NUL\r\n\
              if errorlevel 1 goto :run_install\r\n\
              timeout /T 1 /NOBREAK >NUL\r\n\
            )\r\n\
            :run_install\r\n\
            \"%INSTALLER%\" /S /UPDATE /D=%TARGET_DIR%\r\n\
            if exist \"%APP_EXE%\" (\r\n\
              start \"\" \"%APP_EXE%\"\r\n\
            )\r\n\
            del /F /Q \"%~f0\" >NUL 2>&1\r\n",
            pid = current_pid,
            installer = installer_path.display(),
            target_dir = install_dir.display(),
            app_exe = current_exe.display(),
        );
        fs::write(&helper_script, script_body)
            .map_err(|e| format!("生成静默更新脚本失败: {e}"))?;

        Command::new("cmd")
            .args(["/C", &helper_script.to_string_lossy()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("启动静默更新程序失败: {e}"))?;

        // Release backend engine locks before exiting so NSIS can overwrite cleanly
        sidecar.shutdown();
        app.exit(0);
        Ok(())
    }
}

#[tauri::command(rename_all = "snake_case")]
pub fn open_update_dir() -> Result<(), String> {
    let update_dir = resolve_update_dir();
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&update_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("打开更新目录失败: {e}"))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = update_dir;
        Err("open_update_dir is implemented for Windows targets".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::{prune_entries, sanitize_installer_filename, CachedUpdateEntry};

    #[test]
    fn sanitizes_installer_filename_and_prunes_to_five_protecting_running_version() {
        assert_eq!(
            sanitize_installer_filename("../../evil/NA_1.0.0_x64-setup.exe", "1.0.0"),
            "NA_1.0.0_x64-setup.exe"
        );
        assert_eq!(
            sanitize_installer_filename("not_an_exe.txt", "1.0.0"),
            "NotebookAssistant_1.0.0_x64-setup.exe"
        );

        let seven: Vec<CachedUpdateEntry> = (0..7)
            .map(|i| CachedUpdateEntry {
                version: format!("1.0.{i}"),
                filename: format!("NA_1.0.{i}.exe"),
                size_bytes: 50_000_000,
                downloaded_at: format!("2026-12-0{}T00:00:00Z", i + 1),
                sha256: None,
                notes: None,
            })
            .collect();

        let (kept, removed) = prune_entries(seven, "v1.0.0", 5);
        assert_eq!(kept.len(), 5);
        assert_eq!(removed.len(), 2);
        assert!(kept.iter().any(|e| e.version == "1.0.0"));
        assert!(kept.iter().any(|e| e.version == "1.0.6"));
    }
}
