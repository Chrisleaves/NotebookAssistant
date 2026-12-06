import { create } from 'zustand';
import type { ThemeMode } from '@/api/types';

export type AppSettingsTabKey = 'general' | 'grounding';
export type ModelSettingsTabKey = 'models' | 'slots' | 'usage';

interface AppState {
  activeNotebookId: string | null;
  theme: ThemeMode;
  appSettingsOpen: boolean;
  appSettingsInitialTab: AppSettingsTabKey;
  modelSettingsOpen: boolean;
  modelSettingsInitialTab: ModelSettingsTabKey;
  searchOpen: boolean;
  backendStatus: 'connecting' | 'ready' | 'offline';
  useMock: boolean;
  backendVersion: string;

  openNotebook: (notebookId: string) => void;
  goHome: () => void;
  setTheme: (theme: ThemeMode) => void;
  openAppSettings: (tab?: AppSettingsTabKey) => void;
  setAppSettingsOpen: (open: boolean) => void;
  openModelSettings: (tab?: ModelSettingsTabKey) => void;
  setModelSettingsOpen: (open: boolean) => void;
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
  searchOpen: false,
  backendStatus: 'connecting',
  useMock: import.meta.env.VITE_USE_MOCK === '1',
  backendVersion: '',

  openNotebook: (notebookId) => set({ activeNotebookId: notebookId }),
  goHome: () => set({ activeNotebookId: null }),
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
    }),
  setModelSettingsOpen: (open) => set({ modelSettingsOpen: open }),
  setSearchOpen: (open) => set({ searchOpen: open }),
  setBackendMeta: ({ status, useMock, version }) =>
    set((s) => ({
      backendStatus: status,
      useMock,
      backendVersion: version ?? s.backendVersion,
    })),
}));
