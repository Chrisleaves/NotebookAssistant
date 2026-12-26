import { create } from 'zustand';
import type { FontFamilyId, FontScaleMode, LanguageCode, ThemeMode, TreeZone } from '@/api/types';
import { exitApp, hideToTray } from '@/api/tauriBridge';
import { applyFontFamilyToDom, DEFAULT_FONT_FAMILY, isValidFontFamily } from '@/lib/fonts';

export type CloseBehavior = 'ask' | 'tray' | 'quit';
export const CLOSE_BEHAVIOR_STORAGE_KEY = 'na_close_behavior';

export interface PendingOpenDoc {
  notebookId: string;
  documentId: string;
  title: string;
  zone: TreeZone;
  fileExt: string;
  relPath: string;
  pageNo?: number | null;
}

export type AppSettingsTabKey = 'general' | 'grounding';
export type ModelSettingsTabKey = 'models' | 'slots' | 'usage';

export interface ApiKeyAlertState {
  open: boolean;
  code: string;
  title: string;
  description: string;
  targetTab: ModelSettingsTabKey;
}

export interface NotebookOriginRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type NotebookTransitionStage =
  | 'expanding'
  | 'mounting'
  | 'revealing'
  | 'preparing'
  | 'shrinking';

export interface NotebookTransitionState {
  notebookId: string;
  title: string;
  description?: string;
  accentColor: string;
  icon?: string;
  originRect: NotebookOriginRect | null;
  stage: NotebookTransitionStage;
  direction: 'enter' | 'exit';
  startedAt: number;
  onCommitExit?: () => void;
}

export interface OpenNotebookTransitionMeta {
  title?: string;
  description?: string;
  accentColor?: string;
  icon?: string;
  originRect?: NotebookOriginRect | null;
}

export interface GoHomeTransitionMeta {
  notebookId?: string;
  title?: string;
  description?: string;
  accentColor?: string;
  icon?: string;
  onBeforeUnmountWorkbench?: () => void;
}

interface AppState {
  activeNotebookId: string | null;
  theme: ThemeMode;
  fontScale: FontScaleMode;
  fontFamily: FontFamilyId;
  language: LanguageCode;
  appSettingsOpen: boolean;
  appSettingsInitialTab: AppSettingsTabKey;
  modelSettingsOpen: boolean;
  modelSettingsInitialTab: ModelSettingsTabKey;
  usageModalOpen: boolean;
  onboardingGuideOpen: boolean;
  releaseNotesOpen: boolean;
  whatsNewCardOpen: boolean;
  closeBehavior: CloseBehavior;
  closeConfirmOpen: boolean;
  apiKeyAlert: ApiKeyAlertState | null;
  notebookTransition: NotebookTransitionState | null;
  pendingOpenDoc: PendingOpenDoc | null;
  recentlyReturnedNotebookId: string | null;
  transitionHostMounted: boolean;
  searchOpen: boolean;
  backendStatus: 'connecting' | 'ready' | 'offline';
  useMock: boolean;
  backendVersion: string;

  openNotebook: (notebookId: string, meta?: OpenNotebookTransitionMeta) => void;
  setPendingOpenDoc: (doc: PendingOpenDoc | null) => void;
  consumePendingOpenDoc: (notebookId: string) => PendingOpenDoc | null;
  setTransitionHostMounted: (mounted: boolean) => void;
  commitNotebookTransitionMount: (notebookId: string) => void;
  completeExitToHome: (notebookId: string) => void;
  setNotebookTransitionTargetRect: (rect: NotebookOriginRect | null) => void;
  setNotebookTransitionStage: (stage: NotebookTransitionStage) => void;
  goHome: (meta?: GoHomeTransitionMeta) => void;
  finishNotebookTransition: () => void;
  clearRecentlyReturnedNotebook: () => void;
  setTheme: (theme: ThemeMode) => void;
  setFontScale: (fontScale: FontScaleMode) => void;
  setFontFamily: (fontFamily: FontFamilyId) => void;
  setLanguage: (language: LanguageCode) => void;
  openAppSettings: (tab?: AppSettingsTabKey) => void;
  setAppSettingsOpen: (open: boolean) => void;
  openModelSettings: (tab?: ModelSettingsTabKey) => void;
  setModelSettingsOpen: (open: boolean) => void;
  openUsageModal: () => void;
  setUsageModalOpen: (open: boolean) => void;
  setOnboardingGuideOpen: (open: boolean) => void;
  setReleaseNotesOpen: (open: boolean) => void;
  setWhatsNewCardOpen: (open: boolean) => void;
  setCloseBehavior: (behavior: CloseBehavior) => void;
  setCloseConfirmOpen: (open: boolean) => void;
  requestAppClose: () => Promise<void>;
  showApiKeyAlert: (params?: {
    code?: string;
    title?: string;
    description?: string;
    targetTab?: ModelSettingsTabKey;
  }) => void;
  closeApiKeyAlert: () => void;
  setSearchOpen: (open: boolean) => void;
  setBackendMeta: (meta: {
    status: 'connecting' | 'ready' | 'offline';
    useMock: boolean;
    version?: string;
  }) => void;
}

