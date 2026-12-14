import { memo } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  Cpu,
  Moon,
  Network,
  PanelLeft,
  PanelRight,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import type { NotebookSummary } from '@/api/types';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '@/stores/useAppStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useScopeStore } from '@/stores/useScopeStore';
import { useChatStore } from '@/stores/useChatStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { getNotebookIcon } from '@/views/HomeHub/notebookIcons';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/menu';
import { cn, formatTokenCount } from '@/lib/utils';

interface WorkbenchTopBarProps {
  notebook: NotebookSummary | undefined;
  allNotebooks: NotebookSummary[];
}

export const WorkbenchTopBar = memo(function WorkbenchTopBar({
  notebook,
  allNotebooks,
}: WorkbenchTopBarProps) {
  const { theme, useMock } = useAppStore(
    useShallow((s) => ({
      theme: s.theme,
      useMock: s.useMock,
    }))
  );
  const { goHome, openNotebook, setTheme, openAppSettings, openModelSettings, setSearchOpen } =
    useAppStore.getState();
  const { leftCollapsed, rightCollapsed, activeTabId } = useWorkbenchStore(
    useShallow((s) => ({
      leftCollapsed: s.leftCollapsed,
      rightCollapsed: s.rightCollapsed,
      activeTabId: s.activeTabId,
    }))
  );
  const { toggleLeftCollapsed, toggleRightCollapsed, openGraphTab, resetForNotebook } =
    useWorkbenchStore.getState();
  const { selectedSourceIds, totalTokens, recommendedMode } = useScopeStore(
    useShallow((s) => ({
      selectedSourceIds: s.selectedSourceIds,
      totalTokens: s.totalTokens,
      recommendedMode: s.recommendedMode,
    }))
  );
  const resetChat = useChatStore.getState().resetForNotebook;
  const resetStudio = useStudioStore.getState().resetForNotebook;

  const ActiveIcon = getNotebookIcon(notebook?.icon || 'book-open');

  const handleSwitchNotebook = (nb: NotebookSummary) => {
    if (nb.id === notebook?.id) return;
    resetForNotebook();
    resetChat();
    resetStudio();
    openNotebook(nb.id, {
      title: nb.title,
      description: nb.description,
      accentColor: nb.accent_color,
      icon: nb.icon,
    });
  };

  return (
    <header className="ink-glass flex h-[var(--topbar-height)] shrink-0 items-center justify-between gap-2.5 border-b border-border px-3.5 select-none">
      {/* Left: Back + Notebook Switcher */}
      <div className="flex items-center gap-1.5 min-w-0 shrink-0 max-w-[270px]">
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
                resetStudio();
              },
            });
          }}
          title="返回 Notebook 大厅"
          className="text-secondary-foreground"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
          大厅
        </Button>

        <span className="h-4 w-px bg-border" aria-hidden="true" />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-8 items-center gap-2 rounded-lg px-2.5 text-[0.94rem] font-semibold text-foreground hover:bg-muted transition-colors cursor-pointer min-w-0 max-w-[260px]"
            >
              <span
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
                style={{
                  backgroundColor: `${notebook?.accent_color || '#285973'}1C`,
                  color: notebook?.accent_color || '#285973',
                }}
              >
                <ActiveIcon className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
              </span>
              <span className="truncate">{notebook?.title || '加载中...'}</span>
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
                    {nb.stats.source_count}源
                  </span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>

        {useMock && (
          <Badge variant="accent" className="hidden md:inline-flex">
            Mock
          </Badge>
        )}
      </div>

      {/* Center: Compact Global Search */}
      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="hidden sm:flex h-8 flex-1 min-w-[9rem] max-w-[16rem] items-center justify-between gap-2 rounded-lg border border-border bg-canvas/80 px-2.5 text-[0.82rem] text-muted-foreground hover:border-border-strong hover:text-foreground transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-2 truncate">
          <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={1.65} aria-hidden="true" />
          <span className="truncate">全局检索文档与笔记...</span>
        </span>
        <kbd className="shrink-0 rounded border border-border bg-elevated px-1.5 py-0.5 font-mono text-[12px]">
          Ctrl+K
        </kbd>
      </button>

      {/* Right: Scope Telemetry + Layout Toggles + Settings */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => openModelSettings('usage')}
          className="hidden xl:flex items-center gap-2 rounded-lg border border-border bg-canvas/80 px-2.5 py-1 text-[12.5px] text-secondary-foreground hover:border-border-strong hover:text-foreground transition-colors tabular-nums cursor-pointer"
          title="当前纳入 Agent 问答作用域的来源数量与 Token 估算（点击查看用量与费用统计）"
        >
          <span className="whitespace-nowrap">
            作用域 <strong>{selectedSourceIds.length}</strong> 份 ·{' '}
            <span className="font-mono">{formatTokenCount(totalTokens)}</span> tok
          </span>
          <Badge variant={recommendedMode === 'zero_loss' ? 'zeroloss' : 'hybrid'} className="py-0">
            {recommendedMode === 'zero_loss' ? '直注' : '树检索'}
          </Badge>
        </button>

        <Button
          variant="ghost"
          size="sm"
          onClick={openGraphTab}
          data-testid="topbar-graph-btn"
          aria-label="打开双链关系图谱"
          title="打开当前笔记本的双链关系图谱 (Graph View)"
          className={cn(
            'whitespace-nowrap',
            activeTabId === '__graph__' && 'bg-accent-soft text-accent font-medium'
          )}
        >
          <Network className="h-4 w-4 shrink-0" strokeWidth={1.65} aria-hidden="true" />
          <span className="hidden md:inline">关系图谱</span>
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={toggleLeftCollapsed}
          aria-label={leftCollapsed ? '展开左栏工程树 (Ctrl+B)' : '折叠左栏工程树 (Ctrl+B)'}
          title={leftCollapsed ? '展开左栏工程树 (Ctrl+B)' : '折叠左栏工程树 (Ctrl+B)'}
          className={cn(!leftCollapsed && 'text-foreground bg-muted/70')}
        >
          <PanelLeft className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={toggleRightCollapsed}
          aria-label={rightCollapsed ? '展开右栏 AI 研读 (Ctrl+J)' : '折叠右栏 AI 研读 (Ctrl+J)'}
          title={rightCollapsed ? '展开右栏 AI 研读 (Ctrl+J)' : '折叠右栏 AI 研读 (Ctrl+J)'}
          className={cn(!rightCollapsed && 'text-foreground bg-muted/70')}
        >
          <PanelRight className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          aria-label={theme === 'dark' ? '切换宣纸素墨主题' : '切换松烟夜墨主题'}
          title={theme === 'dark' ? '切换宣纸素墨主题' : '切换松烟夜墨主题'}
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
          )}
        </Button>

        <Button
          variant="outline"
          size="sm"
          onClick={() => openModelSettings('models')}
          aria-label="大模型设置"
          title="大模型设置"
          className="whitespace-nowrap"
        >
          <Cpu className="h-4 w-4 shrink-0" strokeWidth={1.65} aria-hidden="true" />
          <span className="hidden lg:inline">大模型设置</span>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => openAppSettings('general')}
          aria-label="应用设置"
          title="应用设置"
          className="whitespace-nowrap"
        >
          <Settings className="h-4 w-4 shrink-0" strokeWidth={1.65} aria-hidden="true" />
          <span className="hidden lg:inline">应用设置</span>
        </Button>
      </div>
    </header>
  );
});
