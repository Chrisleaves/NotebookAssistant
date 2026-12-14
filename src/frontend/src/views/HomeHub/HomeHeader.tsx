import { Cpu, Moon, Plus, Search, Settings, Sun, Wifi, WifiOff } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '@/stores/useAppStore';
import { BrandLogo } from '@/components/BrandLogo';
import { CinnabarSeal } from '@/components/InkMotifs';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface HomeHeaderProps {
  onCreateClick: () => void;
}

export function HomeHeader({ onCreateClick }: HomeHeaderProps) {
  const { theme, backendStatus, useMock } = useAppStore(
    useShallow((s) => ({
      theme: s.theme,
      backendStatus: s.backendStatus,
      useMock: s.useMock,
    }))
  );
  const { setTheme, openAppSettings, openModelSettings, setSearchOpen } = useAppStore.getState();

  const toggleQuickTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  return (
    <header className="ink-glass sticky top-0 z-20 flex h-[calc(var(--topbar-height)+4px)] shrink-0 items-center justify-between gap-4 border-b border-border px-5">
      {/* Brand */}
      <div className="flex shrink-0 items-center gap-2.5">
        <BrandLogo className="h-8 w-8 shrink-0 shadow-subtle rounded-lg" />
        <div className="flex items-center gap-2 whitespace-nowrap">
          <span className="text-[1.06rem] font-semibold tracking-tight text-foreground">
            NotebookAssistant
          </span>
          <CinnabarSeal char="墨" size="xs" className="hidden sm:inline-flex" />
          {useMock ? (
            <Badge
              variant="accent"
              className="shrink-0 whitespace-nowrap"
              title="当前处于 VITE_USE_MOCK=1 独立 Mock 模式"
            >
              Mock 预览态
            </Badge>
          ) : backendStatus === 'ready' ? (
            <Badge variant="zeroloss" className="shrink-0 whitespace-nowrap">
              <Wifi className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              本地引擎已就绪
            </Badge>
          ) : (
            <Badge variant="warning" className="shrink-0 whitespace-nowrap">
              <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {backendStatus === 'connecting' ? '连接引擎中' : '引擎离线'}
            </Badge>
          )}
        </div>
      </div>

      {/* Prominent Global Search Trigger */}
      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="flex h-9 min-w-0 flex-1 max-w-md items-center justify-between gap-2 rounded-xl border border-border bg-canvas/80 px-3.5 text-[0.88rem] text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground cursor-pointer"
      >
        <span className="flex items-center gap-2 truncate">
          <Search className="h-4 w-4 shrink-0" strokeWidth={1.65} aria-hidden="true" />
          <span className="truncate">跨 Notebook 全局检索文档、笔记与原文片段...</span>
        </span>
        <kbd className="shrink-0 rounded-md border border-border bg-elevated px-1.5 py-0.5 font-mono text-[12px] text-muted-foreground">
          Ctrl+K
        </kbd>
      </button>

      {/* Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleQuickTheme}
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
          title="大模型设置（API Key、拉取模型、任务槽位与用量）"
          className="whitespace-nowrap"
        >
          <Cpu className="h-4 w-4 shrink-0" strokeWidth={1.65} aria-hidden="true" />
          <span className="hidden md:inline">大模型设置</span>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => openAppSettings('general')}
          aria-label="应用设置"
          title="应用设置（主题外观、工作区目录与低幻觉策略）"
          className="whitespace-nowrap"
        >
          <Settings className="h-4 w-4 shrink-0" strokeWidth={1.65} aria-hidden="true" />
          <span className="hidden md:inline">应用设置</span>
        </Button>

        <Button size="sm" onClick={onCreateClick}>
          <Plus className="h-4 w-4" strokeWidth={1.85} aria-hidden="true" />
          新建 Notebook
        </Button>
      </div>
    </header>
  );
}