export function applyThemeToDom(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolvedDark = theme === 'dark' || (theme === 'system' && prefersDark);
  document.documentElement.classList.toggle('dark', resolvedDark);
}

export function applyFontScaleToDom(fontScale: FontScaleMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-font-scale', fontScale);
}

export function applyLanguageToDom(language: LanguageCode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('lang', language);
}

const initialStoredTheme = (): ThemeMode => {
  if (typeof window === 'undefined') return 'light';
  const saved = window.localStorage.getItem('na_theme');
  if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  return 'light';
};

const initialStoredFontScale = (): FontScaleMode => {
  if (typeof window === 'undefined') return 'comfortable';
  const saved = window.localStorage.getItem('na_font_scale');
  if (saved === 'standard' || saved === 'comfortable' || saved === 'large') return saved;
  return 'comfortable';
};

const initialStoredFontFamily = (): FontFamilyId => {
  if (typeof window === 'undefined') return DEFAULT_FONT_FAMILY;
  const saved = window.localStorage.getItem('na_font_family');
  if (isValidFontFamily(saved)) return saved;
  return DEFAULT_FONT_FAMILY;
};

const initialStoredLanguage = (): LanguageCode => {
  if (typeof window === 'undefined') return 'zh-CN';
  const saved = window.localStorage.getItem('na_locale');
  if (saved === 'zh-CN' || saved === 'zh-TW' || saved === 'en' || saved === 'ja') return saved;
  return 'zh-CN';
};

const initialStoredCloseBehavior = (): CloseBehavior => {
  if (typeof window === 'undefined') return 'ask';
  const saved = window.localStorage.getItem(CLOSE_BEHAVIOR_STORAGE_KEY);
  if (saved === 'ask' || saved === 'tray' || saved === 'quit') return saved;
  return 'ask';
};

