import { lazy, memo, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, FileCode2, FileText, Network, Sparkles } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { TreeFileNode } from '@/api/types';
import { useWorkbenchStore, type WorkbenchTab } from '@/stores/useWorkbenchStore';
import { InkMountainBackdrop } from '@/components/InkMotifs';
import {
  clearActiveTabDragPayload,
  getActiveTabDragPayload,
  TabBar,
} from '@/views/Workbench/CenterCanvasPane/TabBar';
import { inferStudioTypeFromPath } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { cn } from '@/lib/utils';

const GraphView = lazy(() =>
  import('@/views/Workbench/CenterCanvasPane/GraphView').then((m) => ({ default: m.GraphView }))
);
const MarkdownEditor = lazy(() =>
  import('@/views/Workbench/CenterCanvasPane/MarkdownEditor').then((m) => ({
    default: m.MarkdownEditor,
  }))
);
const PdfCitationViewer = lazy(() =>
  import('@/views/Workbench/CenterCanvasPane/PdfCitationViewer').then((m) => ({
    default: m.PdfCitationViewer,
  }))
);
const OfficePreviewer = lazy(() =>
  import('@/views/Workbench/CenterCanvasPane/OfficePreviewer').then((m) => ({
    default: m.OfficePreviewer,
  }))
);
const ReportCanvas = lazy(() =>
  import('@/views/Workbench/CenterCanvasPane/StudioCanvas/ReportCanvas').then((m) => ({
    default: m.ReportCanvas,
  }))
);
const DeckSlideEditor = lazy(() =>
  import('@/views/Workbench/CenterCanvasPane/StudioCanvas/DeckSlideEditor').then((m) => ({
    default: m.DeckSlideEditor,
  }))
);
const CardsWall = lazy(() =>
  import('@/views/Workbench/CenterCanvasPane/StudioCanvas/CardsWall').then((m) => ({
    default: m.CardsWall,
  }))
);
const MindmapView = lazy(() =>
  import('@/views/Workbench/CenterCanvasPane/StudioCanvas/MindmapView').then((m) => ({
    default: m.MindmapView,
  }))
);

function ViewerFallback() {
  return (
    <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
      正在加载画布...
    </div>
  );
}

interface CenterCanvasPaneProps {
  notebookId: string;
  availableNotes: TreeFileNode[];
  availableSources?: TreeFileNode[];
  onQuickOpenFirstNote?: () => void;
  onQuickOpenFirstSource?: () => void;
}

function renderTabBody(
  notebookId: string,
  tab: WorkbenchTab,
  availableNotes: TreeFileNode[],
  availableSources: TreeFileNode[]
) {
  if (tab.kind === 'graph' || tab.id === '__graph__') {
    return <GraphView key={tab.id} notebookId={notebookId} />;
  }

  // Studio canvases take priority over raw .md / .json editors
  if (tab.zone === 'studio' || tab.studioType) {
    const studioKind = tab.studioType || inferStudioTypeFromPath(tab.relPath, tab.fileExt);
    if (studioKind === 'report') {
      return (
        <ReportCanvas
          key={tab.id}
          notebookId={notebookId}
          tabId={tab.id}
          artifactId={tab.artifactId}
          relPath={tab.relPath}
          availableSources={availableSources}
        />
      );
    }
    if (studioKind === 'deck') {
      return (
        <DeckSlideEditor
          key={tab.id}
          notebookId={notebookId}
          tabId={tab.id}
          artifactId={tab.artifactId}
          relPath={tab.relPath}
        />
      );
    }
    if (studioKind === 'cards') {
      return (
        <CardsWall
          key={tab.id}
          notebookId={notebookId}
          tabId={tab.id}
          artifactId={tab.artifactId}
          relPath={tab.relPath}
        />
      );
    }
    if (studioKind === 'mindmap') {
      return (
        <MindmapView
          key={tab.id}
          notebookId={notebookId}
          tabId={tab.id}
          artifactId={tab.artifactId}
          relPath={tab.relPath}
        />
      );
    }
  }

  if (tab.fileExt === '.pdf') {
    return (
      <PdfCitationViewer
        key={tab.documentId}
        notebookId={notebookId}
        documentId={tab.documentId}
      />
    );
  }
  if (tab.fileExt === '.md' || (tab.zone === 'notes' && tab.fileExt !== '.pdf')) {
    return (
      <MarkdownEditor
        key={tab.documentId}
        notebookId={notebookId}
        documentId={tab.documentId}
        availableNotes={availableNotes}
      />
    );
  }
  if (tab.fileExt === '.docx' || tab.fileExt === '.pptx') {
    return (
      <OfficePreviewer
        key={tab.documentId}
        notebookId={notebookId}
        documentId={tab.documentId}
        fileExt={tab.fileExt}
        relPath={tab.relPath}
      />
    );
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2.5 bg-elevated p-8 text-center">
      <Sparkles className="h-7 w-7 text-warning" strokeWidth={1.5} aria-hidden="true" />
      <h3 className="text-[16px] font-semibold text-foreground">{tab.title}</h3>
      <p className="max-w-sm text-[13.5px] text-muted-foreground">
        暂不支持直接预览该文件类型（<code>{tab.relPath}</code>）。
      </p>
    </div>
  );
}

