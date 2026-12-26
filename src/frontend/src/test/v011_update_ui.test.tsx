import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  applyDownloadMirror,
  checkLatestGitHubRelease,
  compareSemver,
  pruneCachedUpdateEntries,
  setMockUpdateScenario,
  type CachedUpdateEntry,
  type ReleaseUpdateInfo,
} from '@/api/endpoints/updater';
import { useUpdateStore } from '@/stores/useUpdateStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useToastStore } from '@/components/ui/toast';
import { APP_DISPLAY_VERSION } from '@/lib/appVersion';
const APP_VERSION = APP_DISPLAY_VERSION.replace(/^v/i, '');
import { HomeHeader } from '@/views/HomeHub/HomeHeader';
import { WorkbenchTopBar } from '@/views/Workbench/WorkbenchTopBar';
import { UpdateRollbackModal } from '@/components/UpdateRollbackModal';
import { Toaster } from '@/components/ui/toast';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

const SAMPLE_RELEASE: ReleaseUpdateInfo = {
  version: '9.9.0',
  tagName: 'v9.9.0',
  name: 'NotebookAssistant v9.9.0',
  notes: '1. 独立安装包\n2. 支持 5 版本一键回退',
  publishedAt: '2026-12-25T08:00:00Z',
  htmlUrl: 'https://github.com/Chrisleaves/NotebookAssistant/releases/tag/v9.9.0',
  assetName: 'NotebookAssistant_9.9.0_x64-setup.exe',
  assetUrl:
    'https://github.com/Chrisleaves/NotebookAssistant/releases/download/v9.9.0/NotebookAssistant_9.9.0_x64-setup.exe',
  assetSizeBytes: 58 * 1024 * 1024,
  sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
};

const SAMPLE_CACHED: CachedUpdateEntry[] = [
  {
    version: APP_VERSION,
    filename: `NotebookAssistant_${APP_VERSION}_x64-setup.exe`,
    size_bytes: 54 * 1024 * 1024,
    downloaded_at: '2026-12-24T12:00:00Z',
    sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    notes: '当前版本',
  },
  {
    version: '0.1.0',
    filename: 'NotebookAssistant_0.1.0_x64-setup.exe',
    size_bytes: 52 * 1024 * 1024,
    downloaded_at: '2026-12-22T12:00:00Z',
    sha256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    notes: '历史基线版本',
  },
];

