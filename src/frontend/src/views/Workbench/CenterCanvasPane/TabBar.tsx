import { useEffect, useRef } from 'react';
import { Columns2, Network, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useWorkbenchStore, type WorkbenchTab } from '@/stores/useWorkbenchStore';
import { FileTypeBadgeIcon } from '@/components/FileTypeBadgeIcon';
import { StudioKindIcon, resolveStudioVisualKind } from '@/components/StudioKindIcon';
import { inferStudioTypeFromPath } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

function TabIcon({ tab }: { tab: WorkbenchTab }) {
  if (tab.kind === 'graph' || tab.id === '__graph__') {
    return <Network className="h-[1.15rem] w-[1.15rem] shrink-0 text-accent" strokeWidth={1.7} aria-hidden="true" />;
  }
  const studioKind =
    tab.zone === 'studio' || tab.studioType
      ? tab.studioType || inferStudioTypeFromPath(tab.relPath, tab.fileExt)
      : null;
  if (studioKind) {
    const visualKind =
      tab.studioVisualKind ||
      resolveStudioVisualKind(
        studioKind,
        tab.title.includes('问答自测') || tab.title.includes('AI Quiz') || tab.title.includes('クイズ')
          ? 'quiz'
          : undefined
      );
    return (
      <StudioKindIcon
        kind={visualKind}
        size="sm"
        className="h-[1.45rem] w-[1.45rem] rounded-full"
      />
    );
  }
  return (
    <FileTypeBadgeIcon
      ext={tab.fileExt}
      name={tab.title}
      zone={tab.zone}
      studioType={null}
      className="h-[1.35rem] w-[1.35rem]"
    />
  );
}

export function TabBar() {
  const { t } = useI18n();
  const { tabs, activeTabId, secondaryTabId } = useWorkbenchStore(
    useShallow((s) => ({
      tabs: s.tabs,
      activeTabId: s.activeTabId,
      secondaryTabId: s.secondaryTabId,
    }))
  );
  const { setActiveTab, closeTab, toggleSplitView } = useWorkbenchStore.getState();
  const tabListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const list = tabListRef.current;
    if (!list || !activeTabId) return;
    const activeEl = list.querySelector<HTMLElement>('[aria-selected="true"]');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }, [activeTabId, tabs.length]);

  if (tabs.length === 0) return null;

  return (
    <div className="flex h-[var(--tabbar-height)] shrink-0 items-center justify-between border-b border-border bg-sidebar/85 select-none">
      <div
        ref={tabListRef}
        role="tablist"
        aria-label={t('tab.openTabsLabel')}
        className="flex h-full flex-1 items-center overflow-x-auto"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const isSecondary = tab.id === secondaryTabId;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              onAuxClick={(e) => {
                if (e.button === 1) closeTab(tab.id);
              }}
              className={cn(
                'group relative flex h-full max-w-[260px] shrink-0 items-center gap-2 border-r border-border px-3 text-[0.875rem] transition-colors cursor-pointer',
                isActive
                  ? 'bg-elevated text-foreground font-medium'
                  : isSecondary
                    ? 'bg-elevated/55 text-foreground/85'
                    : 'text-secondary-foreground hover:bg-muted/75 hover:text-foreground'
              )}
            >
              {isActive && (
                <span className="absolute inset-x-0 top-0 h-[2.5px] bg-accent" aria-hidden="true" />
              )}
              <TabIcon tab={tab} />
              <span className="min-w-0 truncate" title={tab.relPath}>
                {tab.title}
              </span>
              {tab.dirty && (
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-warning"
                  title="有未保存修改 (Ctrl+S)"
                />
              )}
              <button
                type="button"
                aria-label={`${t('common.close')} ${tab.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
                className="ml-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-65 hover:bg-muted hover:text-foreground group-hover:opacity-100 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>

      {tabs.length >= 2 && (
        <div className="flex shrink-0 items-center border-l border-border px-2">
          <button
            type="button"
            onClick={() => toggleSplitView()}
            aria-label={secondaryTabId ? t('tab.closeSplit') : t('tab.openSplit')}
            title={secondaryTabId ? t('tab.closeSplit') : t('tab.openSplit')}
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer',
              secondaryTabId
                ? 'bg-accent-soft text-accent'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            <Columns2 className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
