import { Moon, Settings, Sun } from 'lucide-react';
import { useAppStore } from '@/stores/useAppStore';
import { AiCatSettingsIcon } from '@/components/AiCatSettingsIcon';
import { BrandVersionMenu } from '@/components/BrandVersionMenu';
import { InlineGlobalSearch } from '@/components/GlobalSearchPalette';
import { WindowControls, handleTitlebarMouseDown } from '@/components/WindowControls';
import { Button } from '@/components/ui/button';

interface HomeHeaderProps {
  /** Kept optional for backward compatibility with existing tests; Create CTA now lives in Hero Banner */
  onCreateClick?: () => void;
}

export function HomeHeader(_props: HomeHeaderProps) {
  const theme = useAppStore((s) => s.theme);
  const { setTheme, openAppSettings, openModelSettings } = useAppStore.getState();

  const toggleQuickTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  return (
    <header
      data-tauri-drag-region
      onMouseDown={handleTitlebarMouseDown}
      className="ink-glass sticky top-0 z-30 flex lg:grid lg:grid-cols-[1fr_minmax(300px,440px)_1fr] h-[var(--topbar-height)] shrink-0 items-center justify-between gap-3 border-b border-border px-3.5 select-none"
    >
      {/* Left: Brand Version Popover | 应用设置(图标) -> AI设置(黑白小猫图标) -> 深浅切换 */}
      <div className="flex shrink-0 items-center gap-1 justify-self-start" data-tauri-drag-region>
        <BrandVersionMenu />

        <span className="mx-1 h-4 w-px bg-border/80" aria-hidden="true" />

        <Button
          variant="ghost"
          size="icon"
          onClick={() => openAppSettings('general')}
          aria-label="应用设置"
          title="应用设置"
          className="text-secondary-foreground hover:text-foreground"
        >
          <Settings className="h-[17px] w-[17px]" strokeWidth={1.7} aria-hidden="true" />
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={() => openModelSettings('models')}
          aria-label="AI设置"
          title="AI设置"
          className="text-secondary-foreground hover:text-foreground"
        >
          <AiCatSettingsIcon />
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={toggleQuickTheme}
          aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
          title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
          className="text-secondary-foreground hover:text-foreground"
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          )}
        </Button>
      </div>

      {/* Center: Draggable Spacer + Centered Inline Global Search */}
      <div
        data-tauri-drag-region
        className="flex min-w-0 flex-1 items-center justify-center px-2"
      >
        <InlineGlobalSearch
          placeholder="跨 Notebook 全局检索文档、笔记与原文片段..."
          className="w-full max-w-[440px]"
        />
      </div>

      {/* Right: Desktop Rounded Window Controls (auto-hidden in browser) */}
      <div className="flex shrink-0 items-center justify-self-end" data-tauri-drag-region>
        <WindowControls />
      </div>
    </header>
  );
}
