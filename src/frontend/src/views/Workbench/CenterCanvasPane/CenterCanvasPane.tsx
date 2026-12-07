import { BookOpen, FileCode2, FileText, Network, Sparkles } from 'lucide-react';
import type { TreeFileNode } from '@/api/types';
import { useWorkbenchStore, type WorkbenchTab } from '@/stores/useWorkbenchStore';
import { TabBar } from '@/views/Workbench/CenterCanvasPane/TabBar';
import { GraphView } from '@/views/Workbench/CenterCanvasPane/GraphView';
import { MarkdownEditor } from '@/views/Workbench/CenterCanvasPane/MarkdownEditor';
import { PdfCitationViewer } from '@/views/Workbench/CenterCanvasPane/PdfCitationViewer';
import { OfficePreviewer } from '@/views/Workbench/CenterCanvasPane/OfficePreviewer';
import { ReportCanvas } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/ReportCanvas';
import { DeckSlideEditor } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/DeckSlideEditor';
import { CardsWall } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/CardsWall';
import { MindmapView } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/MindmapView';
import { inferStudioTypeFromPath } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';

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
      />
    );
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 bg-canvas p-8 text-center">
      <Sparkles className="h-6 w-6 text-warning" strokeWidth={1.5} aria-hidden="true" />
      <h3 className="text-sm font-semibold text-foreground">{tab.title}</h3>
      <p className="max-w-sm text-xs text-muted-foreground">
        暂不支持直接预览该文件类型（<code>{tab.relPath}</code>）。
      </p>
    </div>
  );
}

export function CenterCanvasPane({
  notebookId,
  availableNotes,
  availableSources = [],
  onQuickOpenFirstNote,
  onQuickOpenFirstSource,
}: CenterCanvasPaneProps) {
  const { tabs, activeTabId, secondaryTabId, openGraphTab } = useWorkbenchStore();

  const primaryTab = tabs.find((t) => t.id === activeTabId) || null;
  const secondaryTab =
    secondaryTabId && secondaryTabId !== activeTabId
      ? tabs.find((t) => t.id === secondaryTabId) || null
      : null;

  return (
    <main aria-label="文档预览与双链编辑画布" className="flex h-full min-w-0 flex-1 flex-col bg-canvas">
      <TabBar />

      {!primaryTab ? (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-elevated text-accent shadow-subtle">
            <BookOpen className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
          </div>
          <h2 className="text-sm font-semibold text-foreground">中栏文档画布已就绪</h2>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-secondary-foreground">
            从左栏点击任意 PDF / Word / PPT 来源即可预览原文档，或打开 Notes 撰写 Obsidian 风格双链笔记；点击右栏 AI 回答或 Studio 产物中的引用编号 <code className="font-mono text-accent">[1]</code> 将自动在此跳页并脉冲高亮原文定位框。
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {onQuickOpenFirstSource && (
              <button
                type="button"
                onClick={onQuickOpenFirstSource}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5 text-rose-500" aria-hidden="true" />
                预览示例 PDF 来源
              </button>
            )}
            {onQuickOpenFirstNote && (
              <button
                type="button"
                onClick={onQuickOpenFirstNote}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors cursor-pointer"
              >
                <FileCode2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                打开 Markdown 笔记
              </button>
            )}
            <button
              type="button"
              onClick={openGraphTab}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors cursor-pointer"
            >
              <Network className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              打开关系图谱
            </button>
          </div>
        </div>
      ) : secondaryTab ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="h-full w-1/2 min-w-0 border-r border-border">
            {renderTabBody(notebookId, primaryTab, availableNotes, availableSources)}
          </div>
          <div className="h-full w-1/2 min-w-0">
            {renderTabBody(notebookId, secondaryTab, availableNotes, availableSources)}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          {renderTabBody(notebookId, primaryTab, availableNotes, availableSources)}
        </div>
      )}
    </main>
  );
}
