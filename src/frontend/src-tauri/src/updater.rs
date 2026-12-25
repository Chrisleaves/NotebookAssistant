//! Native In-App Update Checker (with rate-limit-free fallback), Downloader,
//! SHA-256 Verifier, 5-Version Cache & NSIS Silent Restart.
//!
//! Commands exposed to frontend (`src/api/endpoints/updater.ts`):
//! - `check_latest_release`
//! - `download_update_installer`
//! - `list_cached_updates`
//! - `apply_update_and_restart`
//! - `open_update_dir`

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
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
const GITHUB_REPO_OWNER: &str = "Chrisleaves";
const GITHUB_REPO_NAME: &str = "NotebookAssistant";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseUpdateInfo {
    pub version: String,
    pub tag_name: String,
    pub name: String,
    pub notes: String,
    pub published_at: String,
    pub html_url: String,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size_bytes: u64,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckUpdateResult {
    pub has_update: bool,
    pub release: Option<ReleaseUpdateInfo>,
}

#[derive(Default)]
struct ReleaseApiCache {
    etag: Option<String>,
    release: Option<ReleaseUpdateInfo>,
}

static RELEASE_API_CACHE: OnceLock<Mutex<ReleaseApiCache>> = OnceLock::new();

#[derive(Debug, Deserialize)]
struct GitHubApiAsset {
    name: Option<String>,
    browser_download_url: Option<String>,
    size: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct GitHubApiRelease {
    tag_name: Option<String>,
    name: Option<String>,
    body: Option<String>,
    published_at: Option<String>,
    html_url: Option<String>,
    assets: Option<Vec<GitHubApiAsset>>,
}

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

fn compare_semver(a: &str, b: &str) -> std::cmp::Ordering {
    fn parse(v: &str) -> ([u64; 3], String) {
        let clean = normalize_version(v);
        let mut split = clean.splitn(2, '-');
        let core = split.next().unwrap_or("");
        let pre = split.next().unwrap_or("").to_string();
        let mut parts = [0u64; 3];
        for (idx, seg) in core.split('.').take(3).enumerate() {
            parts[idx] = seg.parse::<u64>().unwrap_or(0);
        }
        (parts, pre)
    }

    let (pa, pre_a) = parse(a);
    let (pb, pre_b) = parse(b);
    for i in 0..3 {
        if pa[i] != pb[i] {
            return pa[i].cmp(&pb[i]);
        }
    }
    match (pre_a.is_empty(), pre_b.is_empty()) {
        (true, false) => std::cmp::Ordering::Greater,
        (false, true) => std::cmp::Ordering::Less,
        _ => pre_a.cmp(&pre_b),
    }
}

fn extract_tag_from_release_url(url: &str) -> Option<String> {
    let marker = "/releases/tag/";
    let idx = url.find(marker)?;
    let rest = &url[idx + marker.len()..];
    let tag = rest
        .split(['?', '#', '/'])
        .next()
        .unwrap_or("")
        .trim();
    if tag.is_empty() {
        None
    } else {
        Some(tag.to_string())
    }
}

fn parse_sha256_from_text(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let lower = text.to_ascii_lowercase();
    let mut search_from = 0usize;
    while let Some(rel) = lower[search_from..].find("sha256") {
        let start = search_from + rel + 6;
        let window_end = (start + 96).min(bytes.len());
        let window = &text[start..window_end];
        let mut run = String::new();
        for ch in window.chars() {
            if ch.is_ascii_hexdigit() {
                run.push(ch.to_ascii_lowercase());
                if run.len() == 64 {
                    return Some(run);
                }
            } else {
                run.clear();
            }
        }
        search_from = start;
    }
    None
}

fn build_release_result(
    release: ReleaseUpdateInfo,
    current_version: &str,
) -> CheckUpdateResult {
    let has_update =
        compare_semver(&release.version, current_version) == std::cmp::Ordering::Greater;
    CheckUpdateResult {
        has_update,
        release: if has_update { Some(release) } else { None },
    }
}

/// Rate-limit-free fallback: inspect GitHub web redirect `/releases/latest` -> `/releases/tag/vX.Y.Z`.
async fn check_release_via_web_redirect(
    timeout: Duration,
    current_version: &str,
) -> Result<CheckUpdateResult, String> {
    let user_agent = format!("NotebookAssistant/{}", env!("CARGO_PKG_VERSION"));
    let latest_web_url = format!(
        "https://github.com/{GITHUB_REPO_OWNER}/{GITHUB_REPO_NAME}/releases/latest"
    );

    let no_redirect_client = reqwest::Client::builder()
        .user_agent(&user_agent)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(timeout)
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))?;

    let resp = no_redirect_client
        .get(&latest_web_url)
        .header("Accept", "text/html,application/xhtml+xml")
        .send()
        .await
        .map_err(|e| format!("连接 GitHub 失败: {e}"))?;

    let status = resp.status().as_u16();
    if status == 404 {
        return Ok(CheckUpdateResult {
            has_update: false,
            release: None,
        });
    }

    let tag_name = if (300..400).contains(&status) {
        let loc = resp
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        match extract_tag_from_release_url(loc) {
            Some(tag) => tag,
            None => {
                // Redirected to /releases (no release published yet)
                return Ok(CheckUpdateResult {
                    has_update: false,
                    release: None,
                });
            }
        }
    } else if status == 200 {
        let final_url = resp.url().as_str().to_string();
        match extract_tag_from_release_url(&final_url) {
            Some(tag) => tag,
            None => {
                return Ok(CheckUpdateResult {
                    has_update: false,
                    release: None,
                });
            }
        }
    } else {
        return Err(format!("GitHub Release 检查失败 (HTTP {status})"));
    };

    let latest_version = normalize_version(&tag_name);
    if compare_semver(&latest_version, current_version) != std::cmp::Ordering::Greater {
        return Ok(CheckUpdateResult {
            has_update: false,
            release: None,
        });
    }

    let html_url = format!(
        "https://github.com/{GITHUB_REPO_OWNER}/{GITHUB_REPO_NAME}/releases/tag/{tag_name}"
    );
    let asset_name = format!("NotebookAssistant_{latest_version}_x64-setup.exe");
    let asset_url = format!(
        "https://github.com/{GITHUB_REPO_OWNER}/{GITHUB_REPO_NAME}/releases/download/{tag_name}/{asset_name}"
    );

    // Best-effort fetch of release page HTML to extract SHA-256 checksum if listed
    let mut sha256: Option<String> = None;
    if let Ok(follow_client) = reqwest::Client::builder()
        .user_agent(&user_agent)
        .timeout(Duration::from_secs(4))
        .build()
    {
        if let Ok(page_resp) = follow_client.get(&html_url).send().await {
            if page_resp.status().is_success() {
                if let Ok(html) = page_resp.text().await {
                    sha256 = parse_sha256_from_text(&html);
                }
            }
        }
    }

    let release = ReleaseUpdateInfo {
        version: latest_version,
        tag_name: tag_name.clone(),
        name: format!("NotebookAssistant {tag_name}"),
        notes: String::new(),
        published_at: Utc::now().to_rfc3339(),
        html_url,
        asset_name: Some(asset_name),
        asset_url: Some(asset_url),
        asset_size_bytes: 0,
        sha256,
    };

    Ok(build_release_result(release, current_version))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn check_latest_release(
    current_version: String,
    timeout_ms: Option<u64>,
) -> Result<CheckUpdateResult, String> {
    let timeout = Duration::from_millis(timeout_ms.unwrap_or(6000).clamp(1500, 15000));
    let api_url = format!(
        "https://api.github.com/repos/{GITHUB_REPO_OWNER}/{GITHUB_REPO_NAME}/releases/latest"
    );
    let user_agent = format!("NotebookAssistant/{}", env!("CARGO_PKG_VERSION"));

    let cached_etag = RELEASE_API_CACHE
        .get_or_init(|| Mutex::new(ReleaseApiCache::default()))
        .lock()
        .ok()
        .and_then(|c| c.etag.clone());

    let client = reqwest::Client::builder()
        .user_agent(&user_agent)
        .timeout(timeout)
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))?;

    let mut req = client
        .get(&api_url)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(ref etag) = cached_etag {
        req = req.header("If-None-Match", etag);
    }

    match req.send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            if status == 304 {
                if let Some(cached_rel) = RELEASE_API_CACHE
                    .get_or_init(|| Mutex::new(ReleaseApiCache::default()))
                    .lock()
                    .ok()
                    .and_then(|c| c.release.clone())
                {
                    return Ok(build_release_result(cached_rel, &current_version));
                }
            }
            if status == 404 {
                return Ok(CheckUpdateResult {
                    has_update: false,
                    release: None,
                });
            }
            if status == 200 {
                let next_etag = resp
                    .headers()
                    .get(reqwest::header::ETAG)
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.to_string());
                let body_text = resp
                    .text()
                    .await
                    .map_err(|e| format!("读取 GitHub Release 响应失败: {e}"))?;
                let payload: GitHubApiRelease = serde_json::from_str(&body_text)
                    .map_err(|e| format!("解析 GitHub Release 数据失败: {e}"))?;

                let raw_tag = payload.tag_name.unwrap_or_default().trim().to_string();
                if raw_tag.is_empty() {
                    return Ok(CheckUpdateResult {
                        has_update: false,
                        release: None,
                    });
                }

                let assets = payload.assets.unwrap_or_default();
                let installer_asset = assets
                    .iter()
                    .find(|a| {
                        a.name
                            .as_deref()
                            .unwrap_or("")
                            .to_ascii_lowercase()
                            .ends_with("-setup.exe")
                    })
                    .or_else(|| {
                        assets.iter().find(|a| {
                            a.name
                                .as_deref()
                                .unwrap_or("")
                                .to_ascii_lowercase()
                                .ends_with(".exe")
                        })
                    });

                let notes = payload.body.unwrap_or_default().trim().to_string();
                let release = ReleaseUpdateInfo {
                    version: normalize_version(&raw_tag),
                    tag_name: raw_tag.clone(),
                    name: payload
                        .name
                        .unwrap_or_else(|| raw_tag.clone())
                        .trim()
                        .to_string(),
                    sha256: parse_sha256_from_text(&notes),
                    notes,
                    published_at: payload
                        .published_at
                        .unwrap_or_else(|| Utc::now().to_rfc3339()),
                    html_url: payload.html_url.unwrap_or_else(|| {
                        format!(
                            "https://github.com/{GITHUB_REPO_OWNER}/{GITHUB_REPO_NAME}/releases"
                        )
                    }),
                    asset_name: installer_asset.and_then(|a| a.name.clone()),
                    asset_url: installer_asset.and_then(|a| a.browser_download_url.clone()),
                    asset_size_bytes: installer_asset.and_then(|a| a.size).unwrap_or(0),
                };

                if let Ok(mut guard) = RELEASE_API_CACHE
                    .get_or_init(|| Mutex::new(ReleaseApiCache::default()))
                    .lock()
                {
                    guard.etag = next_etag;
                    guard.release = Some(release.clone());
                }

                return Ok(build_release_result(release, &current_version));
            }

            // Rate-limited (403 / 429) or transient API error -> seamlessly use web redirect channel
            if status == 403 || status == 429 || status >= 500 {
                return check_release_via_web_redirect(timeout, &current_version).await;
            }
            Err(format!("GitHub Release 检查失败 (HTTP {status})"))
        }
        Err(_) => {
            // Network/API hiccup -> also attempt web redirect before reporting timeout
            check_release_via_web_redirect(timeout, &current_version).await
        }
    }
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
    use super::{
        compare_semver, extract_tag_from_release_url, parse_sha256_from_text, prune_entries,
        sanitize_installer_filename, CachedUpdateEntry,
    };
    use std::cmp::Ordering;

    #[test]
    fn compares_semver_and_parses_redirect_tag_and_sha256() {
        assert_eq!(compare_semver("v1.0.1", "1.0.0"), Ordering::Greater);
        assert_eq!(compare_semver("1.0.0", "v1.0.0"), Ordering::Equal);
        assert_eq!(compare_semver("1.0.0", "1.0.0-beta.1"), Ordering::Greater);
        assert_eq!(compare_semver("0.9.9", "1.0.0"), Ordering::Less);

        assert_eq!(
            extract_tag_from_release_url(
                "https://github.com/Chrisleaves/NotebookAssistant/releases/tag/v1.0.1"
            ),
            Some("v1.0.1".to_string())
        );
        assert_eq!(
            extract_tag_from_release_url(
                "https://github.com/Chrisleaves/NotebookAssistant/releases"
            ),
            None
        );

        let sha = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
        assert_eq!(
            parse_sha256_from_text(&format!("`SHA256: {sha}`")),
            Some(sha.to_string())
        );
    }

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
