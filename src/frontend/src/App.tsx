import { lazy, Suspense, useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { listNotebooks } from '@/api/endpoints/notebooks';
import { fetchHealth, fetchSettings } from '@/api/endpoints/settings';
import { getBackendConfig, isTauriRuntime, listenCloseRequested } from '@/api/tauriBridge';
import { signalAppReady } from '@/splash';
import {
  applyFontScaleToDom,
  applyLanguageToDom,
  applyThemeToDom,
  useAppStore,
} from '@/stores/useAppStore';
import { useUpdateStore } from '@/stores/useUpdateStore';
import { applyFontFamilyToDom } from '@/lib/fonts';
import {
  shouldShowOnboardingOnLaunch,
  shouldShowWhatsNewAfterUpdate,
} from '@/lib/releaseNotes';
import { HomeHub } from '@/views/HomeHub/HomeHub';
import { ApiKeyMissingDialog } from '@/components/ApiKeyMissingDialog';
import { CloseConfirmModal } from '@/components/CloseConfirmModal';
import { UpdateWhatsNewCard } from '@/components/UpdateWhatsNewCard';
import { useWindowMaximized } from '@/components/WindowControls';
import { cn } from '@/lib/utils';
import {
  NotebookTransitionOverlay,
  WorkbenchExitStage,
} from '@/components/NotebookTransitionOverlay';
import { TooltipProvider } from '@/components/ui/controls';
import { Toaster } from '@/components/ui/toast';

const AppSettingsModal = lazy(() =>
  import('@/components/AppSettingsModal/AppSettingsModal').then((m) => ({
    default: m.AppSettingsModal,
  }))
);
const ModelSettingsModal = lazy(() =>
  import('@/components/ModelSettingsModal/ModelSettingsModal').then((m) => ({
    default: m.ModelSettingsModal,
  }))
);
const UsageModal = lazy(() =>
  import('@/components/UsageModal').then((m) => ({
    default: m.UsageModal,
  }))
);
const UpdateRollbackModal = lazy(() =>
  import('@/components/UpdateRollbackModal').then((m) => ({
    default: m.UpdateRollbackModal,
  }))
);
const OnboardingGuideModal = lazy(() =>
  import('@/components/OnboardingGuideModal').then((m) => ({
    default: m.OnboardingGuideModal,
  }))
);
const ReleaseNotesModal = lazy(() =>
  import('@/components/ReleaseNotesModal').then((m) => ({
    default: m.ReleaseNotesModal,
  }))
);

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
      gcTime: 120_000,
    },
  },
});

