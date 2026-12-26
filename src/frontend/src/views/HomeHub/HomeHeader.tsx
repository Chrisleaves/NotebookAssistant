import { BarChart3, Moon, Settings, Sun } from 'lucide-react';
import { useAppStore } from '@/stores/useAppStore';
import { useI18n } from '@/i18n';
import { AiCatSettingsIcon } from '@/components/AiCatSettingsIcon';
import { BrandVersionMenu } from '@/components/BrandVersionMenu';
import { InlineGlobalSearch } from '@/components/GlobalSearchPalette';
import { UpdateCapsule } from '@/components/UpdateCapsule';
import { WindowControls, handleTitlebarMouseDown } from '@/components/WindowControls';
import { Button } from '@/components/ui/button';

interface HomeHeaderProps {
  /** Kept optional for backward compatibility with existing tests; Create CTA now lives in Hero Banner */
  onCreateClick?: () => void;
}

export function HomeHeader(_props: HomeHeaderProps) {
  const { t } = useI18n();
  const theme = useAppStore((s) => s.theme);
  const { setTheme, openAppSettings, openModelSettings, openUsageModal } = useAppStore.getState();

  const toggleQuickTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  return (
    <header
      data-tauri-drag-region
      onMouseDown={handleTitlebarMouseDown}
      className="na-island-shell sticky top-0 z-30 flex lg:grid lg:grid-cols-[1fr_minmax(300px,440px)_1fr] h-[var(--topbar-height)] shrink-0 items-center justify-between gap-3 px-3.5 select-none"
    >
      {/* Left: Brand Version Popover | 应用设置(图标) -> 深浅切换 */}
      <div className="flex shrink-0 items-center gap-1 justify-self-start" data-tauri-drag-region>
        <BrandVersionMenu />

        <span className="mx-1 h-4 w-px bg-border/80" aria-hidden="true" />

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
          onClick={toggleQuickTheme}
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

      {/* Center: Draggable Spacer + Centered Inline Global Search */}
      <div
        data-tauri-drag-region
        className="flex min-w-0 flex-1 items-center justify-center px-2"
      >
        <InlineGlobalSearch
          placeholder={t('nav.searchHomePlaceholder')}
          className="w-full max-w-[440px]"
        />
      </div>

      {/* Right: Update Capsule (when available/downloading/ready) | 用量 | AI设置 | Desktop Rounded Window Controls */}
      <div className="flex shrink-0 items-center gap-1.5 justify-self-end" data-tauri-drag-region>
        <UpdateCapsule />

        <Button
          variant="ghost"
          size="sm"
          data-testid="topbar-usage-btn"
          onClick={() => openUsageModal()}
          aria-label={t('nav.usage')}
          title={t('nav.usage')}
          className="h-8 gap-1.5 px-2.5 text-[0.86rem] font-medium text-secondary-foreground hover:text-foreground"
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

        <WindowControls />
      </div>
    </header>
  );
}