describe('v0.1.1 In-App Update UI, Solid BrandVersionMenu & 5-Version Rollback', () => {
  beforeEach(() => {
    setMockUpdateScenario(null);
    useUpdateStore.getState().resetForTests();
    useToastStore.getState().clearAll();
    useWorkbenchStore.getState().resetForNotebook();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    setMockUpdateScenario(null);
    useUpdateStore.getState().resetForTests();
    useToastStore.getState().clearAll();
    vi.restoreAllMocks();
  });

  it('compares SemVer tags accurately, applies mirror prefix, and prunes update/ cache to max 5 while protecting running version', () => {
    expect(compareSemver('v1.0.0', 'v0.1.1')).toBeGreaterThan(0);
    expect(compareSemver('0.1.1', 'v0.1.1')).toBe(0);
    expect(compareSemver('0.1.0', '0.1.1')).toBeLessThan(0);
    expect(compareSemver('1.0.0', '1.0.0-beta.1')).toBeGreaterThan(0);

    expect(
      applyDownloadMirror('https://github.com/a/b.exe', 'https://ghproxy.net')
    ).toBe('https://ghproxy.net/https://github.com/a/b.exe');
    expect(applyDownloadMirror('https://github.com/a/b.exe', '')).toBe(
      'https://github.com/a/b.exe'
    );

    const sevenItems: CachedUpdateEntry[] = Array.from({ length: 7 }, (_, i) => ({
      version: `0.1.${i}`,
      filename: `NA_0.1.${i}.exe`,
      size_bytes: 50_000_000,
      downloaded_at: `2026-12-0${i + 1}T00:00:00Z`,
      sha256: null,
    }));
    // Running version is the oldest (0.1.0) — must still be protected among the 5 kept!
    const pruned = pruneCachedUpdateEntries(sevenItems, 'v0.1.0', 5);
    expect(pruned).toHaveLength(5);
    expect(pruned.some((e) => e.version === '0.1.0')).toBe(true);
    expect(pruned.some((e) => e.version === '0.1.6')).toBe(true);
    expect(pruned.some((e) => e.version === '0.1.1')).toBe(false);
    expect(pruned.some((e) => e.version === '0.1.2')).toBe(false);
  });

  it('parses GitHub Releases API payload cleanly and treats HTTP 404 (no release yet) as up-to-date', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            tag_name: 'v1.0.0',
            name: 'Release v1.0.0',
            body: 'SHA256: 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
            published_at: '2026-12-26T00:00:00Z',
            html_url: 'https://github.com/Chrisleaves/NotebookAssistant/releases/tag/v1.0.0',
            assets: [
              {
                name: 'NotebookAssistant_1.0.0_x64-setup.exe',
                browser_download_url: 'https://example.com/setup.exe',
                size: 61_000_000,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const noRelease = await checkLatestGitHubRelease({ currentVersion: 'v0.1.1' });
    expect(noRelease.hasUpdate).toBe(false);

    const withRelease = await checkLatestGitHubRelease({ currentVersion: 'v0.1.1' });
    expect(withRelease.hasUpdate).toBe(true);
    expect(withRelease.release?.version).toBe('1.0.0');
    expect(withRelease.release?.assetName).toBe('NotebookAssistant_1.0.0_x64-setup.exe');
    expect(withRelease.release?.sha256).toBe(
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    );
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('runs startup check strictly once, stays silent when up-to-date, and lights up topbar capsule when update exists', async () => {
    setMockUpdateScenario({ availableRelease: null, cachedItems: SAMPLE_CACHED });

    await act(async () => {
      await useUpdateStore.getState().runStartupCheckOnce();
    });
    expect(useUpdateStore.getState().hasCheckedOnStartup).toBe(true);
    expect(useUpdateStore.getState().status).toBe('idle');
    // Completely silent on startup when no update
    expect(useToastStore.getState().items).toHaveLength(0);

    // Second automatic startup call MUST be a no-op even if a release later appears
    setMockUpdateScenario({ availableRelease: SAMPLE_RELEASE });
    await act(async () => {
      await useUpdateStore.getState().runStartupCheckOnce();
    });
    expect(useUpdateStore.getState().status).toBe('idle');

    // Fresh startup with an available release lights up the blue capsule silently (no toast)
    useUpdateStore.getState().resetForTests();
    await act(async () => {
      await useUpdateStore.getState().runStartupCheckOnce();
    });
    expect(useUpdateStore.getState().status).toBe('available');
    expect(useToastStore.getState().items).toHaveLength(0);
  });

  it('renders solid opaque BrandVersionMenu (no local service/Windows text) and shows top-right toast when manual check is up-to-date', async () => {
    setMockUpdateScenario({ availableRelease: null, cachedItems: SAMPLE_CACHED });
    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <HomeHeader />
        <Toaster />
      </QueryClientProvider>
    );

    // No capsule before any update is found
    expect(screen.queryByTestId('topbar-update-capsule')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('brand-version-trigger'));
    const card = screen.getByTestId('brand-version-card');
    expect(card.className).toContain('bg-elevated');
    expect(card.className).not.toContain('bg-elevated/98');
    expect(card.className).not.toContain('backdrop-blur');
    expect(card).not.toHaveTextContent('本地服务');
    expect(card).not.toHaveTextContent('Windows');
    expect(screen.getByTestId('app-version-badge')).toHaveTextContent(APP_DISPLAY_VERSION);

    // Manual check -> up-to-date -> pops top-right toast "当前已是最新版本"
    fireEvent.click(screen.getByTestId('manual-check-update-btn'));
    await waitFor(() => {
      expect(screen.getByText('当前已是最新版本')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('topbar-update-capsule')).not.toBeInTheDocument();

    // Now an update becomes available -> manual check lights up the blue top-bar capsule immediately left of AI设置
    setMockUpdateScenario({ availableRelease: SAMPLE_RELEASE, cachedItems: SAMPLE_CACHED });
    fireEvent.click(screen.getByTestId('manual-check-update-btn'));
    await waitFor(() => {
      const capsule = screen.getByTestId('topbar-update-capsule');
      expect(capsule).toBeInTheDocument();
      expect(capsule).toHaveAttribute('data-update-state', 'available');
      expect(capsule).toHaveTextContent('更新');
    });
    // Popover auto-closes so user clearly sees the top-bar blue capsule
    expect(screen.getByTestId('brand-version-popover')).toHaveAttribute('data-state', 'closed');
  });

  it('transitions topbar capsule smoothly: available -> silent downloading progress -> ready (更新并重启) across HomeHeader & WorkbenchTopBar', async () => {
    setMockUpdateScenario({
      availableRelease: SAMPLE_RELEASE,
      downloadSteps: 4,
      downloadDelayMs: 15,
      cachedItems: SAMPLE_CACHED,
    });

    await act(async () => {
      await useUpdateStore.getState().runStartupCheckOnce();
    });

    const qc = makeQueryClient();
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <HomeHeader />
        <Toaster />
      </QueryClientProvider>
    );

    const capsule = screen.getByTestId('topbar-update-capsule');
    expect(capsule).toHaveAttribute('data-update-state', 'available');

    // Click blue "更新" capsule -> silent in-place background download with progress bar
    fireEvent.click(capsule);

    await waitFor(() => {
      const downloadingEl = screen.getByTestId('topbar-update-capsule');
      expect(downloadingEl).toHaveAttribute('data-update-state', 'downloading');
      expect(screen.getByTestId('update-capsule-progress-bar')).toBeInTheDocument();
    });

    // Wait for silent download completion -> "更新并重启" + top-right completion toast
    await waitFor(() => {
      const readyEl = screen.getByTestId('topbar-update-capsule');
      expect(readyEl).toHaveAttribute('data-update-state', 'ready');
      expect(readyEl).toHaveTextContent('更新并重启');
    });
    expect(screen.getByText('v9.9.0 已下载完成')).toBeInTheDocument();

    // Verify WorkbenchTopBar also displays the exact synced "更新并重启" capsule
    unmount();
    render(
      <QueryClientProvider client={qc}>
        <WorkbenchTopBar notebook={undefined} allNotebooks={[]} />
      </QueryClientProvider>
    );
    const wbCapsule = screen.getByTestId('topbar-update-capsule');
    expect(wbCapsule).toHaveAttribute('data-update-state', 'ready');
    expect(wbCapsule).toHaveTextContent('更新并重启');
  });

  it('guards restart when a tab has unsaved edits, lists update/ history for rollback, and persists optional mirror prefix', async () => {
    setMockUpdateScenario({
      availableRelease: SAMPLE_RELEASE,
      downloadSteps: 2,
      downloadDelayMs: 5,
      cachedItems: SAMPLE_CACHED,
    });

    await act(async () => {
      await useUpdateStore.getState().runStartupCheckOnce();
      await useUpdateStore.getState().startBackgroundDownload();
    });

    // Mark an open Workbench tab dirty
    act(() => {
      useWorkbenchStore.setState({
        tabs: [
          {
            id: 'doc_n1',
            documentId: 'doc_n1',
            title: 'draft.md',
            zone: 'notes',
            fileExt: '.md',
            relPath: 'notes/draft.md',
            kind: 'document',
            dirty: true,
          },
        ],
      });
    });

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <HomeHeader />
        <UpdateRollbackModal />
        <Toaster />
      </QueryClientProvider>
    );

    // Clicking "更新并重启" while dirty should NOT exit immediately — opens modal with dirty warning banner
    fireEvent.click(screen.getByTestId('topbar-update-capsule'));
    const modal = await screen.findByTestId('update-rollback-modal');
    expect(within(modal).getByTestId('update-dirty-confirm-banner')).toBeInTheDocument();

    // Cached list shows downloaded v9.9.0 + current + older v0.1.0 (with 回退并重启 button)
    expect(within(modal).getByText('本地更新缓存')).toBeInTheDocument();
    expect(modal).not.toHaveTextContent('最多保留 5 个版本');
    expect(within(modal).getByTestId('cached-update-row-9.9.0')).toBeInTheDocument();
    expect(within(modal).getByTestId(`cached-update-row-${APP_VERSION}`)).toHaveTextContent('当前');
    expect(within(modal).getByTestId('rollback-apply-0.1.0')).toHaveTextContent('回退并重启');

    // Expand optional mirror prefix and verify persistence
    fireEvent.click(within(modal).getByTestId('update-mirror-toggle-btn'));
    const mirrorInput = within(modal).getByTestId('update-mirror-input');
    fireEvent.change(mirrorInput, { target: { value: 'https://mirror.example.com/' } });
    expect(window.localStorage.getItem('na_update_mirror_prefix')).toBe(
      'https://mirror.example.com/'
    );

    // Force restart through dirty banner triggers applying toast
    fireEvent.click(within(modal).getByTestId('update-dirty-force-restart-btn'));
    await waitFor(() => {
      expect(screen.getByText('正在退出并切换至 v9.9.0...')).toBeInTheDocument();
    });
  });
});
