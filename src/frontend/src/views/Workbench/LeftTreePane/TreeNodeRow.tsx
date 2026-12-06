import {
  AlertTriangle,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Eye,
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
  onRequestVision: (file: TreeFileNode) => void;
  onReindex: (file: TreeFileNode) => void;
  onCreateNoteInDir: (dirPath: string) => void;
  onCreateFolderInDir: (dirPath: string) => void;
  onRename: (node: TreeNode) => void;
  onDelete: (node: TreeNode) => void;
}

function FileTypeIcon({ ext, zone }: { ext: string; zone: TreeFileNode['zone'] }) {
  if (ext === '.pdf') {
    return <FileText className="h-3.5 w-3.5 shrink-0 text-rose-500" strokeWidth={1.6} aria-hidden="true" />;
  }
  if (ext === '.docx') {
    return <FileText className="h-3.5 w-3.5 shrink-0 text-blue-500" strokeWidth={1.6} aria-hidden="true" />;
  }
  if (ext === '.pptx') {
    return <Presentation className="h-3.5 w-3.5 shrink-0 text-amber-500" strokeWidth={1.6} aria-hidden="true" />;
  }
  if (ext === '.md' || zone === 'notes') {
    return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.6} aria-hidden="true" />;
  }
  if (ext === '.json') {
    return <FileJson className="h-3.5 w-3.5 shrink-0 text-violet-500" strokeWidth={1.6} aria-hidden="true" />;
  }
  return <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.6} aria-hidden="true" />;
}

export function TreeNodeRow({
  node,
  depth,
  expanded,
  activeDocumentId,
  onToggleExpand,
  onOpenFile,
  onToggleScope,
  onRequestVision,
  onReindex,
  onCreateNoteInDir,
  onCreateFolderInDir,
  onRename,
  onDelete,
}: TreeNodeRowProps) {
  const paddingLeft = depth * 14 + 8;

  if (node.node_type === 'folder') {
    const folder: TreeFolderNode = node;
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            onClick={() => onToggleExpand(folder.rel_path)}
            style={{ paddingLeft }}
            className="group flex h-7 w-full items-center gap-1.5 rounded px-2 text-left text-xs text-secondary-foreground hover:bg-muted/80 hover:text-foreground transition-colors cursor-pointer"
          >
            {expanded ? (
              <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" strokeWidth={1.6} aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" strokeWidth={1.6} aria-hidden="true" />
            )}
            {expanded ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.6} aria-hidden="true" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.6} aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1 truncate font-medium">{folder.name}</span>
          </button>
        </ContextMenuTrigger>

        <ContextMenuContent>
          {folder.rel_path.startsWith('notes') && (
            <ContextMenuItem onSelect={() => onCreateNoteInDir(folder.rel_path)}>
              <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              在此新建 Markdown 笔记
            </ContextMenuItem>
          )}
          <ContextMenuItem onSelect={() => onCreateFolderInDir(folder.rel_path)}>
            <Folder className="h-3.5 w-3.5" aria-hidden="true" />
            新建子目录
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onRename(folder)}>
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            重命名文件夹
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem destructive onSelect={() => onDelete(folder)}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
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
            'group flex h-7 w-full items-center gap-1.5 rounded pr-2 text-xs transition-colors cursor-pointer select-none',
            isActive
              ? 'bg-accent-soft text-accent font-medium'
              : 'text-foreground/90 hover:bg-muted/80'
          )}
        >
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
            <span className="w-3.5 shrink-0" aria-hidden="true" />
          )}

          <FileTypeIcon ext={file.file_ext} zone={file.zone} />

          <span className="min-w-0 flex-1 truncate" title={file.rel_path}>
            {file.name}
          </span>

          {/* Status & Telemetry Indicators */}
          <div className="flex shrink-0 items-center gap-1">
            {file.index_status === 'indexing' && (
              <Loader2
                className="h-3 w-3 animate-spin text-accent"
                aria-label="解析索引中"
              />
            )}
            {file.index_status === 'needs_vision' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestVision(file);
                }}
                title={`检测到 ${file.scanned_pages.length} 页扫描内容，点击启用视觉识别`}
                aria-label={`为 ${file.name} 启用视觉识别`}
                className="inline-flex items-center gap-0.5 rounded border border-warning-border bg-warning-bg px-1 py-0.5 text-[10px] font-medium text-warning hover:opacity-85 cursor-pointer"
              >
                <Eye className="h-2.5 w-2.5" aria-hidden="true" />
                {file.scanned_pages.length}页
              </button>
            )}
            {file.index_status === 'failed' && (
              <span title={file.error_message || '文件解析失败'}>
                <AlertTriangle className="h-3.5 w-3.5 text-destructive" aria-label="解析失败" />
              </span>
            )}
            {isSource && file.index_status === 'ready' && (
              <span className="hidden font-mono text-[10px] text-muted-foreground tabular-nums group-hover:inline">
                {formatTokenCount(file.token_count)}
              </span>
            )}
          </div>
        </div>
      </ContextMenuTrigger>

      <ContextMenuContent>
        <ContextMenuItem onSelect={() => onOpenFile(file)}>
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
          在中栏打开
        </ContextMenuItem>
        {isSource && (
          <>
            <ContextMenuItem onSelect={() => onToggleScope(file, !file.selected_in_scope)}>
              <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
              {file.selected_in_scope ? '移出问答作用域' : '纳入问答作用域'}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => onReindex(file)}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              重新解析索引
            </ContextMenuItem>
            {file.scanned_pages.length > 0 && (
              <ContextMenuItem onSelect={() => onRequestVision(file)}>
                <Eye className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
                视觉兜底识别扫描页 ({file.scanned_pages.length})
              </ContextMenuItem>
            )}
          </>
        )}
        <ContextMenuItem onSelect={() => onRename(file)}>
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          重命名
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem destructive onSelect={() => onDelete(file)}>
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          移入回收站
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
