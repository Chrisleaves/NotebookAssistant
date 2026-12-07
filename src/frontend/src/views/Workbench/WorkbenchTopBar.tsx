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

export function WorkbenchTopBar({ notebook, allNotebooks }: WorkbenchTopBarProps) {
  const {
    goHome,
    openNotebook,
    theme,
    setTheme,
    openAppSettings,
    openModelSettings,
    setSearchOpen,
    useMock,
  } = useAppStore();
  const {
    leftCollapsed,
    rightCollapsed,
    activeTabId,
    toggleLeftCollapsed,
    toggleRightCollapsed,
    openGraphTab,
    resetForNotebook,
  } = useWorkbenchStore();
  const { selectedSourceIds, totalTokens, recommendedMode } = useScopeStore();
  const { resetForNotebook: resetChat } = useChatStore();
  const { resetForNotebook: resetStudio } = useStudioStore();

  const ActiveIcon = getNotebookIcon(notebook?.icon || 'book-open');

  const handleSwitchNotebook = (id: string) => {
    if (id === notebook?.id) return;
    resetForNotebook();
    resetChat();
    resetStudio();
    openNotebook(id);
  };

  return (
    <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-elevated px-2.5 select-none">
      {/* Left: Back + Notebook Switcher */}
      <div className="flex items-center gap-1.5 min-w-0">
        <Button
          variant="ghost"
          size="xs"
          onClick={() => {
            resetForNotebook();
            resetChat();
            resetStudio();
            goHome();
          }}
          title="返回 Notebook 大厅"
          className="text-secondary-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          大厅
        </Button>

        <span className="h-3.5 w-px bg-border" aria-hidden="true" />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-foreground hover:bg-muted transition-colors cursor-pointer min-w-0 max-w-[240px]"
            >
              <span
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded"
                style={{
                  backgroundColor: `${notebook?.accent_color || '#2563EB'}18`,
                  color: notebook?.accent_color || '#2563EB',
                }}
              >
                <ActiveIcon className="h-3 w-3" strokeWidth={1.8} aria-hidden="true" />
              </span>
              <span className="truncate">{notebook?.title || '加载中...'}</span>
              <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            {allNotebooks.map((nb) => {
              const Icon = getNotebookIcon(nb.icon);
              const isCurrent = nb.id === notebook?.id;
              return (
                <DropdownMenuItem
                  key={nb.id}
                  onSelect={() => handleSwitchNotebook(nb.id)}
                  className={cn(isCurrent && 'bg-accent-soft text-accent font-medium')}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
                  <span className="truncate flex-1">{nb.title}</span>
                  <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                    {nb.stats.source_count}源
                  </span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>

        {useMock && (
          <Badge variant="accent" className="hidden md:inline-flex text-[10px]">
            Mock
          </Badge>
        )}
      </div>

      {/* Center: Compact Global Search */}
      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="hidden sm:flex h-7 w-full max-w-xs items-center justify-between gap-2 rounded-md border border-border bg-canvas px-2.5 text-[11.5px] text-muted-foreground hover:border-border-strong hover:text-foreground transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-1.5 truncate">
          <Search className="h-3 w-3 shrink-0" strokeWidth={1.6} aria-hidden="true" />
          <span className="truncate">全局检索文档与笔记...</span>
        </span>
        <kbd className="shrink-0 rounded border border-border bg-elevated px-1 py-0.5 font-mono text-[9.5px]">
          Ctrl+K
        </kbd>
      </button>

      {/* Right: Scope Telemetry + Layout Toggles + Settings */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => openModelSettings('usage')}
          className="hidden lg:flex items-center gap-1.5 rounded-md border border-border bg-canvas px-2 py-1 text-[11px] text-secondary-foreground hover:border-border-strong hover:text-foreground transition-colors tabular-nums cursor-pointer"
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
          size="xs"
          onClick={openGraphTab}
          data-testid="topbar-graph-btn"
          aria-label="打开双链关系图谱"
          title="打开当前笔记本的双链关系图谱 (Graph View)"
          className={cn(
            'whitespace-nowrap',
            activeTabId === '__graph__' && 'bg-accent-soft text-accent font-medium'
          )}
        >
          <Network className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
          <span className="hidden md:inline">关系图谱</span>
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={toggleLeftCollapsed}
          aria-label={leftCollapsed ? '展开左栏工程树 (Ctrl+B)' : '折叠左栏工程树 (Ctrl+B)'}
          title={leftCollapsed ? '展开左栏工程树 (Ctrl+B)' : '折叠左栏工程树 (Ctrl+B)'}
          className={cn(!leftCollapsed && 'text-foreground bg-muted/60')}
        >
          <PanelLeft className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={toggleRightCollapsed}
          aria-label={rightCollapsed ? '展开右栏 AI 研读 (Ctrl+J)' : '折叠右栏 AI 研读 (Ctrl+J)'}
          title={rightCollapsed ? '展开右栏 AI 研读 (Ctrl+J)' : '折叠右栏 AI 研读 (Ctrl+J)'}
          className={cn(!rightCollapsed && 'text-foreground bg-muted/60')}
        >
          <PanelRight className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          aria-label={theme === 'dark' ? '切换浅色纸张模式' : '切换深色护眼模式'}
          title={theme === 'dark' ? '切换浅色纸张模式' : '切换深色护眼模式'}
        >
          {theme === 'dark' ? (
            <Sun className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          ) : (
            <Moon className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          )}
        </Button>

        <Button
          variant="outline"
          size="xs"
          onClick={() => openModelSettings('models')}
          aria-label="大模型设置"
          title="大模型设置"
          className="whitespace-nowrap"
        >
          <Cpu className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
          <span className="hidden lg:inline">大模型设置</span>
        </Button>

        <Button
          variant="ghost"
          size="xs"
          onClick={() => openAppSettings('general')}
          aria-label="应用设置"
          title="应用设置"
          className="whitespace-nowrap"
        >
          <Settings className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
          <span className="hidden lg:inline">应用设置</span>
        </Button>
      </div>
    </header>
  );
}
