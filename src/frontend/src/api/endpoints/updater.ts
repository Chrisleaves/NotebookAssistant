import { isTauriRuntime, openInExplorer } from '@/api/tauriBridge';

export const GITHUB_REPO_OWNER = 'Chrisleaves';
export const GITHUB_REPO_NAME = 'NotebookAssistant';
export const GITHUB_RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`;
export const GITHUB_RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`;
export const MAX_CACHED_UPDATES = 5;

export interface ReleaseUpdateInfo {
  version: string;
  tagName: string;
  name: string;
  notes: string;
  publishedAt: string;
  htmlUrl: string;
  assetName: string | null;
  assetUrl: string | null;
  assetSizeBytes: number;
  sha256: string | null;
}

export interface CachedUpdateEntry {
  version: string;
  filename: string;
  size_bytes: number;
  downloaded_at: string;
  sha256: string | null;
  notes?: string;
}

export interface UpdateDownloadProgress {
  version: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBytesPerSec: number;
}

export interface CheckUpdateResult {
  hasUpdate: boolean;
  release: ReleaseUpdateInfo | null;
}

export interface CachedUpdatesListResult {
  dirPath: string;
  items: CachedUpdateEntry[];
  maxCount: number;
}

export interface ApplyUpdateResult {
  applied: boolean;
  mode: 'native' | 'simulated' | 'browser-fallback';
  message?: string;
}

/**
 * Strip leading `v`/`V` and surrounding whitespace for clean SemVer comparison.
 */
export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^[vV]+/, '');
}

/**
 * Format version consistently with leading `v` (e.g. `v0.1.1`).
 */
export function formatVersionTag(raw: string): string {
  const norm = normalizeVersion(raw);
  return norm ? `v${norm}` : '';
}

