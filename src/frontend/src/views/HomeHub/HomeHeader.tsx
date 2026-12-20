import { Cpu, Moon, Plus, Settings, Sun } from 'lucide-react';
import { useAppStore } from '@/stores/useAppStore';
import { BrandLogo } from '@/components/BrandLogo';
import { InlineGlobalSearch } from '@/components/GlobalSearchPalette';
import { Button } from '@/components/ui/button';

interface HomeHeaderProps {
  onCreateClick: () => void;
}

export function HomeHeader({ onCreateClick }: HomeHeaderProps) {
  const theme = useAppStore((s) => s.theme);
  const { setTheme, openAppSettings, openModelSettings } = useAppStore.getState();

  const toggleQuickTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  return (
    <header className="ink-glass sticky top-0 z-30 flex h-[calc(var(--topbar-height)+4px)] shrink-0 items-center justify-between gap-3 border-b border-border px-5">
      {/* Brand (Clean Logo + Title, no status badge clutter) */}
      <div className="flex min-w-0 shrink items-center gap-2.5">
        <BrandLogo className="h-8 w-8 shrink-0 shadow-subtle rounded-lg" />
        <span className="hidden sm:inline truncate whitespace-nowrap text-[1.08rem] font-semibold tracking-tight text-foreground">
          NotebookAssistant
        </span>
      </div>

      {/* Inline Global Search Input with Live Dropdown */}
      <InlineGlobalSearch
        placeholder="跨 Notebook 全局检索文档、笔记与原文片段..."
        className="flex-1 max-w-md"
      />

      {/* Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleQuickTheme}
          aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
          title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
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
          title="应用设置（显示偏好、工作区目录与低幻觉策略）"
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
