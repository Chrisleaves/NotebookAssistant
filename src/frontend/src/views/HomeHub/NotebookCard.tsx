import {
  Archive,
  ExternalLink,
  FileCode2,
  FileText,
  FolderGit2,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { NotebookSummary } from '@/api/types';
import { getNotebookIcon } from '@/views/HomeHub/notebookIcons';
import { openInExplorer } from '@/api/tauriBridge';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/menu';
import { Badge } from '@/components/ui/badge';
import { pushToast } from '@/components/ui/toast';
import { formatRelativeTime } from '@/lib/utils';

interface NotebookCardProps {
  notebook: NotebookSummary;
  onOpen: (id: string) => void;
  onTogglePin: (nb: NotebookSummary) => void;
  onEdit: (nb: NotebookSummary) => void;
  onToggleArchive: (nb: NotebookSummary) => void;
  onDelete: (nb: NotebookSummary) => void;
}

export function NotebookCard({
  notebook,
  onOpen,
  onTogglePin,
  onEdit,
  onToggleArchive,
  onDelete,
}: NotebookCardProps) {
  const Icon = getNotebookIcon(notebook.icon);

  const handleReveal = async () => {
    const ok = await openInExplorer(notebook.root_path);
    if (!ok) {
      pushToast('纯浏览器模式下无法调用资源管理器', 'info', `目录相对路径：${notebook.root_path}`);
    }
  };

  const renderMenuItems = (MenuItem: typeof ContextMenuItem, Sep: typeof ContextMenuSeparator) => (
    <>
      <MenuItem onSelect={() => onOpen(notebook.id)}>
        <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        打开工作台
      </MenuItem>
      <MenuItem onSelect={() => onTogglePin(notebook)}>
        {notebook.pinned ? (
          <PinOff className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        ) : (
          <Pin className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        )}
        {notebook.pinned ? '取消置顶' : '置顶到大厅顶部'}
      </MenuItem>
      <MenuItem onSelect={() => onEdit(notebook)}>
        <Pencil className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        编辑笔记本信息
      </MenuItem>
      <MenuItem onSelect={() => void handleReveal()}>
        <FolderGit2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        定位本地目录
      </MenuItem>
      <Sep />
      <MenuItem onSelect={() => onToggleArchive(notebook)}>
        <Archive className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        {notebook.archived ? '从归档恢复' : '归档此笔记本'}
      </MenuItem>
      <MenuItem destructive onSelect={() => onDelete(notebook)}>
        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        移除笔记本...
      </MenuItem>
    </>
  );

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <article
          onClick={() => onOpen(notebook.id)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpen(notebook.id);
            }
          }}
          tabIndex={0}
          role="button"
          aria-label={`打开笔记本 ${notebook.title}`}
          className="group relative flex flex-col overflow-hidden rounded-lg border border-border bg-elevated transition-all duration-150 hover:border-border-strong hover:shadow-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
        >
          {/* Top Accent Hairline */}
          <div
            className="h-1 w-full shrink-0"
            style={{ backgroundColor: notebook.accent_color || '#2563EB' }}
          />

          <div className="flex flex-1 flex-col p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border/60"
                  style={{
                    backgroundColor: `${notebook.accent_color || '#2563EB'}15`,
                    color: notebook.accent_color || '#2563EB',
                  }}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h3 className="truncate text-sm font-semibold text-foreground group-hover:text-accent transition-colors">
                      {notebook.title}
                    </h3>
                    {notebook.pinned && (
                      <Pin
                        className="h-3 w-3 shrink-0 text-accent"
                        strokeWidth={1.8}
                        aria-label="已置顶"
                      />
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                    <span className="truncate font-mono">{notebook.root_path}</span>
                    {notebook.storage_mode === 'mounted' && (
                      <Badge variant="neutral" className="px-1 py-0 text-[9.5px]">
                        挂载目录
                      </Badge>
                    )}
                  </div>
                </div>
              </div>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`${notebook.title} 更多操作`}
                    onClick={(e) => e.stopPropagation()}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-70 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100 cursor-pointer"
                  >
                    <MoreHorizontal className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                  {renderMenuItems(DropdownMenuItem, DropdownMenuSeparator)}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <p className="mt-2.5 line-clamp-2 min-h-[34px] text-xs leading-relaxed text-secondary-foreground">
              {notebook.description || '暂无简介，点击进入工作台导入资料并整理双链笔记。'}
            </p>

            {/* Tags */}
            <div className="mt-3 flex flex-wrap gap-1 min-h-[20px]">
              {notebook.tags.slice(0, 4).map((tag) => (
                <Badge key={tag} variant="neutral" className="text-[10.5px]">
                  {tag}
                </Badge>
              ))}
            </div>

            {/* Footer Stats */}
            <div className="mt-3.5 flex items-center justify-between border-t border-border/80 pt-2.5 text-[11px] text-muted-foreground">
              <div className="flex items-center gap-3 tabular-nums">
                <span className="inline-flex items-center gap-1" title="原始来源数">
                  <FileText className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                  {notebook.stats.source_count}
                </span>
                <span className="inline-flex items-center gap-1" title="Markdown 笔记数">
                  <FileCode2 className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                  {notebook.stats.note_count}
                </span>
                <span className="inline-flex items-center gap-1" title="Studio 产物数">
                  <Sparkles className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                  {notebook.stats.studio_count}
                </span>
              </div>
              <span className="tabular-nums">{formatRelativeTime(notebook.updated_at)}</span>
            </div>
          </div>
        </article>
      </ContextMenuTrigger>

      <ContextMenuContent>{renderMenuItems(ContextMenuItem, ContextMenuSeparator)}</ContextMenuContent>
    </ContextMenu>
  );
}
