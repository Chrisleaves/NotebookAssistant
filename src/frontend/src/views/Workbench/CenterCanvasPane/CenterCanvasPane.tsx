import { BookOpen, FileCode2, FileText, Sparkles } from 'lucide-react';
import type { TreeFileNode } from '@/api/types';
import { useWorkbenchStore, type WorkbenchTab } from '@/stores/useWorkbenchStore';
import { TabBar } from '@/views/Workbench/CenterCanvasPane/TabBar';
import { MarkdownEditor } from '@/views/Workbench/CenterCanvasPane/MarkdownEditor';
import { PdfCitationViewer } from '@/views/Workbench/CenterCanvasPane/PdfCitationViewer';
import { OfficePreviewer } from '@/views/Workbench/CenterCanvasPane/OfficePreviewer';

interface CenterCanvasPaneProps {
  notebookId: string;
  availableNotes: TreeFileNode[];
  onQuickOpenFirstNote?: () => void;
  onQuickOpenFirstSource?: () => void;
}

function renderTabBody(
  notebookId: string,
  tab: WorkbenchTab,
  availableNotes: TreeFileNode[]
) {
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
        该文件为 Studio 结构化产物（<code>{tab.relPath}</code>），完整可视化画布与交互编辑将于 Phase 2 上线。
      </p>
    </div>
  );
}

export function CenterCanvasPane({
  notebookId,
  availableNotes,
  onQuickOpenFirstNote,
  onQuickOpenFirstSource,
}: CenterCanvasPaneProps) {
  const { tabs, activeTabId, secondaryTabId } = useWorkbenchStore();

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
            从左栏点击任意 PDF / Word / PPT 来源即可预览原文档，或打开 Notes 撰写 Obsidian 风格双链笔记；点击右栏 AI 回答中的引用编号 <code className="font-mono text-accent">[1]</code> 将自动在此跳页并脉冲高亮原文定位框。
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
          </div>
        </div>
      ) : secondaryTab ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="h-full w-1/2 min-w-0 border-r border-border">
            {renderTabBody(notebookId, primaryTab, availableNotes)}
          </div>
          <div className="h-full w-1/2 min-w-0">
            {renderTabBody(notebookId, secondaryTab, availableNotes)}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          {renderTabBody(notebookId, primaryTab, availableNotes)}
        </div>
      )}
    </main>
  );
}
