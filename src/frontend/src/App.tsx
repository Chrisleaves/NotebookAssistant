import { lazy, Suspense, useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { listNotebooks } from '@/api/endpoints/notebooks';
import { fetchHealth, fetchSettings } from '@/api/endpoints/settings';
import { getBackendConfig } from '@/api/tauriBridge';
import { signalAppReady } from '@/splash';
import { applyThemeToDom, useAppStore } from '@/stores/useAppStore';
import { useChatStore } from '@/stores/useChatStore';
import { HomeHub } from '@/views/HomeHub/HomeHub';
import { AppSettingsModal } from '@/components/AppSettingsModal/AppSettingsModal';
import { ModelSettingsModal } from '@/components/ModelSettingsModal/ModelSettingsModal';
import { ApiKeyMissingDialog } from '@/components/ApiKeyMissingDialog';
import {
  NotebookTransitionOverlay,
  WorkbenchExitStage,
} from '@/components/NotebookTransitionOverlay';
import { GlobalSearchPalette } from '@/components/GlobalSearchPalette';
import { TooltipProvider } from '@/components/ui/controls';
import { Toaster } from '@/components/ui/toast';

// 工作台（PDF.js / CodeMirror / Markdown 渲染）体积较大，拆为独立代码块；
// 开屏期间预加载，进入笔记本时无需再等待。
const loadWorkbench = () =>
  import('@/views/Workbench/Workbench').then((m) => ({ default: m.Workbench }));
const Workbench = lazy(loadWorkbench);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 15_000,
    },
  },
});

function AppShell() {
  const { activeNotebookId, notebookTransition, theme, setTheme, setSearchOpen, setBackendMeta } =
    useAppStore();
  const { setStrictVerify } = useChatStore();

  // Apply initial theme and listen to OS theme changes when set to 'system'
  useEffect(() => {
    applyThemeToDom(theme);
    if (theme !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => applyThemeToDom('system');
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [theme]);

  // Global Ctrl+K shortcut for GlobalSearchPalette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setSearchOpen]);

  // Handshake with local backend / Mock Adapter
  useEffect(() => {
    let active = true;
    async function bootstrap() {
      const cfg = await getBackendConfig();
      try {
        const health = await fetchHealth();
        if (!active) return;
        setBackendMeta({ status: 'ready', useMock: cfg.use_mock, version: health.version });

        const settings = await fetchSettings();
        if (!active) return;
        setStrictVerify(settings.grounding_defaults.strict_verify_default);
        // Only adopt server theme if user hasn't explicitly toggled locally
        if (!window.localStorage.getItem('na_theme') && settings.theme) {
          setTheme(settings.theme);
        }
      } catch {
        if (!active) return;
        setBackendMeta({ status: 'offline', useMock: cfg.use_mock });
      }
    }

    // 开屏期间并行完成：后端握手 + 首屏大厅数据预取 + 工作台代码块预加载。
    // 任一环节失败都不阻塞（allSettled），全部落定后通知开屏退场。
    void Promise.allSettled([
      bootstrap(),
      queryClient.prefetchQuery({
        queryKey: ['notebooks', { archived: false }],
        queryFn: () => listNotebooks({ archived: false }),
      }),
      loadWorkbench(),
    ]).then(() => {
      if (active) signalAppReady();
    });
    return () => {
      active = false;
    };
  }, [setBackendMeta, setStrictVerify, setTheme]);

  const isExitingToHome = Boolean(
    activeNotebookId && notebookTransition?.direction === 'exit'
  );
  const showHomeHub = !activeNotebookId || isExitingToHome;

  return (
    <div className="relative h-full w-full overflow-hidden bg-canvas">
      {showHomeHub && (
        <div
          key="home-hub"
          className={
            isExitingToHome
              ? 'home-under-exit absolute inset-0 z-0 h-full w-full'
              : 'absolute inset-0 z-0 h-full w-full'
          }
        >
          <HomeHub />
        </div>
      )}
      {activeNotebookId && (
        <WorkbenchExitStage key={`wb-${activeNotebookId}`} notebookId={activeNotebookId}>
          <Suspense fallback={<div className="h-full bg-canvas" />}>
            <Workbench notebookId={activeNotebookId} />
          </Suspense>
        </WorkbenchExitStage>
      )}
      <NotebookTransitionOverlay preloadWorkbench={loadWorkbench} />
      <ApiKeyMissingDialog />
      <AppSettingsModal />
      <ModelSettingsModal />
      <GlobalSearchPalette />
      <Toaster />
    </div>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={300}>
        <AppShell />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
