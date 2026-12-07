import {
  AlertTriangle,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  Pencil,
  Presentation,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { TreeFileNode, TreeFolderNode, TreeNode } from '@/api/types';
import { Checkbox } from '@/components/ui/controls';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/menu';
import { cn, formatTokenCount } from '@/lib/utils';

interface TreeNodeRowProps {
  node: TreeNode;
  depth: number;
  expanded: boolean;
  activeDocumentId: string | null;
  onToggleExpand: (relPath: string) => void;
  onOpenFile: (file: TreeFileNode) => void;
  onToggleScope: (file: TreeFileNode, checked: boolean) => void;
  onReindex: (file: TreeFileNode) => void;
  onCreateNoteInDir: (dirPath: string) => void;
  onCreateFolderInDir: (dirPath: string) => void;
  onRename: (node: TreeNode) => void;
  onDelete: (node: TreeNode) => void;
}

function FileTypeIcon({ ext, zone }: { ext: string; zone: TreeFileNode['zone'] }) {
  if (ext === '.pdf') {
    return <FileText className="h-4 w-4 shrink-0 text-cinnabar" strokeWidth={1.65} aria-hidden="true" />;
  }
  if (ext === '.docx') {
    return <FileText className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.65} aria-hidden="true" />;
  }
  if (ext === '.pptx') {
    return <Presentation className="h-4 w-4 shrink-0 text-warning" strokeWidth={1.65} aria-hidden="true" />;
  }
  if (ext === '.md' || zone === 'notes') {
    return <FileCode2 className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.65} aria-hidden="true" />;
  }
  if (ext === '.json') {
    return <FileJson className="h-4 w-4 shrink-0 text-grounding-hybrid" strokeWidth={1.65} aria-hidden="true" />;
  }
  return <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.65} aria-hidden="true" />;
}

export function TreeNodeRow({
  node,
  depth,
  expanded,
  activeDocumentId,
  onToggleExpand,
  onOpenFile,
  onToggleScope,
  onReindex,
  onCreateNoteInDir,
  onCreateFolderInDir,
  onRename,
  onDelete,
}: TreeNodeRowProps) {
  const paddingLeft = depth * 14 + 10;

  if (node.node_type === 'folder') {
    const folder: TreeFolderNode = node;
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            onClick={() => onToggleExpand(folder.rel_path)}
            style={{ paddingLeft }}
            className="group flex h-[34px] w-full items-center gap-2 rounded-lg px-2 text-left text-[13.5px] text-secondary-foreground hover:bg-muted/80 hover:text-foreground transition-colors cursor-pointer"
          >
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.7} aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.7} aria-hidden="true" />
            )}
            {expanded ? (
              <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.6} aria-hidden="true" />
            ) : (
              <Folder className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.6} aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1 truncate font-medium">{folder.name}</span>
          </button>
        </ContextMenuTrigger>

        <ContextMenuContent>
          {folder.rel_path.startsWith('notes') && (
            <ContextMenuItem onSelect={() => onCreateNoteInDir(folder.rel_path)}>
              <FileCode2 className="h-4 w-4" aria-hidden="true" />
              在此新建 Markdown 笔记
            </ContextMenuItem>
          )}
          <ContextMenuItem onSelect={() => onCreateFolderInDir(folder.rel_path)}>
            <Folder className="h-4 w-4" aria-hidden="true" />
            新建子目录
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onRename(folder)}>
            <Pencil className="h-4 w-4" aria-hidden="true" />
            重命名文件夹
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem destructive onSelect={() => onDelete(folder)}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            移入回收站
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
  }

  const file: TreeFileNode = node;
  const isActive = activeDocumentId === file.id;
  const isSource = file.zone === 'sources';

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          style={{ paddingLeft }}
          onClick={() => onOpenFile(file)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onOpenFile(file);
          }}
          role="treeitem"
          tabIndex={0}
          aria-selected={isActive}
          className={cn(
            'group relative flex h-[34px] w-full items-center gap-2 rounded-lg pr-2.5 text-[13.5px] transition-colors cursor-pointer select-none',
            isActive
              ? 'bg-accent-soft text-accent font-medium'
              : 'text-foreground/92 hover:bg-muted/80'
          )}
        >
          {isActive && (
            <span
              className="absolute left-0.5 top-2 bottom-2 w-[3px] rounded-full bg-accent"
              aria-hidden="true"
            />
          )}

          {isSource ? (
            <span
              onClick={(e) => e.stopPropagation()}
              className="flex shrink-0 items-center"
              title={file.selected_in_scope ? '已纳入 Agent 提问作用域' : '未纳入作用域'}
            >
              <Checkbox
                checked={file.selected_in_scope}
                aria-label={`勾选来源 ${file.name}`}
                onCheckedChange={(v) => onToggleScope(file, Boolean(v))}
              />
            </span>
          ) : (
            <span className="w-4 shrink-0" aria-hidden="true" />
          )}

          <FileTypeIcon ext={file.file_ext} zone={file.zone} />

          <span className="min-w-0 flex-1 truncate" title={file.rel_path}>
            {file.name}
          </span>

          {/* Status & Telemetry Indicators (scanned-page nag badge intentionally removed) */}
          <div className="flex shrink-0 items-center gap-1">
            {file.index_status === 'indexing' && (
              <Loader2
                className="h-3.5 w-3.5 animate-spin text-accent"
                aria-label="解析索引中"
              />
            )}
            {file.index_status === 'failed' && (
              <span title={file.error_message || '文件解析失败'}>
                <AlertTriangle className="h-3.5 w-3.5 text-destructive" aria-label="解析失败" />
              </span>
            )}
            {isSource && file.index_status !== 'failed' && file.index_status !== 'indexing' && (
              <span className="hidden font-mono text-[12px] text-muted-foreground tabular-nums group-hover:inline">
                {formatTokenCount(file.token_count)}
              </span>
            )}
          </div>
        </div>
      </ContextMenuTrigger>

      <ContextMenuContent>
        <ContextMenuItem onSelect={() => onOpenFile(file)}>
          <FileText className="h-4 w-4" aria-hidden="true" />
          在中栏打开
        </ContextMenuItem>
        {isSource && (
          <>
            <ContextMenuItem onSelect={() => onToggleScope(file, !file.selected_in_scope)}>
              <CheckSquare className="h-4 w-4" aria-hidden="true" />
              {file.selected_in_scope ? '移出问答作用域' : '纳入问答作用域'}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => onReindex(file)}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              重新解析索引
            </ContextMenuItem>
          </>
        )}
        <ContextMenuItem onSelect={() => onRename(file)}>
          <Pencil className="h-4 w-4" aria-hidden="true" />
          重命名
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem destructive onSelect={() => onDelete(file)}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          移入回收站
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
