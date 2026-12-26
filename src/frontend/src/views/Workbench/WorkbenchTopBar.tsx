import { memo, type CSSProperties } from 'react';
import {
  ArrowLeft,
  BarChart3,
  ChevronDown,
  Moon,
  PanelLeft,
  PanelRight,
  Settings,
  Sun,
} from 'lucide-react';
import { AiCatSettingsIcon } from '@/components/AiCatSettingsIcon';
import { InlineGlobalSearch } from '@/components/GlobalSearchPalette';
import { UpdateCapsule } from '@/components/UpdateCapsule';
import { WindowControls, handleTitlebarMouseDown } from '@/components/WindowControls';
import type { NotebookSummary } from '@/api/types';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '@/stores/useAppStore';
import { useI18n } from '@/i18n';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useChatStore } from '@/stores/useChatStore';
import { useScopeStore } from '@/stores/useScopeStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { getNotebookIcon } from '@/views/HomeHub/notebookIcons';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/menu';
import { cn } from '@/lib/utils';

interface WorkbenchTopBarProps {
  notebook: NotebookSummary | undefined;
  allNotebooks: NotebookSummary[];
}

export const WorkbenchTopBar = memo(function WorkbenchTopBar({
  notebook,
  allNotebooks,
}: WorkbenchTopBarProps) {
  const { t } = useI18n();
  const theme = useAppStore((s) => s.theme);
  const { goHome, openNotebook, setTheme, openAppSettings, openModelSettings, openUsageModal } =
    useAppStore.getState();
  const { leftCollapsed, rightCollapsed } = useWorkbenchStore(
    useShallow((s) => ({
      leftCollapsed: s.leftCollapsed,
      rightCollapsed: s.rightCollapsed,
    }))
  );
  const { toggleLeftCollapsed, toggleRightCollapsed, resetForNotebook } =
    useWorkbenchStore.getState();
  const resetChat = useChatStore.getState().resetForNotebook;
  const resetScope = useScopeStore.getState().reset;
  const resetStudio = useStudioStore.getState().resetForNotebook;

  const ActiveIcon = getNotebookIcon(notebook?.icon || 'book-open');

  const handleSwitchNotebook = (nb: NotebookSummary) => {
    if (nb.id === notebook?.id) return;
    // Defer store resets until NotebookTransitionOverlay covers the viewport (or reset immediately in headless tests)
    if (!useAppStore.getState().transitionHostMounted) {
      resetForNotebook();
      resetChat();
      resetScope();
      resetStudio();
    }
    openNotebook(nb.id, {
      title: nb.title,
      description: nb.description,
      accentColor: nb.accent_color,
      icon: nb.icon,
    });
  };

  return (
    <header
      data-tauri-drag-region
      onMouseDown={handleTitlebarMouseDown}
      className="na-island-shell relative z-30 flex h-[var(--topbar-height)] shrink-0 items-center justify-between gap-2.5 px-3 select-none"
    >
      {/* Left: Left-Pane Toggle + Back + Notebook Switcher | 应用设置(图标) + 深浅切换 */}
      <div className="flex items-center gap-1 min-w-0 shrink max-w-[440px]" data-tauri-drag-region>
        <Button
          variant="ghost"
          size="icon"
          data-testid="topbar-toggle-left-btn"
          onClick={toggleLeftCollapsed}
          aria-label={leftCollapsed ? '展开左栏工程树 (Ctrl+B)' : '折叠左栏工程树 (Ctrl+B)'}
          title={leftCollapsed ? '展开左栏工程树 (Ctrl+B)' : '折叠左栏工程树 (Ctrl+B)'}
          className={cn(!leftCollapsed && 'text-foreground bg-muted/70')}
        >
          <PanelLeft className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
        </Button>

        <Button
          variant="ghost"
          size="sm"
          data-testid="workbench-back-home-btn"
          onClick={() => {
            goHome({
              notebookId: notebook?.id,
              title: notebook?.title,
              description: notebook?.description,
              accentColor: notebook?.accent_color,
              icon: notebook?.icon,
              onBeforeUnmountWorkbench: () => {
                resetForNotebook();
                resetChat();
                resetScope();
                resetStudio();
              },
            });
          }}
          title={t('nav.home')}
          className="text-secondary-foreground"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
          {t('nav.home')}
        </Button>

        <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-8 items-center gap-2 rounded-lg px-2.5 text-[0.94rem] font-semibold text-foreground hover:bg-muted transition-colors cursor-pointer min-w-0 max-w-[200px]"
            >
              <span
                className="nb-accent-icon flex h-5 w-5 shrink-0 items-center justify-center rounded-md border"
                style={{ '--nb-accent': notebook?.accent_color || '#47728A' } as CSSProperties}
              >
                <ActiveIcon className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
              </span>
              <span className="truncate">{notebook?.title || t('common.loading')}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72 max-w-[320px]">
            {allNotebooks.map((nb) => {
              const Icon = getNotebookIcon(nb.icon);
              const isCurrent = nb.id === notebook?.id;
              return (
                <DropdownMenuItem
                  key={nb.id}
                  onSelect={() => handleSwitchNotebook(nb)}
                  className={cn(isCurrent && 'bg-accent-soft text-accent font-medium')}
                >
                  <Icon className="h-4 w-4 shrink-0" strokeWidth={1.6} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{nb.title}</span>
                  <span className="shrink-0 font-mono text-[12px] text-muted-foreground tabular-nums">
                    {nb.stats.source_count}
                  </span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>

        <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />

        <Button
          variant="ghost"
          size="icon"
          onClick={() => openAppSettings('general')}
          aria-label={t('nav.appSettings')}
          title={t('nav.appSettings')}
          className="text-secondary-foreground hover:text-foreground"
        >
          <Settings className="h-[17px] w-[17px]" strokeWidth={1.7} aria-hidden="true" />
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          aria-label={theme === 'dark' ? t('nav.switchToLight') : t('nav.switchToDark')}
          title={theme === 'dark' ? t('nav.switchToLight') : t('nav.switchToDark')}
          className="text-secondary-foreground hover:text-foreground"
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          )}
        </Button>
      </div>

      {/* Center: Draggable Area + Compact Inline Global Search */}
      <div
        data-tauri-drag-region
        className="hidden sm:flex min-w-0 flex-1 items-center justify-center px-2"
      >
        <InlineGlobalSearch
          compact
          placeholder={t('nav.searchWorkPlaceholder')}
          className="w-full max-w-[20rem]"
        />
      </div>

      {/* Right: Update Capsule (when available/downloading/ready) | 用量 | AI设置(图标+文字) | Right-Pane Toggle | Desktop Window Controls */}
      <div className="flex items-center gap-1 shrink-0" data-tauri-drag-region>
        <UpdateCapsule />

        <Button
          variant="ghost"
          size="sm"
          data-testid="topbar-usage-btn"
          onClick={() => openUsageModal()}
          aria-label={t('nav.usage')}
          title={t('nav.usage')}
          className="h-8 gap-1.5 px-2 text-[0.86rem] font-medium text-secondary-foreground hover:text-foreground"
        >
          <BarChart3 className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          <span className="whitespace-nowrap">{t('nav.usage')}</span>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => openModelSettings('models')}
          aria-label={t('nav.aiSettings')}
          title={t('nav.aiSettings')}
          className="h-8 gap-1.5 px-2.5 text-[0.86rem] font-medium text-secondary-foreground hover:text-foreground"
        >
          <AiCatSettingsIcon />
          <span className="whitespace-nowrap">{t('nav.aiSettings')}</span>
        </Button>

        <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />

        <Button
          variant="ghost"
          size="icon"
          data-testid="topbar-toggle-right-btn"
          onClick={toggleRightCollapsed}
          aria-label={rightCollapsed ? '展开右栏 AI 研读 (Ctrl+J)' : '折叠右栏 AI 研读 (Ctrl+J)'}
          title={rightCollapsed ? '展开右栏 AI 研读 (Ctrl+J)' : '折叠右栏 AI 研读 (Ctrl+J)'}
          className={cn(!rightCollapsed && 'text-foreground bg-muted/70')}
        >
          <PanelRight className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
        </Button>

        <WindowControls />
      </div>
    </header>
  );
});
