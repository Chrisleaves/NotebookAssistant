import { create } from 'zustand';
import {
  applyUpdateAndRestart,
  checkLatestGitHubRelease,
  downloadReleaseInBackground,
  formatVersionTag,
  listCachedUpdates,
  MAX_CACHED_UPDATES,
  normalizeVersion,
  pruneCachedUpdateEntries,
  type CachedUpdateEntry,
  type ReleaseUpdateInfo,
  type UpdateDownloadProgress,
} from '@/api/endpoints/updater';
import { APP_DISPLAY_VERSION } from '@/lib/appVersion';
import { useAppStore } from '@/stores/useAppStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { translate } from '@/i18n';
import { pushToast } from '@/components/ui/toast';

export type UpdateLifecycleStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'applying'
  | 'error';

const MIRROR_STORAGE_KEY = 'na_update_mirror_prefix';

function loadStoredMirrorPrefix(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(MIRROR_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

interface UpdateState {
  currentVersion: string;
  status: UpdateLifecycleStatus;
  hasCheckedOnStartup: boolean;
  availableRelease: ReleaseUpdateInfo | null;
  downloadProgress: UpdateDownloadProgress | null;
  readyVersion: string | null;
  errorMessage: string | null;
  cachedUpdates: CachedUpdateEntry[];
  updateDirPath: string;
  maxCachedCount: number;
  rollbackModalOpen: boolean;
  pendingDirtyRestartVersion: string | null;
  mirrorPrefix: string;
  downloadAbortController: AbortController | null;

  runStartupCheckOnce: () => Promise<void>;
  checkManually: () => Promise<'available' | 'up-to-date' | 'error' | 'skipped'>;
  startBackgroundDownload: () => Promise<void>;
  cancelDownload: () => void;
  refreshCachedUpdates: () => Promise<void>;
  requestApplyVersion: (targetVersion: string, options?: { ignoreDirty?: boolean }) => Promise<void>;
  clearPendingDirtyRestart: () => void;
  setRollbackModalOpen: (open: boolean) => void;
  setMirrorPrefix: (prefix: string) => void;
  resetForTests: () => void;
}

export const useUpdateStore = create<UpdateState>((set, get) => ({
  currentVersion: APP_DISPLAY_VERSION,
  status: 'idle',
  hasCheckedOnStartup: false,
  availableRelease: null,
  downloadProgress: null,
  readyVersion: null,
  errorMessage: null,
  cachedUpdates: [],
  updateDirPath: 'update/',
  maxCachedCount: MAX_CACHED_UPDATES,
  rollbackModalOpen: false,
  pendingDirtyRestartVersion: null,
  mirrorPrefix: loadStoredMirrorPrefix(),
  downloadAbortController: null,

  runStartupCheckOnce: async () => {
    const state = get();
    if (state.hasCheckedOnStartup) return;
    set({ hasCheckedOnStartup: true });

    // Pre-populate cached update list silently in background
    void get().refreshCachedUpdates();

    try {
      const res = await checkLatestGitHubRelease({
        currentVersion: state.currentVersion,
        timeoutMs: 3000,
      });
      // Do not clobber if user already started manual check or download
      const latestState = get();
      if (
        latestState.status === 'downloading' ||
        latestState.status === 'ready' ||
        latestState.status === 'applying'
      ) {
        return;
      }
      if (res.hasUpdate && res.release) {
        const alreadyCached = latestState.cachedUpdates.some(
          (item) => normalizeVersion(item.version) === normalizeVersion(res.release!.version)
        );
        set({
          status: alreadyCached ? 'ready' : 'available',
          availableRelease: res.release,
          readyVersion: alreadyCached ? res.release.version : null,
          errorMessage: null,
        });
      }
    } catch {
      // Startup auto-check stays 100% silent on offline / timeout
    }
  },

  checkManually: async () => {
    const state = get();
    if (
      state.status === 'checking' ||
      state.status === 'downloading' ||
      state.status === 'applying'
    ) {
      return 'skipped';
    }
    const lang = useAppStore.getState().language;

    set({ status: 'checking', errorMessage: null, hasCheckedOnStartup: true });
    try {
      const [res] = await Promise.all([
        checkLatestGitHubRelease({
          currentVersion: state.currentVersion,
          timeoutMs: 8000,
        }),
        get().refreshCachedUpdates(),
      ]);

      if (res.hasUpdate && res.release) {
        const alreadyCached = get().cachedUpdates.some(
          (item) => normalizeVersion(item.version) === normalizeVersion(res.release!.version)
        );
        set({
          status: alreadyCached ? 'ready' : 'available',
          availableRelease: res.release,
          readyVersion: alreadyCached ? res.release.version : null,
          errorMessage: null,
        });
        return 'available';
      }

      set({
        status: 'up-to-date',
        availableRelease: null,
        readyVersion: null,
        errorMessage: null,
      });
      pushToast(
        translate(lang, 'update.upToDateToast'),
        'info',
        `${translate(lang, 'nav.currentVersion')} ${formatVersionTag(state.currentVersion)}`
      );
      return 'up-to-date';
    } catch (err) {
      const msg = (err as Error).message || translate(lang, 'update.checkFailedToast');
      set({ status: 'error', errorMessage: msg });
      pushToast(translate(lang, 'update.checkFailedToast'), 'warning', msg);
      return 'error';
    }
  },

  startBackgroundDownload: async () => {
    const state = get();
    const release = state.availableRelease;
    if (!release || state.status === 'downloading' || state.status === 'applying') return;

    const lang = useAppStore.getState().language;
    const controller = new AbortController();

    set({
      status: 'downloading',
      errorMessage: null,
      downloadAbortController: controller,
      downloadProgress: {
        version: release.version,
        downloadedBytes: 0,
        totalBytes: release.assetSizeBytes || 0,
        percent: 0,
        speedBytesPerSec: 0,
      },
    });

    try {
      const savedEntry = await downloadReleaseInBackground(release, {
        currentVersion: state.currentVersion,
        mirrorPrefix: state.mirrorPrefix,
        signal: controller.signal,
        onProgress: (progress) => {
          if (get().downloadAbortController !== controller) return;
          set({ downloadProgress: progress });
        },
      });

      if (get().downloadAbortController !== controller) return;

      const merged = pruneCachedUpdateEntries(
        [savedEntry, ...get().cachedUpdates],
        state.currentVersion,
        get().maxCachedCount
      );

      set({
        status: 'ready',
        readyVersion: savedEntry.version,
        downloadProgress: {
          version: savedEntry.version,
          downloadedBytes: savedEntry.size_bytes,
          totalBytes: savedEntry.size_bytes,
          percent: 100,
          speedBytesPerSec: 0,
        },
        downloadAbortController: null,
        cachedUpdates: merged,
        errorMessage: null,
      });

      pushToast(
        translate(lang, 'update.readyToastTitle', { version: formatVersionTag(savedEntry.version) }),
        'success',
        translate(lang, 'update.readyToastDesc')
      );
    } catch (err) {
      if (get().downloadAbortController !== controller) return;
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (isAbort) {
        set({
          status: 'available',
          downloadProgress: null,
          downloadAbortController: null,
        });
        pushToast(translate(lang, 'update.downloadCancelled'), 'info');
        return;
      }
      const msg = (err as Error).message || translate(lang, 'update.downloadFailedToast');
      set({
        status: 'available',
        downloadProgress: null,
        downloadAbortController: null,
        errorMessage: msg,
      });
      pushToast(translate(lang, 'update.downloadFailedToast'), 'error', msg);
    }
  },

  cancelDownload: () => {
    const ctrl = get().downloadAbortController;
    ctrl?.abort();
    set({
      status: get().availableRelease ? 'available' : 'idle',
      downloadProgress: null,
      downloadAbortController: null,
    });
  },

  refreshCachedUpdates: async () => {
    try {
      const res = await listCachedUpdates(get().currentVersion);
      set({
        cachedUpdates: res.items,
        updateDirPath: res.dirPath,
        maxCachedCount: res.maxCount,
      });
    } catch {
      // Non-fatal in browser/dev mode
    }
  },

  requestApplyVersion: async (targetVersion, options) => {
    const lang = useAppStore.getState().language;
    const hasDirtyTabs = useWorkbenchStore.getState().tabs.some((tab) => Boolean(tab.dirty));
    if (hasDirtyTabs && !options?.ignoreDirty) {
      set({
        pendingDirtyRestartVersion: normalizeVersion(targetVersion),
        rollbackModalOpen: true,
      });
      return;
    }

    set({ status: 'applying', pendingDirtyRestartVersion: null });
    try {
      const res = await applyUpdateAndRestart(targetVersion);
      if (res.applied) {
        pushToast(
          translate(lang, 'update.applyingToast', { version: formatVersionTag(targetVersion) }),
          'info',
          res.message
        );
        if (res.mode === 'simulated') {
          // Keep UI responsive in mock/preview mode after toast
          set({ status: 'ready', rollbackModalOpen: false });
        }
      } else {
        set({
          status: get().readyVersion ? 'ready' : 'idle',
        });
        pushToast(
          translate(lang, 'update.devApplyFallbackTitle'),
          'info',
          res.message
        );
      }
    } catch (err) {
      const msg = (err as Error).message || translate(lang, 'update.applyFailedToast');
      set({
        status: get().readyVersion ? 'ready' : 'idle',
        errorMessage: msg,
      });
      pushToast(translate(lang, 'update.applyFailedToast'), 'error', msg);
    }
  },

  clearPendingDirtyRestart: () => set({ pendingDirtyRestartVersion: null }),

  setRollbackModalOpen: (open) => {
    set({ rollbackModalOpen: open });
    if (open) {
      void get().refreshCachedUpdates();
    } else {
      set({ pendingDirtyRestartVersion: null });
    }
  },

  setMirrorPrefix: (prefix) => {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(MIRROR_STORAGE_KEY, prefix);
      } catch {
        // Ignore storage quota errors
      }
    }
    set({ mirrorPrefix: prefix });
  },

  resetForTests: () => {
    const ctrl = get().downloadAbortController;
    ctrl?.abort();
    set({
      currentVersion: APP_DISPLAY_VERSION,
      status: 'idle',
      hasCheckedOnStartup: false,
      availableRelease: null,
      downloadProgress: null,
      readyVersion: null,
      errorMessage: null,
      cachedUpdates: [],
      updateDirPath: 'update/',
      maxCachedCount: MAX_CACHED_UPDATES,
      rollbackModalOpen: false,
      pendingDirtyRestartVersion: null,
      mirrorPrefix: '',
      downloadAbortController: null,
    });
  },
}));