function AppShell() {
  const {
    activeNotebookId,
    isExitingToHome,
    theme,
    fontScale,
    fontFamily,
    language,
    appSettingsOpen,
    modelSettingsOpen,
    usageModalOpen,
    onboardingGuideOpen,
    releaseNotesOpen,
    whatsNewCardOpen,
  } = useAppStore(
    useShallow((s) => ({
      activeNotebookId: s.activeNotebookId,
      isExitingToHome: Boolean(s.activeNotebookId && s.notebookTransition?.direction === 'exit'),
      theme: s.theme,
      fontScale: s.fontScale,
      fontFamily: s.fontFamily,
      language: s.language,
      appSettingsOpen: s.appSettingsOpen,
      modelSettingsOpen: s.modelSettingsOpen,
      usageModalOpen: s.usageModalOpen,
      onboardingGuideOpen: s.onboardingGuideOpen,
      releaseNotesOpen: s.releaseNotesOpen,
      whatsNewCardOpen: s.whatsNewCardOpen,
    }))
  );
  const {
    setTheme,
    setFontScale,
    setFontFamily,
    setLanguage,
    setSearchOpen,
    setBackendMeta,
    setOnboardingGuideOpen,
    setReleaseNotesOpen,
    setWhatsNewCardOpen,
  } = useAppStore.getState();
  const updateModalOpen = useUpdateStore(
    (s) => s.rollbackModalOpen || Boolean(s.pendingDirtyRestartVersion)
  );

  // Intercept OS close requests (Alt+F4 / taskbar close) with user's close preference
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    void listenCloseRequested(() => {
      if (active) {
        void useAppStore.getState().requestAppClose();
      }
    }).then((fn) => {
      if (active) {
        unlisten = fn;
      } else {
        fn();
      }
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Silent one-shot GitHub Release check within 5s of app startup (runs once per launch, never polls)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void useUpdateStore.getState().runStartupCheckOnce();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, []);

  // First-time Onboarding Guide OR Post-Update What's New bottom-right card
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (shouldShowOnboardingOnLaunch()) {
        setOnboardingGuideOpen(true);
      } else if (shouldShowWhatsNewAfterUpdate()) {
        setWhatsNewCardOpen(true);
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [setOnboardingGuideOpen, setWhatsNewCardOpen]);

  // Apply initial theme and listen to OS theme changes when set to 'system'
  useEffect(() => {
    applyThemeToDom(theme);
    if (theme !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => applyThemeToDom('system');
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [theme]);

  // Apply root font & icon scale tier
  useEffect(() => {
    applyFontScaleToDom(fontScale);
  }, [fontScale]);

  // Apply root UI font family (with on-demand Google Fonts + locale JP/TC loading)
  useEffect(() => {
    applyFontFamilyToDom(fontFamily, language);
  }, [fontFamily, language]);

  // Apply document language attribute
  useEffect(() => {
    applyLanguageToDom(language);
  }, [language]);

  // Suppress WebView2 / browser native context menu on non-editable blank UI surfaces
  // and inside CodeMirror MarkdownEditor (which provides its own custom Radix ContextMenu).
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.cm-editor, .cm-content')) {
        e.preventDefault();
        return;
      }
      if (
        target &&
        target.closest('input, textarea, [contenteditable="true"], [data-allow-native-context="true"]')
      ) {
        return;
      }
      const selected = window.getSelection?.()?.toString().trim();
      if (selected && selected.length > 0) {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener('contextmenu', onContextMenu);
    return () => window.removeEventListener('contextmenu', onContextMenu);
  }, []);

  // Global Ctrl+K shortcut for visible InlineGlobalSearch
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        const st = useAppStore.getState();
        if (st.notebookTransition?.direction === 'exit') return;
        const inputs = Array.from(
          document.querySelectorAll<HTMLInputElement>('[data-testid="global-search-input"]')
        );
        const hasVisibleInput = inputs.some((el) => el.offsetParent !== null);
        if (!hasVisibleInput) return;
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

        const settings = await queryClient.fetchQuery({
          queryKey: ['settings'],
          queryFn: fetchSettings,
          staleTime: 5 * 60_000,
        });
        if (!active) return;
        // Only adopt server theme / font_scale if user hasn't explicitly toggled locally
        if (!window.localStorage.getItem('na_theme') && settings.theme) {
          setTheme(settings.theme);
        }
        if (!window.localStorage.getItem('na_font_scale') && settings.font_scale) {
          setFontScale(settings.font_scale);
        }
        if (!window.localStorage.getItem('na_font_family') && settings.font_family) {
          setFontFamily(settings.font_family);
        }
        if (!window.localStorage.getItem('na_locale') && settings.language) {
          setLanguage(settings.language);
        }
      } catch {
        if (!active) return;
        setBackendMeta({ status: 'offline', useMock: cfg.use_mock });
      }
    }

    // 开屏期间仅等待轻量的后端握手与大厅首屏列表，避免重型工作台 chunk 阻塞首帧退场；
    // 工作台代码块随后在浏览器空闲时预加载。
    void Promise.allSettled([
      bootstrap(),
      queryClient.prefetchQuery({
        queryKey: ['notebooks', { archived: false }],
        queryFn: () => listNotebooks({ archived: false }),
      }),
    ]).then(() => {
      if (active) signalAppReady();
    });

    const idleWin = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let idleId: number | null = null;
    let fallbackTimer: number | null = null;
    if (typeof idleWin.requestIdleCallback === 'function') {
      idleId = idleWin.requestIdleCallback(() => {
        if (active) void loadWorkbench();
      }, { timeout: 1500 });
    } else {
      fallbackTimer = window.setTimeout(() => {
        if (active) void loadWorkbench();
      }, 800);
    }

    return () => {
      active = false;
      if (idleId !== null && typeof idleWin.cancelIdleCallback === 'function') {
        idleWin.cancelIdleCallback(idleId);
      }
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
      }
    };
  }, [setBackendMeta, setTheme]);

  const showHomeHub = !activeNotebookId || isExitingToHome;
  const isMaximized = useWindowMaximized();
  const showFramelessBorder = isTauriRuntime() && !isMaximized;

  return (
    <div
      className={cn(
        'relative h-full w-full overflow-hidden bg-canvas',
        showFramelessBorder && 'border border-border-strong/80'
      )}
    >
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
      <CloseConfirmModal />
      {appSettingsOpen && (
        <Suspense fallback={null}>
          <AppSettingsModal />
        </Suspense>
      )}
      {modelSettingsOpen && (
        <Suspense fallback={null}>
          <ModelSettingsModal />
        </Suspense>
      )}
      {usageModalOpen && (
        <Suspense fallback={null}>
          <UsageModal />
        </Suspense>
      )}
      {updateModalOpen && (
        <Suspense fallback={null}>
          <UpdateRollbackModal />
        </Suspense>
      )}
      {onboardingGuideOpen && (
        <Suspense fallback={null}>
          <OnboardingGuideModal
            open={onboardingGuideOpen}
            onOpenChange={setOnboardingGuideOpen}
          />
        </Suspense>
      )}
      {releaseNotesOpen && (
        <Suspense fallback={null}>
          <ReleaseNotesModal
            open={releaseNotesOpen}
            onOpenChange={setReleaseNotesOpen}
          />
        </Suspense>
      )}
      <UpdateWhatsNewCard
        open={whatsNewCardOpen}
        onDismiss={() => setWhatsNewCardOpen(false)}
        onOpenDetails={() => setReleaseNotesOpen(true)}
      />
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
