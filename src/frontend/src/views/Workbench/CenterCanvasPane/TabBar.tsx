import { useEffect, useRef, useState } from 'react';
import { Columns2, Network, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  formatTabDisplayTitle,
  useWorkbenchStore,
  type WorkbenchTab,
} from '@/stores/useWorkbenchStore';
import { FileTypeBadgeIcon } from '@/components/FileTypeBadgeIcon';
import { StudioKindIcon, resolveStudioVisualKind } from '@/components/StudioKindIcon';
import { inferStudioTypeFromPath } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

const TAB_DRAG_MIME = 'application/x-na-workbench-tab';

// Shared in-memory drag payload so dragOver works reliably across WebView2 & jsdom
let activeDragPayload: { tabId: string; fromGroupId: string } | null = null;

export function getActiveTabDragPayload() {
  return activeDragPayload;
}

export function clearActiveTabDragPayload() {
  activeDragPayload = null;
}

function TabIcon({ tab }: { tab: WorkbenchTab }) {
  if (tab.kind === 'graph' || tab.id === '__graph__') {
    return (
      <Network
        className="h-[1.15rem] w-[1.15rem] shrink-0 text-accent"
        strokeWidth={1.7}
        aria-hidden="true"
      />
    );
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

interface TabBarProps {
  groupId?: string;
  showSplitAction?: boolean;
}

export function TabBar({ groupId = 'group-0', showSplitAction = true }: TabBarProps) {
  const { t } = useI18n();
  const { group, totalTabsCount, isSplit, isFocused } = useWorkbenchStore(
    useShallow((s) => {
      const grp = s.editorGroups.find((g) => g.id === groupId) ?? s.editorGroups[0];
      return {
        group: grp,
        totalTabsCount: s.tabs.length,
        isSplit: s.editorGroups.length > 1,
        isFocused: s.focusedGroupId === (grp?.id ?? groupId),
      };
    })
  );
  const {
    setActiveTab,
    closeTab,
    toggleSplitView,
    reorderTabInGroup,
    moveTabToGroup,
    setFocusedGroup,
  } = useWorkbenchStore.getState();

  const tabListRef = useRef<HTMLDivElement | null>(null);
  const dropIndicatorRef = useRef<{ tabId: string; side: 'before' | 'after' } | null>(null);
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{
    tabId: string;
    side: 'before' | 'after';
  } | null>(null);
  const [tailDropActive, setTailDropActive] = useState(false);

  const updateDropIndicator = (next: { tabId: string; side: 'before' | 'after' } | null) => {
    dropIndicatorRef.current = next;
    setDropIndicator(next);
  };

  const tabs = group?.tabs ?? [];
  const activeTabId = group?.activeTabId ?? null;

  useEffect(() => {
    const list = tabListRef.current;
    if (!list || !activeTabId) return;
    const activeEl = list.querySelector<HTMLElement>('[aria-selected="true"]');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }, [activeTabId, tabs.length]);

  if (tabs.length === 0) return null;

  const parseDragPayload = (e: React.DragEvent): { tabId: string; fromGroupId: string } | null => {
    if (activeDragPayload) return activeDragPayload;
    try {
      const raw = e.dataTransfer.getData(TAB_DRAG_MIME);
      if (raw) {
        const parsed = JSON.parse(raw) as { tabId?: string; fromGroupId?: string };
        if (parsed.tabId && parsed.fromGroupId) {
          return { tabId: parsed.tabId, fromGroupId: parsed.fromGroupId };
        }
      }
    } catch {
      // Ignore malformed transfer data
    }
    return null;
  };

  return (
    <div
      data-testid={`tabbar-${groupId}`}
      onMouseDown={() => setFocusedGroup(groupId)}
      className={cn(
        'flex h-[var(--tabbar-height)] shrink-0 items-center justify-between border-b border-border bg-sidebar/70 select-none transition-colors',
        isSplit && isFocused && 'bg-sidebar'
      )}
    >
      <div
        ref={tabListRef}
        role="tablist"
        aria-label={t('tab.openTabsLabel')}
        onDragOver={(e) => {
          const payload = parseDragPayload(e);
          if (!payload) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (e.target === tabListRef.current) {
            updateDropIndicator(null);
            setTailDropActive(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            updateDropIndicator(null);
            setTailDropActive(false);
          }
        }}
        onDrop={(e) => {
          const payload = parseDragPayload(e);
          updateDropIndicator(null);
          setTailDropActive(false);
          setDraggingTabId(null);
          clearActiveTabDragPayload();
          if (!payload) return;
          e.preventDefault();
          if (payload.fromGroupId === groupId) {
            const last = tabs[tabs.length - 1];
            if (last && last.id !== payload.tabId) {
              reorderTabInGroup(groupId, payload.tabId, last.id, true);
            }
          } else {
            moveTabToGroup(payload.tabId, payload.fromGroupId, groupId);
          }
        }}
        className={cn(
          'flex h-full flex-1 items-center overflow-x-auto',
          tailDropActive && 'bg-accent-soft/25'
        )}
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const isDragging = draggingTabId === tab.id;
          const displayTitle = formatTabDisplayTitle(tab.title, tab.zone, tab.fileExt);
          const showBeforeBar =
            dropIndicator?.tabId === tab.id && dropIndicator.side === 'before';
          const showAfterBar =
            dropIndicator?.tabId === tab.id && dropIndicator.side === 'after';

          return (
            <div
              key={tab.id}
              role="tab"
              draggable
              data-testid={`workbench-tab-${tab.id}`}
              aria-selected={isActive}
              onDragStart={(e) => {
                activeDragPayload = { tabId: tab.id, fromGroupId: groupId };
                setDraggingTabId(tab.id);
                e.dataTransfer.effectAllowed = 'move';
                try {
                  e.dataTransfer.setData(
                    TAB_DRAG_MIME,
                    JSON.stringify({ tabId: tab.id, fromGroupId: groupId })
                  );
                  e.dataTransfer.setData('text/plain', displayTitle);
                } catch {
                  // jsdom fallback
                }
              }}
              onDragEnd={() => {
                setDraggingTabId(null);
                updateDropIndicator(null);
                setTailDropActive(false);
                clearActiveTabDragPayload();
              }}
              onDragOver={(e) => {
                const payload = parseDragPayload(e);
                if (!payload || (payload.tabId === tab.id && payload.fromGroupId === groupId)) {
                  return;
                }
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
                const rect = e.currentTarget.getBoundingClientRect();
                const fromIdx =
                  payload.fromGroupId === groupId
                    ? tabs.findIndex((item) => item.id === payload.tabId)
                    : -1;
                const targetIdx = tabs.findIndex((item) => item.id === tab.id);
                let side: 'before' | 'after';
                if (fromIdx >= 0 && fromIdx === targetIdx - 1) {
                  // Dragging immediately adjacent left tab onto its right neighbor always moves past it
                  side = 'after';
                } else if (fromIdx >= 0 && fromIdx === targetIdx + 1) {
                  // Dragging immediately adjacent right tab onto its left neighbor always moves before it
                  side = 'before';
                } else {
                  side =
                    Number.isFinite(e.clientX) && e.clientX >= rect.left + rect.width / 2
                      ? 'after'
                      : 'before';
                }
                setTailDropActive(false);
                updateDropIndicator({ tabId: tab.id, side });
              }}
              onDrop={(e) => {
                const payload = parseDragPayload(e);
                const rect = e.currentTarget.getBoundingClientRect();
                const computedSide: 'before' | 'after' =
                  dropIndicatorRef.current?.tabId === tab.id
                    ? dropIndicatorRef.current.side
                    : e.clientX >= rect.left + rect.width / 2
                      ? 'after'
                      : 'before';
                updateDropIndicator(null);
                setTailDropActive(false);
                setDraggingTabId(null);
                clearActiveTabDragPayload();
                if (!payload) return;
                e.preventDefault();
                e.stopPropagation();
                const insertAfter = computedSide === 'after';
                if (payload.fromGroupId === groupId) {
                  reorderTabInGroup(groupId, payload.tabId, tab.id, insertAfter);
                } else {
                  moveTabToGroup(payload.tabId, payload.fromGroupId, groupId, tab.id, insertAfter);
                }
              }}
              onClick={() => setActiveTab(tab.id, groupId)}
              onAuxClick={(e) => {
                if (e.button === 1) closeTab(tab.id, groupId);
              }}
              className={cn(
                'group relative flex h-full max-w-[260px] shrink-0 items-center gap-2 border-r border-border/75 px-3 text-[0.875rem] transition-colors cursor-grab active:cursor-grabbing',
                isActive
                  ? 'bg-elevated text-foreground font-medium'
                  : 'text-secondary-foreground hover:bg-muted/75 hover:text-foreground',
                isDragging && 'opacity-45'
              )}
            >
              {isActive && (
                <span
                  className={cn(
                    'absolute inset-x-0 top-0 h-[2.5px] transition-colors',
                    !isSplit || isFocused ? 'bg-accent' : 'bg-border-strong'
                  )}
                  aria-hidden="true"
                />
              )}
              {showBeforeBar && (
                <span
                  data-testid="tab-drop-indicator-before"
                  className="pointer-events-none absolute inset-y-1 left-0 z-20 w-[2.5px] rounded-full bg-accent"
                  aria-hidden="true"
                />
              )}
              {showAfterBar && (
                <span
                  data-testid="tab-drop-indicator-after"
                  className="pointer-events-none absolute inset-y-1 right-0 z-20 w-[2.5px] rounded-full bg-accent"
                  aria-hidden="true"
                />
              )}
              <TabIcon tab={tab} />
              <span className="min-w-0 truncate" title={displayTitle}>
                {displayTitle}
              </span>
              {tab.dirty && (
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-warning"
                  title="有未保存修改 (Ctrl+S)"
                />
              )}
              <button
                type="button"
                aria-label={`${t('common.close')} ${displayTitle}`}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id, groupId);
                }}
                className="ml-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-65 hover:bg-muted hover:text-foreground group-hover:opacity-100 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>

      {showSplitAction && totalTabsCount >= 2 && (
        <div className="flex shrink-0 items-center border-l border-border/75 px-2">
          <button
            type="button"
            data-testid="toggle-split-view-btn"
            onClick={() => toggleSplitView()}
            aria-label={isSplit ? t('tab.closeSplit') : t('tab.openSplit')}
            title={isSplit ? t('tab.closeSplit') : t('tab.openSplit')}
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer',
              isSplit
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