export const CenterCanvasPane = memo(function CenterCanvasPane({
  notebookId,
  availableNotes,
  availableSources = [],
  onQuickOpenFirstNote,
  onQuickOpenFirstSource,
}: CenterCanvasPaneProps) {
  const { editorGroups, focusedGroupId, splitRatio } = useWorkbenchStore(
    useShallow((s) => ({
      editorGroups: s.editorGroups,
      focusedGroupId: s.focusedGroupId,
      splitRatio: s.splitRatio,
    }))
  );
  const { openGraphTab, setFocusedGroup, setSplitRatio, splitTabToRight, moveTabToGroup } =
    useWorkbenchStore.getState();

  const mainRef = useRef<HTMLElement | null>(null);
  const splitDragCleanupRef = useRef<(() => void) | null>(null);
  const [rightEdgeDropHot, setRightEdgeDropHot] = useState(false);

  useEffect(() => {
    return () => {
      splitDragCleanupRef.current?.();
      splitDragCleanupRef.current = null;
    };
  }, []);

  const startSplitResize = useCallback(
    (startEvent: React.MouseEvent) => {
      startEvent.preventDefault();
      splitDragCleanupRef.current?.();
      const container = mainRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;

      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (e: MouseEvent) => {
        const nextRatio = (e.clientX - rect.left) / rect.width;
        setSplitRatio(nextRatio);
      };
      const cleanup = () => {
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', cleanup);
        if (splitDragCleanupRef.current === cleanup) {
          splitDragCleanupRef.current = null;
        }
      };

      splitDragCleanupRef.current = cleanup;
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', cleanup);
    },
    [setSplitRatio]
  );

  const primaryGroup = editorGroups[0];
  const secondaryGroup = editorGroups.length > 1 ? editorGroups[1] : null;
  const primaryTab =
    primaryGroup?.tabs.find((t) => t.id === primaryGroup.activeTabId) ||
    primaryGroup?.tabs[0] ||
    null;
  const secondaryTab =
    secondaryGroup?.tabs.find((t) => t.id === secondaryGroup.activeTabId) ||
    secondaryGroup?.tabs[0] ||
    null;
  const isSplit = Boolean(secondaryGroup && secondaryTab);

  if (!primaryTab) {
    return (
      <main
        ref={mainRef}
        aria-label="文档预览与双链编辑画布"
        className="na-island flex h-full min-w-0 flex-1 flex-col overflow-hidden"
      >
        <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden p-8 text-center ink-paper-backdrop">
          <InkMountainBackdrop className="absolute inset-x-0 bottom-0 h-44 w-full opacity-60" />
          <div className="relative z-10 flex flex-col items-center">
            <div className="mb-4 flex items-center gap-2.5">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-elevated text-accent shadow-card">
                <BookOpen className="h-5 w-5" strokeWidth={1.55} aria-hidden="true" />
              </div>
            </div>
            <h2 className="text-[18px] font-semibold tracking-wide text-foreground">
              工作台画布已就绪
            </h2>
            <p className="mt-2 max-w-md text-[14px] leading-relaxed text-secondary-foreground">
              从左栏点击任意 PDF / Word / PPT 来源即可预览原文档，或打开 Notes 撰写双链笔记；点击右栏 AI 回答中的页码出处{' '}
              <code className="font-mono text-accent">[1]</code> 将平滑翻阅至对应页面。
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              {onQuickOpenFirstSource && (
                <button
                  type="button"
                  onClick={onQuickOpenFirstSource}
                  className="inline-flex items-center gap-2 rounded-lg border border-border bg-elevated px-3.5 py-2 text-[13.5px] font-medium text-foreground shadow-subtle hover:bg-muted transition-colors cursor-pointer"
                >
                  <FileText className="h-4 w-4 text-accent" aria-hidden="true" />
                  预览原始来源
                </button>
              )}
              {onQuickOpenFirstNote && (
                <button
                  type="button"
                  onClick={onQuickOpenFirstNote}
                  className="inline-flex items-center gap-2 rounded-lg border border-border bg-elevated px-3.5 py-2 text-[13.5px] font-medium text-foreground shadow-subtle hover:bg-muted transition-colors cursor-pointer"
                >
                  <FileCode2 className="h-4 w-4 text-accent" aria-hidden="true" />
                  打开 Markdown 笔记
                </button>
              )}
              <button
                type="button"
                onClick={openGraphTab}
                className="inline-flex items-center gap-2 rounded-lg border border-border bg-elevated px-3.5 py-2 text-[13.5px] font-medium text-foreground shadow-subtle hover:bg-muted transition-colors cursor-pointer"
              >
                <Network className="h-4 w-4 text-accent" aria-hidden="true" />
                打开关系图谱
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main
      ref={mainRef}
      aria-label="文档预览与双链编辑画布"
      className="relative flex h-full min-w-0 flex-1 overflow-hidden"
    >
      {/* Primary (Left / Full) Independent Editor Group Island — keeps stable DOM depth across split toggles */}
      <section
        data-testid="center-primary-pane"
        onMouseDown={() => setFocusedGroup('group-0')}
        style={isSplit ? { width: `calc(${splitRatio * 100}% - 5px)` } : undefined}
        onDragOver={(e) => {
          const drag = getActiveTabDragPayload();
          if (!drag) return;
          // Allow dragging a tab onto the right edge of single-pane canvas to open right split directly
          if (!isSplit && primaryGroup.tabs.length >= 2) {
            const rect = e.currentTarget.getBoundingClientRect();
            if (e.clientX > rect.right - Math.min(180, rect.width * 0.28)) {
              e.preventDefault();
              setRightEdgeDropHot(true);
            } else {
              setRightEdgeDropHot(false);
            }
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setRightEdgeDropHot(false);
          }
        }}
        onDrop={(e) => {
          const drag = getActiveTabDragPayload();
          if (rightEdgeDropHot && drag && !isSplit) {
            e.preventDefault();
            setRightEdgeDropHot(false);
            clearActiveTabDragPayload();
            splitTabToRight(drag.tabId, drag.fromGroupId);
          } else {
            setRightEdgeDropHot(false);
          }
        }}
        className={cn(
          'na-island relative flex h-full min-w-0 flex-col overflow-hidden transition-[border-color,box-shadow] duration-150',
          isSplit ? 'shrink-0' : 'flex-1',
          isSplit && focusedGroupId === 'group-0' && 'ring-1 ring-accent/35 border-accent/45'
        )}
      >
        <TabBar groupId="group-0" showSplitAction />
        <div className="min-h-0 flex-1 overflow-hidden">
          <Suspense fallback={<ViewerFallback />}>
            {renderTabBody(notebookId, primaryTab, availableNotes, availableSources)}
          </Suspense>
        </div>

        {rightEdgeDropHot && !isSplit && (
          <div className="pointer-events-none absolute inset-y-2 right-2 z-30 flex w-[42%] items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent-soft/45 text-[13.5px] font-semibold text-accent backdrop-blur-[2px]">
            松手在右侧分屏打开
          </div>
        )}
      </section>

      {/* VSCode-style Independent Secondary Split Island + Draggable Gap Handle */}
      {isSplit && secondaryTab && (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="调整中栏左右分屏宽度"
            tabIndex={0}
            onMouseDown={startSplitResize}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') setSplitRatio(splitRatio - 0.05);
              if (e.key === 'ArrowRight') setSplitRatio(splitRatio + 0.05);
            }}
            className="na-island-resizer group flex w-[10px] shrink-0 cursor-col-resize items-center justify-center"
          >
            <span className="h-12 w-[3px] rounded-full bg-transparent transition-colors group-hover:bg-accent group-focus-visible:bg-accent" />
          </div>

          <section
            data-testid="center-secondary-pane"
            onMouseDown={() => setFocusedGroup('group-1')}
            onDragOver={(e) => {
              const drag = getActiveTabDragPayload();
              if (drag && drag.fromGroupId !== 'group-1') {
                e.preventDefault();
              }
            }}
            onDrop={(e) => {
              const drag = getActiveTabDragPayload();
              if (drag && drag.fromGroupId !== 'group-1') {
                e.preventDefault();
                clearActiveTabDragPayload();
                moveTabToGroup(drag.tabId, drag.fromGroupId, 'group-1');
              }
            }}
            className={cn(
              'na-island flex h-full min-w-0 flex-1 flex-col overflow-hidden transition-[border-color,box-shadow] duration-150',
              focusedGroupId === 'group-1' && 'ring-1 ring-accent/35 border-accent/45'
            )}
          >
            <TabBar groupId="group-1" showSplitAction={false} />
            <div className="min-h-0 flex-1 overflow-hidden">
              <Suspense fallback={<ViewerFallback />}>
                {renderTabBody(notebookId, secondaryTab, availableNotes, availableSources)}
              </Suspense>
            </div>
          </section>
        </>
      )}
    </main>
  );
});