/**
 * Standard SemVer comparison returning > 0 if `a > b`, < 0 if `a < b`, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => {
    const clean = normalizeVersion(v);
    const [core, pre = ''] = clean.split('-', 2);
    const parts = core.split('.').map((n) => {
      const parsed = Number.parseInt(n, 10);
      return Number.isFinite(parsed) ? parsed : 0;
    });
    while (parts.length < 3) parts.push(0);
    return { parts: parts.slice(0, 3), pre };
  };

  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa.parts[i] !== pb.parts[i]) {
      return pa.parts[i] > pb.parts[i] ? 1 : -1;
    }
  }
  // Release > prerelease (e.g. 1.0.0 > 1.0.0-beta.1)
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre !== pb.pre) return pa.pre > pb.pre ? 1 : -1;
  return 0;
}

export function applyDownloadMirror(rawUrl: string, mirrorPrefix?: string): string {
  const prefix = (mirrorPrefix || '').trim();
  if (!prefix) return rawUrl;
  const normalizedPrefix = prefix.endsWith('/') ? prefix : `${prefix}/`;
  return `${normalizedPrefix}${rawUrl}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ============================================================================
// Mock / Preview Scenario Controller (Active ONLY when VITE_USE_MOCK=1 or in tests)
// ============================================================================

export interface MockUpdateScenario {
  availableRelease: ReleaseUpdateInfo | null;
  checkError?: string | null;
  downloadDelayMs?: number;
  downloadSteps?: number;
  failDownload?: string | null;
  cachedItems?: CachedUpdateEntry[];
}

let mockScenario: MockUpdateScenario | null = null;
let mockCachedEntries: CachedUpdateEntry[] = [];

function isMockMode(): boolean {
  return import.meta.env.VITE_USE_MOCK === '1' || mockScenario !== null;
}

function getDefaultPreviewMockScenario(): MockUpdateScenario | null {
  if (!isMockMode() || typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  if (params.get('mockupdate') === '1') {
    return {
      availableRelease: {
        version: '1.0.0',
        tagName: 'v1.0.0',
        name: 'NotebookAssistant v1.0.0',
        notes: '1. 独立 Windows 安装包，免 Python/Rust 环境直接运行\n2. 新增应用内静默下载更新与 5 版本一键回退\n3. 全栈稳定性与内存治理优化',
        publishedAt: new Date().toISOString(),
        htmlUrl: `${GITHUB_RELEASES_PAGE_URL}/tag/v1.0.0`,
        assetName: 'NotebookAssistant_1.0.0_x64-setup.exe',
        assetUrl: `${GITHUB_RELEASES_PAGE_URL}/download/v1.0.0/NotebookAssistant_1.0.0_x64-setup.exe`,
        assetSizeBytes: 58 * 1024 * 1024,
        sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      },
      downloadDelayMs: 90,
      downloadSteps: 12,
      cachedItems: [
        {
          version: '0.1.1',
          filename: 'NotebookAssistant_0.1.1_x64-setup.exe',
          size_bytes: 54 * 1024 * 1024,
          downloaded_at: new Date(Date.now() - 86_400_000).toISOString(),
          sha256: 'a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0',
          notes: '当前运行版本基线包',
        },
        {
          version: '0.1.0',
          filename: 'NotebookAssistant_0.1.0_x64-setup.exe',
          size_bytes: 52 * 1024 * 1024,
          downloaded_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
          sha256: 'f0e1d2c3b4a5968778695a4b3c2d1e0f123456789abcdef0123456789abcdef0',
          notes: 'v0.1.0 全栈稳定性与内存治理',
        },
      ],
    };
  }
  return null;
}

export function setMockUpdateScenario(scenario: MockUpdateScenario | null): void {
  mockScenario = scenario;
  if (scenario?.cachedItems) {
    mockCachedEntries = [...scenario.cachedItems].slice(0, MAX_CACHED_UPDATES);
  } else if (scenario === null) {
    mockCachedEntries = [];
  }
}

export function pruneCachedUpdateEntries(
  entries: CachedUpdateEntry[],
  currentVersion: string,
  maxCount = MAX_CACHED_UPDATES
): CachedUpdateEntry[] {
  const normCurrent = normalizeVersion(currentVersion);
  // Deduplicate by normalized version, keeping newest timestamp
  const byVersion = new Map<string, CachedUpdateEntry>();
  for (const item of entries) {
    const key = normalizeVersion(item.version);
    const prev = byVersion.get(key);
    if (!prev || item.downloaded_at > prev.downloaded_at) {
      byVersion.set(key, item);
    }
  }
  const sorted = Array.from(byVersion.values()).sort((a, b) =>
    b.downloaded_at.localeCompare(a.downloaded_at)
  );
  if (sorted.length <= maxCount) return sorted;

  const kept: CachedUpdateEntry[] = [];
  // Always protect currently running version if present
  const currentEntry = sorted.find((e) => normalizeVersion(e.version) === normCurrent);
  if (currentEntry) kept.push(currentEntry);
  for (const item of sorted) {
    if (kept.length >= maxCount) break;
    if (!kept.includes(item)) kept.push(item);
  }
  return kept.sort((a, b) => b.downloaded_at.localeCompare(a.downloaded_at));
}

async function invokeTauriOptional<T>(
  command: string,
  args?: Record<string, unknown>
): Promise<{ supported: true; data: T } | { supported: false }> {
  if (!isTauriRuntime()) return { supported: false };
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const data = await invoke<T>(command, args);
    return { supported: true, data };
  } catch (err) {
    const msg = String((err as Error)?.message || err || '');
    if (/not found|unknown command|not registered/i.test(msg)) {
      return { supported: false };
    }
    throw err;
  }
}

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

interface GitHubReleasePayload {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

function parseSha256FromBody(body: string, assetName: string | null): string | null {
  if (!body) return null;
  if (assetName) {
    const escaped = assetName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matched = body.match(new RegExp(`([a-fA-F0-9]{64})\\s+\\*?${escaped}`));
    if (matched) return matched[1].toLowerCase();
  }
  const generic = body.match(/sha256[:：\s`]+([a-fA-F0-9]{64})/i);
  return generic ? generic[1].toLowerCase() : null;
}

export async function checkLatestGitHubRelease(options: {
  currentVersion: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<CheckUpdateResult> {
  const { currentVersion, timeoutMs = 4500, signal } = options;

  const activeMock = mockScenario ?? getDefaultPreviewMockScenario();
  if (isMockMode()) {
    if (activeMock?.checkError) {
      throw new Error(activeMock.checkError);
    }
    const rel = activeMock?.availableRelease ?? null;
    if (rel && compareSemver(rel.version, currentVersion) > 0) {
      return { hasUpdate: true, release: rel };
    }
    return { hasUpdate: false, release: null };
  }

  // Prefer native Rust updater check in desktop Tauri runtime:
  // uses ETag (304 = 0 API quota) and seamless rate-limit-free web redirect fallback on HTTP 403/429.
  if (isTauriRuntime()) {
    const nativeRes = await invokeTauriOptional<CheckUpdateResult>('check_latest_release', {
      current_version: currentVersion,
      timeout_ms: timeoutMs,
    });
    if (nativeRes.supported) {
      return nativeRes.data;
    }
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(GITHUB_RELEASES_API_URL, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
      signal: controller.signal,
    });

    // Repository has no published GitHub Release yet -> treat cleanly as up-to-date
    if (res.status === 404) {
      return { hasUpdate: false, release: null };
    }
    if (!res.ok) {
      throw new Error(`GitHub Release 检查失败 (HTTP ${res.status})`);
    }

    const data = (await res.json()) as GitHubReleasePayload;
    const rawTag = (data.tag_name || '').trim();
    if (!rawTag) {
      return { hasUpdate: false, release: null };
    }

    const latestVersion = normalizeVersion(rawTag);
    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const installerAsset =
      assets.find((a) => (a.name || '').toLowerCase().endsWith('-setup.exe')) ??
      assets.find((a) => (a.name || '').toLowerCase().endsWith('.exe')) ??
      null;

    const release: ReleaseUpdateInfo = {
      version: latestVersion,
      tagName: rawTag,
      name: (data.name || rawTag).trim(),
      notes: (data.body || '').trim(),
      publishedAt: data.published_at || new Date().toISOString(),
      htmlUrl: data.html_url || GITHUB_RELEASES_PAGE_URL,
      assetName: installerAsset?.name ?? null,
      assetUrl: installerAsset?.browser_download_url ?? null,
      assetSizeBytes: Number(installerAsset?.size || 0),
      sha256: parseSha256FromBody(data.body || '', installerAsset?.name ?? null),
    };

    return { hasUpdate, release: hasUpdate ? release : null };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('连接 GitHub 超时，请稍后重试');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

export async function downloadReleaseInBackground(
  release: ReleaseUpdateInfo,
  options: {
    currentVersion: string;
    mirrorPrefix?: string;
    signal?: AbortSignal;
    onProgress: (progress: UpdateDownloadProgress) => void;
  }
): Promise<CachedUpdateEntry> {
  const { currentVersion, mirrorPrefix, signal, onProgress } = options;

  const activeMock = mockScenario ?? getDefaultPreviewMockScenario();
  if (isMockMode()) {
    if (activeMock?.failDownload) {
      throw new Error(activeMock.failDownload);
    }
    const total = release.assetSizeBytes || 58 * 1024 * 1024;
    const steps = Math.max(2, activeMock?.downloadSteps ?? 10);
    const delayMs = activeMock?.downloadDelayMs ?? 60;

    for (let step = 1; step <= steps; step++) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(resolve, delayMs);
        const onAbort = () => {
          window.clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      });
      const pct = Math.min(100, Math.round((step / steps) * 100));
      onProgress({
        version: release.version,
        downloadedBytes: Math.round((total * pct) / 100),
        totalBytes: total,
        percent: pct,
        speedBytesPerSec: Math.round(total / Math.max(0.5, (steps * delayMs) / 1000)),
      });
    }

    const entry: CachedUpdateEntry = {
      version: release.version,
      filename: release.assetName || `NotebookAssistant_${release.version}_x64-setup.exe`,
      size_bytes: total,
      downloaded_at: new Date().toISOString(),
      sha256: release.sha256,
      notes: release.notes,
    };
    const baseItems =
      mockCachedEntries.length > 0 ? mockCachedEntries : activeMock?.cachedItems ?? [];
    mockCachedEntries = pruneCachedUpdateEntries([entry, ...baseItems], currentVersion);
    return entry;
  }

  const downloadUrl = release.assetUrl
    ? applyDownloadMirror(release.assetUrl, mirrorPrefix)
    : null;

  // Prefer native Rust updater command when packaged in v1.0.0 desktop shell
  if (isTauriRuntime() && downloadUrl) {
    let unlisten: (() => void) | undefined;
    try {
      const { listen } = await import('@tauri-apps/api/event');
      unlisten = await listen<UpdateDownloadProgress>('update-download-progress', (evt) => {
        if (evt.payload.version === release.version) {
          onProgress(evt.payload);
        }
      });
      const nativeRes = await invokeTauriOptional<CachedUpdateEntry>('download_update_installer', {
        version: release.version,
        url: downloadUrl,
        filename: release.assetName || `NotebookAssistant_${release.version}_x64-setup.exe`,
        expected_sha256: release.sha256,
        notes: release.notes,
      });
      if (nativeRes.supported) {
        return nativeRes.data;
      }
    } finally {
      unlisten?.();
    }
  }

  // Dev / pre-packaging fallback: open release page or stream metadata cleanly
  if (!downloadUrl) {
    throw new Error('当前 GitHub Release 尚未包含 Windows .exe 安装包');
  }
  throw new Error('桌面安装包静默下载引擎将在 v1.0.0 打包阶段接入，可前往 GitHub Release 手动下载');
}

export async function listCachedUpdates(currentVersion: string): Promise<CachedUpdatesListResult> {
  const activeMock = mockScenario ?? getDefaultPreviewMockScenario();
  if (isMockMode()) {
    const items =
      mockCachedEntries.length > 0
        ? mockCachedEntries
        : activeMock?.cachedItems
          ? [...activeMock.cachedItems]
          : [];
    return {
      dirPath: 'NotebookAssistant/update',
      items: pruneCachedUpdateEntries(items, currentVersion),
      maxCount: MAX_CACHED_UPDATES,
    };
  }

  const nativeRes = await invokeTauriOptional<CachedUpdatesListResult>('list_cached_updates');
  if (nativeRes.supported) {
    return nativeRes.data;
  }

  return {
    dirPath: 'update/',
    items: [],
    maxCount: MAX_CACHED_UPDATES,
  };
}

export async function applyUpdateAndRestart(version: string): Promise<ApplyUpdateResult> {
  if (isMockMode()) {
    return {
      applied: true,
      mode: 'simulated',
      message: `正在退出应用并安装 v${normalizeVersion(version)}...`,
    };
  }

  const nativeRes = await invokeTauriOptional<void>('apply_update_and_restart', {
    version: normalizeVersion(version),
  });
  if (nativeRes.supported) {
    return { applied: true, mode: 'native' };
  }

  return {
    applied: false,
    mode: 'browser-fallback',
    message: '当前为源码开发运行模式，静默替换与重启将在 v1.0.0 独立安装包中自动执行',
  };
}

export async function openUpdateCacheDir(dirPath: string): Promise<boolean> {
  const nativeRes = await invokeTauriOptional<void>('open_update_dir');
  if (nativeRes.supported) return true;
  if (dirPath) {
    return openInExplorer(dirPath).catch(() => false);
  }
  return false;
}