export const useAppStore = create<AppState>((set, get) => ({
  activeNotebookId: null,
  theme: initialStoredTheme(),
  fontScale: initialStoredFontScale(),
  fontFamily: initialStoredFontFamily(),
  language: initialStoredLanguage(),
  appSettingsOpen: false,
  appSettingsInitialTab: 'general',
  modelSettingsOpen: false,
  modelSettingsInitialTab: 'models',
  usageModalOpen: false,
  onboardingGuideOpen: false,
  releaseNotesOpen: false,
  whatsNewCardOpen: false,
  closeBehavior: initialStoredCloseBehavior(),
  closeConfirmOpen: false,
  apiKeyAlert: null,
  notebookTransition: null,
  pendingOpenDoc: null,
  recentlyReturnedNotebookId: null,
  transitionHostMounted: false,
  searchOpen: false,
  backendStatus: 'connecting',
  useMock: import.meta.env.VITE_USE_MOCK === '1',
  backendVersion: '',

  setPendingOpenDoc: (doc) => set({ pendingOpenDoc: doc }),

  consumePendingOpenDoc: (notebookId) => {
    const current = get().pendingOpenDoc;
    if (!current || current.notebookId !== notebookId) return null;
    set({ pendingOpenDoc: null });
    return current;
  },

  openNotebook: (notebookId, meta) =>
    set((state) => {
      // Headless unit tests without <NotebookTransitionOverlay /> mounted switch directly when no meta is passed
      if (!meta && !state.transitionHostMounted) {
        return {
          activeNotebookId: notebookId,
          notebookTransition: null,
          recentlyReturnedNotebookId: null,
        };
      }
      // Stage 1 ('expanding'): keep activeNotebookId unchanged so HomeHub stays calm
      // with zero Workbench render contention until the opaque curtain covers 100% of the viewport.
      return {
        recentlyReturnedNotebookId: null,
        notebookTransition: {
          notebookId,
          title: meta?.title || '正在打开笔记本',
          description: meta?.description,
          accentColor: meta?.accentColor || '#3B7DDD',
          icon: meta?.icon,
          originRect: meta?.originRect ?? null,
          stage: 'expanding',
          direction: 'enter',
          startedAt: Date.now(),
        },
      };
    }),

  setTransitionHostMounted: (mounted) => set({ transitionHostMounted: mounted }),

  commitNotebookTransitionMount: (notebookId) =>
    set((state) => {
      if (
        !state.notebookTransition ||
        state.notebookTransition.direction !== 'enter' ||
        state.notebookTransition.notebookId !== notebookId
      ) {
        return state;
      }
      return {
        activeNotebookId: notebookId,
        notebookTransition: {
          ...state.notebookTransition,
          stage: 'mounting',
        },
      };
    }),

  completeExitToHome: (notebookId) =>
    set((state) => {
      if (
        !state.notebookTransition ||
        state.notebookTransition.direction !== 'exit' ||
        state.notebookTransition.notebookId !== notebookId
      ) {
        return state;
      }
      return {
        activeNotebookId: null,
        notebookTransition: null,
        recentlyReturnedNotebookId: notebookId,
      };
    }),

  setNotebookTransitionTargetRect: (rect) =>
    set((state) => {
      if (!state.notebookTransition) return state;
      return {
        notebookTransition: {
          ...state.notebookTransition,
          originRect: rect,
        },
      };
    }),

  setNotebookTransitionStage: (stage) =>
    set((state) => {
      if (!state.notebookTransition) return state;
      return {
        notebookTransition: {
          ...state.notebookTransition,
          stage,
        },
      };
    }),

  goHome: (meta) =>
    set((state) => {
      // Headless unit tests or direct resets without overlay host switch immediately
      if (!state.activeNotebookId || !state.transitionHostMounted) {
        meta?.onBeforeUnmountWorkbench?.();
        return {
          activeNotebookId: null,
          notebookTransition: null,
        };
      }
      if (state.notebookTransition?.direction === 'exit') {
        return state;
      }
      // Direct shrink flow: keep Workbench live on top while HomeHub mounts silently behind it,
      // then shrink the actual Workbench straight back into the live NotebookCard rect (zero loading curtain).
      return {
        notebookTransition: {
          notebookId: meta?.notebookId || state.activeNotebookId,
          title: meta?.title || '',
          description: meta?.description,
          accentColor: meta?.accentColor || '#3B7DDD',
          icon: meta?.icon,
          originRect: null,
          stage: 'preparing',
          direction: 'exit',
          startedAt: Date.now(),
          onCommitExit: meta?.onBeforeUnmountWorkbench,
        },
      };
    }),

  finishNotebookTransition: () =>
    set((state) => ({
      recentlyReturnedNotebookId:
        state.notebookTransition?.direction === 'exit'
          ? state.notebookTransition.notebookId
          : null,
      notebookTransition: null,
    })),

  clearRecentlyReturnedNotebook: () => set({ recentlyReturnedNotebookId: null }),

  setTheme: (theme) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('na_theme', theme);
    }
    applyThemeToDom(theme);
    set({ theme });
  },

  setFontScale: (fontScale) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('na_font_scale', fontScale);
    }
    applyFontScaleToDom(fontScale);
    set({ fontScale });
  },

  setFontFamily: (fontFamily) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('na_font_family', fontFamily);
    }
    applyFontFamilyToDom(fontFamily);
    set({ fontFamily });
  },

  setLanguage: (language) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('na_locale', language);
    }
    applyLanguageToDom(language);
    set({ language });
  },

  openAppSettings: (tab = 'general') =>
    set({
      appSettingsOpen: true,
      appSettingsInitialTab: tab,
      modelSettingsOpen: false,
    }),

  setAppSettingsOpen: (open) => set({ appSettingsOpen: open }),

  openModelSettings: (tab = 'models') =>
    set({
      modelSettingsOpen: true,
      modelSettingsInitialTab: tab,
      appSettingsOpen: false,
      usageModalOpen: false,
      apiKeyAlert: null,
    }),

  setModelSettingsOpen: (open) => set({ modelSettingsOpen: open }),
  openUsageModal: () =>
    set({
      usageModalOpen: true,
      appSettingsOpen: false,
      modelSettingsOpen: false,
    }),
  setUsageModalOpen: (open) => set({ usageModalOpen: open }),
  setOnboardingGuideOpen: (open) => set({ onboardingGuideOpen: open }),
  setReleaseNotesOpen: (open) => set({ releaseNotesOpen: open }),
  setWhatsNewCardOpen: (open) => set({ whatsNewCardOpen: open }),
  setCloseBehavior: (behavior) => {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(CLOSE_BEHAVIOR_STORAGE_KEY, behavior);
      } catch {
        // Ignore storage errors
      }
    }
    set({ closeBehavior: behavior });
  },
  setCloseConfirmOpen: (open) => set({ closeConfirmOpen: open }),
  requestAppClose: async () => {
    const behavior = get().closeBehavior;
    if (behavior === 'tray') {
      await hideToTray();
      return;
    }
    if (behavior === 'quit') {
      await exitApp();
      return;
    }
    set({ closeConfirmOpen: true });
  },

  showApiKeyAlert: (params) => {
    const code = params?.code || 'PROVIDER_NOT_CONFIGURED';
    const isAuthFailed = code === 'PROVIDER_AUTH_FAILED';
    set({
      apiKeyAlert: {
        open: true,
        code,
        title: params?.title || (isAuthFailed ? '大模型 API Key 鉴权失败' : '尚未配置大模型 API Key'),
        description:
          params?.description ||
          (isAuthFailed
            ? '当前绑定的模型密钥无效或已过期，请前往AI设置核对 API Key 与接口地址。'
            : '当前尚未配置可用的模型厂商或 API Key，请先在「AI设置」中填入密钥并绑定主对话模型后再使用 AI 研读与 Studio 生成功能。'),
        targetTab: params?.targetTab || 'models',
      },
    });
  },

  closeApiKeyAlert: () => set({ apiKeyAlert: null }),

  setSearchOpen: (open) => set({ searchOpen: open }),

  setBackendMeta: ({ status, useMock, version }) =>
    set((s) => ({
      backendStatus: status,
      useMock,
      backendVersion: version ?? s.backendVersion,
    })),
}));
