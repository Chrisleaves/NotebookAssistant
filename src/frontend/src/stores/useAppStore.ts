import { create } from 'zustand';
import type { ThemeMode } from '@/api/types';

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

export interface NotebookTransitionState {
  notebookId: string;
  title: string;
  description?: string;
  accentColor: string;
  icon?: string;
  originRect: NotebookOriginRect | null;
  direction: 'enter' | 'exit';
  startedAt: number;
}

export interface OpenNotebookTransitionMeta {
  title?: string;
  description?: string;
  accentColor?: string;
  icon?: string;
  originRect?: NotebookOriginRect | null;
}

interface AppState {
  activeNotebookId: string | null;
  theme: ThemeMode;
  appSettingsOpen: boolean;
  appSettingsInitialTab: AppSettingsTabKey;
  modelSettingsOpen: boolean;
  modelSettingsInitialTab: ModelSettingsTabKey;
  apiKeyAlert: ApiKeyAlertState | null;
  notebookTransition: NotebookTransitionState | null;
  searchOpen: boolean;
  backendStatus: 'connecting' | 'ready' | 'offline';
  useMock: boolean;
  backendVersion: string;

  openNotebook: (notebookId: string, meta?: OpenNotebookTransitionMeta) => void;
  goHome: () => void;
  finishNotebookTransition: () => void;
  setTheme: (theme: ThemeMode) => void;
  openAppSettings: (tab?: AppSettingsTabKey) => void;
  setAppSettingsOpen: (open: boolean) => void;
  openModelSettings: (tab?: ModelSettingsTabKey) => void;
  setModelSettingsOpen: (open: boolean) => void;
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

const initialStoredTheme = (): ThemeMode => {
  if (typeof window === 'undefined') return 'light';
  const saved = window.localStorage.getItem('na_theme');
  if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  return 'light';
};

export const useAppStore = create<AppState>((set) => ({
  activeNotebookId: null,
  theme: initialStoredTheme(),
  appSettingsOpen: false,
  appSettingsInitialTab: 'general',
  modelSettingsOpen: false,
  modelSettingsInitialTab: 'models',
  apiKeyAlert: null,
  notebookTransition: null,
  searchOpen: false,
  backendStatus: 'connecting',
  useMock: import.meta.env.VITE_USE_MOCK === '1',
  backendVersion: '',

  openNotebook: (notebookId, meta) =>
    set({
      activeNotebookId: notebookId,
      notebookTransition: meta
        ? {
            notebookId,
            title: meta.title || '正在进入书案',
            description: meta.description,
            accentColor: meta.accentColor || '#285973',
            icon: meta.icon,
            originRect: meta.originRect ?? null,
            direction: 'enter',
            startedAt: Date.now(),
          }
        : null,
    }),

  goHome: () =>
    set({
      activeNotebookId: null,
      notebookTransition: null,
    }),

  finishNotebookTransition: () => set({ notebookTransition: null }),

  setTheme: (theme) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('na_theme', theme);
    }
    applyThemeToDom(theme);
    set({ theme });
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
      apiKeyAlert: null,
    }),

  setModelSettingsOpen: (open) => set({ modelSettingsOpen: open }),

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
            ? '当前绑定的大模型密钥无效或已过期，请前往大模型设置核对 API Key 与接口地址。'
            : '当前尚未配置可用的大模型厂商或 API Key，请先在「大模型设置」中填入密钥并绑定主对话模型后再使用 AI 研读与 Studio 生成功能。'),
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
