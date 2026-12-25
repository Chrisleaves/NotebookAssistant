import { Fragment, lazy, memo, Suspense, useCallback, useEffect, useRef } from 'react';
import { BookOpen, FileCode2, FileText, Network, Sparkles } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { TreeFileNode } from '@/api/types';
import { useWorkbenchStore, type WorkbenchTab } from '@/stores/useWorkbenchStore';
import { InkMountainBackdrop } from '@/components/InkMotifs';
import { TabBar, usePointerTabDragState } from '@/views/Workbench/CenterCanvasPane/TabBar';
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
const ImagePreviewer = lazy(() =>
  import('@/views/Workbench/CenterCanvasPane/ImagePreviewer').then((m) => ({
    default: m.ImagePreviewer,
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

const IMAGE_FILE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg']);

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

  const ext = (tab.fileExt || '').toLowerCase();
  if (IMAGE_FILE_EXTS.has(ext)) {
    return (
      <ImagePreviewer
        key={tab.relPath || tab.documentId}
        notebookId={notebookId}
        relPath={tab.relPath}
        title={tab.title}
      />
    );
  }
  if (ext === '.pdf') {
    return (
      <PdfCitationViewer
        key={tab.documentId}
        notebookId={notebookId}
        documentId={tab.documentId}
      />
    );
  }
  if (ext === '.md' || tab.zone === 'notes') {
    return (
      <MarkdownEditor
        key={tab.documentId}
        notebookId={notebookId}
        documentId={tab.documentId}
        availableNotes={availableNotes}
      />
    );
  }
  if (ext === '.docx' || ext === '.pptx') {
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
  const { editorGroups, groupWeights, focusedGroupId } = useWorkbenchStore(
    useShallow((s) => ({
      editorGroups: s.editorGroups,
      groupWeights: s.groupWeights,
      focusedGroupId: s.focusedGroupId,
    }))
  );
  const { openGraphTab, setFocusedGroup, resizeGroupPair } = useWorkbenchStore.getState();
  const dragState = usePointerTabDragState();

  const mainRef = useRef<HTMLElement | null>(null);
  const splitDragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      splitDragCleanupRef.current?.();
      splitDragCleanupRef.current = null;
    };
  }, []);

  const startPairResize = useCallback(
    (leftIndex: number, startEvent: React.MouseEvent) => {
      startEvent.preventDefault();
      splitDragCleanupRef.current?.();
      const container = mainRef.current;
      if (!container) return;
      const totalWidth = container.getBoundingClientRect().width;
      if (totalWidth <= 0) return;

      const startX = startEvent.clientX;
      const startWeights = [...useWorkbenchStore.getState().groupWeights];
      const startLeftW = startWeights[leftIndex] ?? 0.5;
      const startRightW = startWeights[leftIndex + 1] ?? 0.5;
      const pairSum = startLeftW + startRightW;

      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (e: MouseEvent) => {
        const deltaRatio = (e.clientX - startX) / totalWidth;
        const nextLeft = startLeftW + deltaRatio;
        const nextRight = pairSum - nextLeft;
        resizeGroupPair(leftIndex, nextLeft, nextRight);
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
    [resizeGroupPair]
  );

  const nonEmptyGroups = editorGroups.filter((g) => g.tabs.length > 0);
  const isSplit = nonEmptyGroups.length > 1;

  if (nonEmptyGroups.length === 0) {
    return (
      <main
        ref={mainRef}
        data-testid="center-empty-state"
        aria-label="文档预览与双链编辑画布"
        className="na-island flex h-full min-w-0 flex-1 flex-col overflow-hidden"
      >
        <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden p-8 text-center">
          <InkMountainBackdrop className="absolute inset-x-0 bottom-0 h-40 w-full opacity-45" />
          <div className="relative z-10 flex flex-col items-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-sidebar text-accent shadow-subtle">
              <BookOpen className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
            </div>
            <h2 className="text-[17.5px] font-semibold tracking-tight text-foreground">
              请选择左侧的来源文档或双链笔记
            </h2>
            <p className="mt-2 max-w-md text-[13.5px] leading-relaxed text-secondary-foreground">
              点击左栏目录中的 PDF、Word、PPT、图片或 Markdown 笔记即可在此打开阅读与编辑，也可以从下方快速开始。
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              {onQuickOpenFirstSource && (
                <button
                  type="button"
                  onClick={onQuickOpenFirstSource}
                  className="inline-flex items-center gap-2 rounded-lg border border-border bg-elevated px-3.5 py-2 text-[13.5px] font-medium text-foreground shadow-subtle hover:bg-muted transition-colors cursor-pointer"
                >
                  <FileText className="h-4 w-4 text-accent" aria-hidden="true" />
                  打开来源文档
                </button>
              )}
              {onQuickOpenFirstNote && (
                <button
                  type="button"
                  onClick={onQuickOpenFirstNote}
                  className="inline-flex items-center gap-2 rounded-lg border border-border bg-elevated px-3.5 py-2 text-[13.5px] font-medium text-foreground shadow-subtle hover:bg-muted transition-colors cursor-pointer"
                >
                  <FileCode2 className="h-4 w-4 text-accent" aria-hidden="true" />
                  打开双链笔记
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
      {nonEmptyGroups.map((group, idx) => {
        const activeTab =
          group.tabs.find((t) => t.id === group.activeTabId) || group.tabs[0];
        if (!activeTab) return null;
        const weight = groupWeights[idx] ?? 1 / nonEmptyGroups.length;
        const isGroupFocused = focusedGroupId === group.id;
        const showSplitRightGhost =
          dragState?.targetGroupId === group.id && dragState?.side === 'split-right';
        const paneTestId =
          idx === 0
            ? 'center-primary-pane'
            : idx === 1
              ? 'center-secondary-pane'
              : `center-pane-${idx}`;

        return (
          <Fragment key={group.id}>
            {idx > 0 && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="调整分屏宽度"
                tabIndex={0}
                onMouseDown={(e) => startPairResize(idx - 1, e)}
                onKeyDown={(e) => {
                  const leftW = groupWeights[idx - 1] ?? 0.5;
                  const rightW = groupWeights[idx] ?? 0.5;
                  if (e.key === 'ArrowLeft') resizeGroupPair(idx - 1, leftW - 0.05, rightW + 0.05);
                  if (e.key === 'ArrowRight') resizeGroupPair(idx - 1, leftW + 0.05, rightW - 0.05);
                }}
                className="na-island-resizer group flex w-[5px] shrink-0 cursor-col-resize items-center justify-center"
              >
                <span className="h-12 w-[2.5px] rounded-full bg-transparent transition-colors group-hover:bg-accent group-focus-visible:bg-accent" />
              </div>
            )}

            <section
              data-testid={paneTestId}
              data-editor-group-pane={group.id}
              onMouseDown={() => setFocusedGroup(group.id)}
              style={{ flexGrow: weight, flexBasis: 0 }}
              className={cn(
                'na-island relative flex h-full min-w-[180px] flex-col overflow-hidden transition-[border-color,box-shadow] duration-150',
                isSplit && isGroupFocused && 'ring-1 ring-accent/35 border-accent/45'
              )}
            >
              <TabBar groupId={group.id} isPrimaryGroup={idx === 0} />
              <div className="min-h-0 flex-1 overflow-hidden">
                <Suspense fallback={<ViewerFallback />}>
                  {renderTabBody(notebookId, activeTab, availableNotes, availableSources)}
                </Suspense>
              </div>

              {showSplitRightGhost && (
                <div className="pointer-events-none absolute inset-y-2 right-2 z-30 flex w-[38%] items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent-soft/50 text-[13px] font-semibold text-accent backdrop-blur-[2px]">
                  松手在右侧新分屏打开
                </div>
              )}
            </section>
          </Fragment>
        );
      })}
    </main>
  );
});
