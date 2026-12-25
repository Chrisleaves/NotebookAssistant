import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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

// ============================================================================
// Pointer-Event Tab Drag Coordinator (works 100% inside Tauri 2.0 WebView2 where
// OS file-drop handler intercepts native HTML5 draggable/dragstart events!)
// ============================================================================

export interface ActivePointerTabDrag {
  tabId: string;
  fromGroupId: string;
  title: string;
  clientX: number;
  clientY: number;
  targetGroupId: string | null;
  targetTabId: string | null;
  side: 'before' | 'after' | 'tail' | 'split-right' | null;
}

type DragListener = (drag: ActivePointerTabDrag | null) => void;
const dragListeners = new Set<DragListener>();
let currentPointerDrag: ActivePointerTabDrag | null = null;

function notifyPointerDrag(next: ActivePointerTabDrag | null) {
  currentPointerDrag = next;
  for (const fn of dragListeners) fn(next);
}

function subscribePointerDrag(fn: DragListener): () => void {
  dragListeners.add(fn);
  return () => {
    dragListeners.delete(fn);
  };
}

function hitTestTabDrop(
  clientX: number,
  clientY: number,
  fromTabId: string,
  fromGroupId: string
): Pick<ActivePointerTabDrag, 'targetGroupId' | 'targetTabId' | 'side'> {
  if (typeof document === 'undefined') {
    return { targetGroupId: null, targetTabId: null, side: null };
  }

  // 1. Check all rendered tab elements across ALL editor groups
  const tabEls = Array.from(document.querySelectorAll<HTMLElement>('[data-workbench-tab-id]'));
  for (const el of tabEls) {
    const rect = el.getBoundingClientRect();
    if (
      rect.width > 0 &&
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top - 10 &&
      clientY <= rect.bottom + 14
    ) {
      const targetTabId = el.dataset.workbenchTabId || null;
      const targetGroupId = el.dataset.workbenchGroupId || null;
      if (!targetTabId || !targetGroupId) continue;
      if (targetTabId === fromTabId && targetGroupId === fromGroupId) {
        return { targetGroupId: null, targetTabId: null, side: null };
      }

      const store = useWorkbenchStore.getState();
      const grp = store.editorGroups.find((g) => g.id === targetGroupId);
      const fromIdx =
        targetGroupId === fromGroupId && grp
          ? grp.tabs.findIndex((t) => t.id === fromTabId)
          : -1;
      const toIdx = grp ? grp.tabs.findIndex((t) => t.id === targetTabId) : -1;

      let side: 'before' | 'after';
      if (fromIdx >= 0 && fromIdx === toIdx - 1) {
        side = 'after';
      } else if (fromIdx >= 0 && fromIdx === toIdx + 1) {
        side = 'before';
      } else {
        side = clientX >= rect.left + rect.width / 2 ? 'after' : 'before';
      }
      return { targetGroupId, targetTabId, side };
    }
  }

  // 2. Check empty tail space of any TabBar
  const barEls = Array.from(document.querySelectorAll<HTMLElement>('[data-tabbar-group-id]'));
  for (const bar of barEls) {
    const rect = bar.getBoundingClientRect();
    if (
      rect.width > 0 &&
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top - 8 &&
      clientY <= rect.bottom + 12
    ) {
      const targetGroupId = bar.dataset.tabbarGroupId || null;
      if (targetGroupId) {
        return { targetGroupId, targetTabId: null, side: 'tail' };
      }
    }
  }

  // 3. Check editor pane body: dragging onto right 26% of a pane with >=2 tabs splits right;
  // dragging onto another split pane's body moves tab into that pane
  const paneEls = Array.from(document.querySelectorAll<HTMLElement>('[data-editor-group-pane]'));
  for (const pane of paneEls) {
    const rect = pane.getBoundingClientRect();
    if (
      rect.width > 0 &&
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      const targetGroupId = pane.dataset.editorGroupPane || null;
      if (!targetGroupId) continue;
      if (targetGroupId !== fromGroupId) {
        return { targetGroupId, targetTabId: null, side: 'tail' };
      }
      const grp = useWorkbenchStore.getState().editorGroups.find((g) => g.id === fromGroupId);
      if (grp && grp.tabs.length >= 2 && clientX >= rect.right - Math.min(180, rect.width * 0.26)) {
        return { targetGroupId: fromGroupId, targetTabId: null, side: 'split-right' };
      }
    }
  }

  return { targetGroupId: null, targetTabId: null, side: null };
}

