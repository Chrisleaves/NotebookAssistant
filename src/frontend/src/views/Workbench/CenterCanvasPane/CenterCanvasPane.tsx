import { lazy, memo, Suspense } from 'react';
import { BookOpen, FileCode2, FileText, Network, Sparkles } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { TreeFileNode } from '@/api/types';
import { useWorkbenchStore, type WorkbenchTab } from '@/stores/useWorkbenchStore';
import { InkMountainBackdrop } from '@/components/InkMotifs';
import { TabBar } from '@/views/Workbench/CenterCanvasPane/TabBar';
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
    return <PdfCitationViewer key={tab.documentId} notebookId={notebookId} documentId={tab.documentId} />;
  }
  if (tab.fileExt === '.md' || tab.zone === 'notes') {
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
    <div className="flex h-full flex-col items-center justify-center gap-2.5 bg-canvas p-8 text-center">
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
  const { tabs, activeTabId, secondaryTabId } = useWorkbenchStore(
    useShallow((s) => ({
      tabs: s.tabs,
      activeTabId: s.activeTabId,
      secondaryTabId: s.secondaryTabId,
    }))
  );
  const openGraphTab = useWorkbenchStore.getState().openGraphTab;

  const primaryTab = tabs.find((t) => t.id === activeTabId) || null;
  const secondaryTab =
    secondaryTabId && secondaryTabId !== activeTabId
      ? tabs.find((t) => t.id === secondaryTabId) || null
      : null;

  return (
    <main aria-label="文档预览与双链编辑画布" className="flex h-full min-w-0 flex-1 flex-col bg-canvas">
      <TabBar />

      {!primaryTab ? (
        <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden p-8 text-center ink-paper-backdrop">
          <InkMountainBackdrop className="absolute inset-x-0 bottom-0 h-44 w-full opacity-60" />
          <div className="relative z-10 flex flex-col items-center">
            <div className="mb-4 flex items-center gap-2.5">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-elevated text-accent shadow-card">
                <BookOpen className="h-5 w-5" strokeWidth={1.55} aria-hidden="true" />
              </div>
            </div>
            <h2 className="text-[18px] font-semibold tracking-wide text-foreground">工作台画布已就绪</h2>
            <p className="mt-2 max-w-md text-[14px] leading-relaxed text-secondary-foreground">
              从左栏点击任意 PDF / Word / PPT 来源即可预览原文档，或打开 Notes 撰写双链笔记；点击右栏 AI 回答中的页码出处 <code className="font-mono text-accent">[1]</code> 将平滑翻阅至对应页面。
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
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div
            data-testid="center-primary-pane"
            className={cn(
              'h-full min-w-0',
              secondaryTab ? 'w-1/2 border-r border-border' : 'w-full'
            )}
          >
            <Suspense fallback={<ViewerFallback />}>
              {renderTabBody(notebookId, primaryTab, availableNotes, availableSources)}
            </Suspense>
          </div>
          {secondaryTab && (
            <div data-testid="center-secondary-pane" className="h-full w-1/2 min-w-0">
              <Suspense fallback={<ViewerFallback />}>
                {renderTabBody(notebookId, secondaryTab, availableNotes, availableSources)}
              </Suspense>
            </div>
          )}
        </div>
      )}
    </main>
  );
});
