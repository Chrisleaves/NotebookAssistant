import {
  Columns2,
  FileCode2,
  FileJson,
  FileText,
  GitBranch,
  Layers,
  Network,
  Presentation,
  X,
} from 'lucide-react';
import { useWorkbenchStore, type WorkbenchTab } from '@/stores/useWorkbenchStore';
import { inferStudioTypeFromPath } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { cn } from '@/lib/utils';

function TabIcon({ tab }: { tab: WorkbenchTab }) {
  if (tab.kind === 'graph' || tab.id === '__graph__') {
    return <Network className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.6} aria-hidden="true" />;
  }
  if (tab.zone === 'studio' || tab.studioType) {
    const kind = tab.studioType || inferStudioTypeFromPath(tab.relPath, tab.fileExt);
    if (kind === 'deck') {
      return <Presentation className="h-3.5 w-3.5 shrink-0 text-amber-500" strokeWidth={1.6} aria-hidden="true" />;
    }
    if (kind === 'cards') {
      return <Layers className="h-3.5 w-3.5 shrink-0 text-emerald-500" strokeWidth={1.6} aria-hidden="true" />;
    }
    if (kind === 'mindmap') {
      return <GitBranch className="h-3.5 w-3.5 shrink-0 text-violet-500" strokeWidth={1.6} aria-hidden="true" />;
    }
    if (kind === 'report') {
      return <FileText className="h-3.5 w-3.5 shrink-0 text-blue-500" strokeWidth={1.6} aria-hidden="true" />;
    }
  }
  if (tab.fileExt === '.pdf') {
    return <FileText className="h-3.5 w-3.5 shrink-0 text-rose-500" strokeWidth={1.6} aria-hidden="true" />;
  }
  if (tab.fileExt === '.docx') {
    return <FileText className="h-3.5 w-3.5 shrink-0 text-blue-500" strokeWidth={1.6} aria-hidden="true" />;
  }
  if (tab.fileExt === '.pptx') {
    return <Presentation className="h-3.5 w-3.5 shrink-0 text-amber-500" strokeWidth={1.6} aria-hidden="true" />;
  }
  if (tab.fileExt === '.json') {
    return <FileJson className="h-3.5 w-3.5 shrink-0 text-violet-500" strokeWidth={1.6} aria-hidden="true" />;
  }
  return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.6} aria-hidden="true" />;
}

export function TabBar() {
  const { tabs, activeTabId, secondaryTabId, setActiveTab, closeTab, toggleSplitView } =
    useWorkbenchStore();

  if (tabs.length === 0) return null;

  return (
    <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-sidebar/80 select-none">
      <div
        role="tablist"
        aria-label="已打开的文档标签"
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
                'group relative flex h-full max-w-[200px] shrink-0 items-center gap-1.5 border-r border-border px-2.5 text-xs transition-colors cursor-pointer',
                isActive
                  ? 'bg-elevated text-foreground font-medium'
                  : isSecondary
                    ? 'bg-elevated/50 text-foreground/85'
                    : 'text-secondary-foreground hover:bg-muted/70 hover:text-foreground'
              )}
            >
              {isActive && (
                <span className="absolute inset-x-0 top-0 h-[2px] bg-accent" aria-hidden="true" />
              )}
              <TabIcon tab={tab} />
              <span className="min-w-0 truncate" title={tab.relPath}>
                {tab.title}
              </span>
              {tab.dirty && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning"
                  title="有未保存修改 (Ctrl+S)"
                />
              )}
              <button
                type="button"
                aria-label={`关闭标签 ${tab.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
                className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground opacity-60 hover:bg-muted hover:text-foreground group-hover:opacity-100 cursor-pointer"
              >
                <X className="h-3 w-3" strokeWidth={1.7} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>

      {tabs.length >= 2 && (
        <div className="flex shrink-0 items-center border-l border-border px-1.5">
          <button
            type="button"
            onClick={() => toggleSplitView()}
            aria-label={secondaryTabId ? '关闭左右分屏' : '开启中栏左右分屏对照'}
            title={secondaryTabId ? '关闭左右分屏' : '开启中栏左右分屏对照'}
            className={cn(
              'flex h-6 w-6 items-center justify-center rounded transition-colors cursor-pointer',
              secondaryTabId
                ? 'bg-accent-soft text-accent'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            <Columns2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