export function usePointerTabDragState(): ActivePointerTabDrag | null {
  const [drag, setDrag] = useState<ActivePointerTabDrag | null>(currentPointerDrag);
  useEffect(() => subscribePointerDrag(setDrag), []);
  return drag;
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
  isPrimaryGroup?: boolean;
}

export function TabBar({ groupId = 'group-0', isPrimaryGroup = false }: TabBarProps) {
  const { t } = useI18n();
  const { group, isSplit, isFocused } = useWorkbenchStore(
    useShallow((s) => {
      const grp = s.editorGroups.find((g) => g.id === groupId) ?? s.editorGroups[0];
      return {
        group: grp,
        isSplit: s.editorGroups.length > 1,
        isFocused: s.focusedGroupId === (grp?.id ?? groupId),
      };
    })
  );
  const {
    setActiveTab,
    closeTab,
    splitGroup,
    reorderTabInGroup,
    moveTabToGroup,
    setFocusedGroup,
  } = useWorkbenchStore.getState();

  const dragState = usePointerTabDragState();
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const pointerCleanupRef = useRef<(() => void) | null>(null);

  const tabs = group?.tabs ?? [];
  const activeTabId = group?.activeTabId ?? null;

  useEffect(() => {
    return () => {
      pointerCleanupRef.current?.();
      pointerCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const list = tabListRef.current;
    if (!list || !activeTabId) return;
    const activeEl = list.querySelector<HTMLElement>('[aria-selected="true"]');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }, [activeTabId, tabs.length]);

  if (tabs.length === 0) return null;

  const startTabMouseGesture = (
    downEvent: React.MouseEvent<HTMLDivElement>,
    tab: WorkbenchTab,
    displayTitle: string
  ) => {
    if (downEvent.button !== 0) return;
    if ((downEvent.target as HTMLElement | null)?.closest?.('button')) return;

    pointerCleanupRef.current?.();
    const startX = downEvent.clientX;
    const startY = downEvent.clientY;
    let isDragging = false;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!isDragging) {
        if (Math.hypot(dx, dy) < 5) return;
        isDragging = true;
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'grabbing';
      }

      const hit = hitTestTabDrop(moveEvent.clientX, moveEvent.clientY, tab.id, groupId);
      notifyPointerDrag({
        tabId: tab.id,
        fromGroupId: groupId,
        title: displayTitle,
        clientX: moveEvent.clientX,
        clientY: moveEvent.clientY,
        ...hit,
      });
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onCancel);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      if (pointerCleanupRef.current === cleanup) {
        pointerCleanupRef.current = null;
      }
    };

    const onCancel = () => {
      cleanup();
      if (isDragging) notifyPointerDrag(null);
    };

    const onMouseUp = (upEvent: MouseEvent) => {
      cleanup();
      if (!isDragging) {
        setActiveTab(tab.id, groupId);
        return;
      }

      const finalHit = hitTestTabDrop(upEvent.clientX, upEvent.clientY, tab.id, groupId);
      const effectiveHit =
        finalHit.targetGroupId || finalHit.side
          ? finalHit
          : currentPointerDrag
            ? {
                targetGroupId: currentPointerDrag.targetGroupId,
                targetTabId: currentPointerDrag.targetTabId,
                side: currentPointerDrag.side,
              }
            : finalHit;

      notifyPointerDrag(null);

      if (!effectiveHit.targetGroupId || !effectiveHit.side) return;
      if (effectiveHit.side === 'split-right') {
        splitGroup(groupId, tab.id);
        return;
      }
      if (effectiveHit.side === 'tail') {
        if (effectiveHit.targetGroupId === groupId) {
          const curGroup = useWorkbenchStore
            .getState()
            .editorGroups.find((g) => g.id === groupId);
          const last = curGroup?.tabs[curGroup.tabs.length - 1];
          if (last && last.id !== tab.id) {
            reorderTabInGroup(groupId, tab.id, last.id, true);
          }
        } else {
          moveTabToGroup(tab.id, groupId, effectiveHit.targetGroupId);
        }
        return;
      }
      if (effectiveHit.targetTabId) {
        const insertAfter = effectiveHit.side === 'after';
        if (effectiveHit.targetGroupId === groupId) {
          reorderTabInGroup(groupId, tab.id, effectiveHit.targetTabId, insertAfter);
        } else {
          moveTabToGroup(
            tab.id,
            groupId,
            effectiveHit.targetGroupId,
            effectiveHit.targetTabId,
            insertAfter
          );
        }
      }
    };

    pointerCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('blur', onCancel);
  };

  const isTailHot =
    dragState !== null && dragState.targetGroupId === groupId && dragState.side === 'tail';

  return (
    <div
      data-testid={`tabbar-${groupId}`}
      data-tabbar-group-id={groupId}
      onMouseDown={() => setFocusedGroup(groupId)}
      className={cn(
        'flex h-[var(--tabbar-height)] shrink-0 items-center justify-between border-b border-border bg-sidebar/75 select-none transition-colors',
        isSplit && isFocused && 'bg-sidebar'
      )}
    >
      <div
        ref={tabListRef}
        role="tablist"
        aria-label={t('tab.openTabsLabel')}
        className={cn(
          'flex h-full flex-1 items-center overflow-x-auto',
          isTailHot && 'bg-accent-soft/30'
        )}
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const isBeingDragged =
            dragState?.tabId === tab.id && dragState?.fromGroupId === groupId;
          const displayTitle = formatTabDisplayTitle(tab.title, tab.zone, tab.fileExt);
          const showBeforeBar =
            dragState?.targetGroupId === groupId &&
            dragState?.targetTabId === tab.id &&
            dragState?.side === 'before';
          const showAfterBar =
            dragState?.targetGroupId === groupId &&
            dragState?.targetTabId === tab.id &&
            dragState?.side === 'after';

          return (
            <div
              key={tab.id}
              role="tab"
              draggable={false}
              data-testid={`workbench-tab-${tab.id}`}
              data-workbench-tab-id={tab.id}
              data-workbench-group-id={groupId}
              aria-selected={isActive}
              onMouseDown={(e) => startTabMouseGesture(e, tab, displayTitle)}
              onClick={() => setActiveTab(tab.id, groupId)}
              onAuxClick={(e) => {
                if (e.button === 1) closeTab(tab.id, groupId);
              }}
              className={cn(
                'group relative flex h-full max-w-[260px] shrink-0 items-center gap-2 border-r border-border/75 px-3 text-[0.875rem] transition-colors cursor-grab active:cursor-grabbing',
                isActive
                  ? 'bg-elevated text-foreground font-medium'
                  : 'text-secondary-foreground hover:bg-muted/75 hover:text-foreground',
                isBeingDragged && 'opacity-40'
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
                onMouseDown={(e) => e.stopPropagation()}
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

      {/* Every window with >= 2 tabs can split further into a new window; closing a split happens only by closing its tabs */}
      {tabs.length >= 2 && (
        <div className="flex shrink-0 items-center border-l border-border/75 px-1.5">
          <button
            type="button"
            data-testid={isPrimaryGroup ? 'toggle-split-view-btn' : `split-group-btn-${groupId}`}
            onClick={() => splitGroup(groupId)}
            aria-label={t('tab.openSplit')}
            title={t('tab.openSplit')}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
          >
            <Columns2 className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Floating drag ghost pill (rendered once by the source group during active pointer drag) */}
      {dragState &&
        dragState.fromGroupId === groupId &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-testid="tab-drag-ghost"
            style={{
              left: dragState.clientX + 12,
              top: dragState.clientY + 12,
            }}
            className="pointer-events-none fixed z-[80] inline-flex max-w-[220px] items-center gap-1.5 rounded-lg border border-accent/60 bg-elevated px-3 py-1.5 text-[12.5px] font-medium text-foreground shadow-popover"
          >
            <span className="truncate">{dragState.title}</span>
          </div>,
          document.body
        )}
    </div>
  );
}
