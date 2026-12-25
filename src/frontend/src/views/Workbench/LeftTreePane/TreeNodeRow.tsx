import { memo } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileDown,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { TreeFileNode, TreeFolderNode, TreeNode } from '@/api/types';
import { FileTypeBadgeIcon } from '@/components/FileTypeBadgeIcon';
import { inferStudioTypeFromPath } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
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
  onExportNotePdf?: (file: TreeFileNode) => void;
  onRevealInExplorer?: (node: TreeNode) => void;
  onRename: (node: TreeNode) => void;
  onDelete: (node: TreeNode) => void;
  batchDeleteMode?: boolean;
  batchChecked?: boolean;
  onToggleBatchSelect?: (node: TreeNode, checked: boolean) => void;
}

function FileTypeIcon({ file }: { file: TreeFileNode }) {
  const studioType =
    file.zone === 'studio' ? inferStudioTypeFromPath(file.rel_path, file.file_ext) : null;
  return (
    <FileTypeBadgeIcon
      ext={file.file_ext}
      name={file.name}
      zone={file.zone}
      studioType={studioType}
      className="h-[1.5rem] w-[1.5rem]"
    />
  );
}

export const TreeNodeRow = memo(function TreeNodeRow({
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
  onExportNotePdf,
  onRevealInExplorer,
  onRename,
  onDelete,
  batchDeleteMode = false,
  batchChecked = false,
  onToggleBatchSelect,
}: TreeNodeRowProps) {
  const paddingLeft = depth * 14 + 10;

  if (node.node_type === 'folder') {
    const folder: TreeFolderNode = node;
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            role="treeitem"
            tabIndex={0}
            aria-expanded={expanded}
            onClick={() => onToggleExpand(folder.rel_path)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onToggleExpand(folder.rel_path);
            }}
            style={{ paddingLeft }}
            className={cn(
              'group flex h-[var(--tree-row-height)] w-full items-center gap-2 rounded-lg px-2 text-left text-[0.9rem] transition-colors cursor-pointer select-none',
              batchDeleteMode && batchChecked
                ? 'bg-destructive/10 text-destructive font-medium'
                : 'text-secondary-foreground hover:bg-muted/80 hover:text-foreground'
            )}
          >
            {batchDeleteMode && (
              <span
                onClick={(e) => e.stopPropagation()}
                className="flex shrink-0 items-center"
                title={batchChecked ? '取消选中删除' : '勾选移入回收站'}
              >
                <Checkbox
                  checked={batchChecked}
                  aria-label={`选择删除 ${folder.name}`}
                  className="data-[state=checked]:border-destructive data-[state=checked]:bg-destructive"
                  onCheckedChange={(v) => onToggleBatchSelect?.(folder, Boolean(v))}
                />
              </span>
            )}
            {expanded ? (
              <ChevronDown
                className="h-4 w-4 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            ) : (
              <ChevronRight
                className="h-4 w-4 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            )}
            {expanded ? (
              <FolderOpen
                className="h-[1.15rem] w-[1.15rem] shrink-0 text-muted-foreground"
                strokeWidth={1.65}
                aria-hidden="true"
              />
            ) : (
              <Folder
                className="h-[1.15rem] w-[1.15rem] shrink-0 text-muted-foreground"
                strokeWidth={1.65}
                aria-hidden="true"
              />
            )}
            <span className="min-w-0 flex-1 truncate font-medium">{folder.name}</span>
          </div>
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
          <ContextMenuItem onSelect={() => onRevealInExplorer?.(folder)}>
            <FolderOpen className="h-4 w-4" aria-hidden="true" />
            在文件夹中显示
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
  const isMarkdownNote = file.zone === 'notes' && file.file_ext.toLowerCase() === '.md';
  const displayName = isMarkdownNote ? file.name.replace(/\.md$/i, '') : file.name;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          style={{ paddingLeft }}
          onClick={() => {
            if (batchDeleteMode) {
              onToggleBatchSelect?.(file, !batchChecked);
            } else {
              onOpenFile(file);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              if (batchDeleteMode) {
                onToggleBatchSelect?.(file, !batchChecked);
              } else {
                onOpenFile(file);
              }
            }
          }}
          role="treeitem"
          tabIndex={0}
          aria-selected={batchDeleteMode ? batchChecked : isActive}
          className={cn(
            'group relative flex h-[var(--tree-row-height)] w-full items-center gap-2 rounded-lg pr-2.5 text-[0.9rem] transition-colors cursor-pointer select-none',
            batchDeleteMode
              ? batchChecked
                ? 'bg-destructive/10 text-destructive font-medium'
                : 'text-foreground/90 hover:bg-muted/80'
              : isActive
                ? 'bg-accent-soft text-accent font-medium'
                : 'text-foreground/90 hover:bg-muted/80'
          )}
        >
          {!batchDeleteMode && isActive && (
            <span
              className="absolute left-0.5 top-2 bottom-2 w-[3px] rounded-full bg-accent"
              aria-hidden="true"
            />
          )}

          {batchDeleteMode ? (
            <span
              onClick={(e) => e.stopPropagation()}
              className="flex shrink-0 items-center"
              title={batchChecked ? '取消选中删除' : '勾选移入回收站'}
            >
              <Checkbox
                checked={batchChecked}
                aria-label={`选择删除 ${displayName}`}
                className="data-[state=checked]:border-destructive data-[state=checked]:bg-destructive"
                onCheckedChange={(v) => onToggleBatchSelect?.(file, Boolean(v))}
              />
            </span>
          ) : isSource ? (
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

          <FileTypeIcon file={file} />

          <span className="min-w-0 flex-1 truncate" title={displayName}>
            {displayName}
          </span>

          {/* Status & Telemetry Indicators */}
          <div className="flex shrink-0 items-center gap-1">
            {file.index_status === 'indexing' && (
              <span
                data-testid="tree-node-indexing-badge"
                className="inline-flex items-center gap-1 rounded-md bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-accent"
                title={
                  file.file_ext === '.pptx'
                    ? '正在解析并渲染幻灯片预览...'
                    : '正在解析索引...'
                }
              >
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                <span>{file.file_ext === '.pptx' ? '渲染中' : '解析中'}</span>
              </span>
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
        {isMarkdownNote && (
          <ContextMenuItem onSelect={() => onExportNotePdf?.(file)}>
            <FileDown className="h-4 w-4" aria-hidden="true" />
            导出为 PDF
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={() => onRevealInExplorer?.(file)}>
          <FolderOpen className="h-4 w-4" aria-hidden="true" />
          在文件夹中显示
        </ContextMenuItem>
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
});
