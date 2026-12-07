import { useRef } from 'react';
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
import { useAppStore, type OpenNotebookTransitionMeta } from '@/stores/useAppStore';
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
import { cn, formatRelativeTime } from '@/lib/utils';

interface NotebookCardProps {
  notebook: NotebookSummary;
  onOpen: (id: string, meta?: OpenNotebookTransitionMeta) => void;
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
  const cardRef = useRef<HTMLElement | null>(null);
  const isRecentlyReturned = useAppStore(
    (s) => s.recentlyReturnedNotebookId === notebook.id
  );
  const Icon = getNotebookIcon(notebook.icon);

  const triggerOpen = () => {
    const domRect = cardRef.current?.getBoundingClientRect();
    onOpen(notebook.id, {
      title: notebook.title,
      description: notebook.description,
      accentColor: notebook.accent_color || '#285973',
      icon: notebook.icon,
      originRect:
        domRect && domRect.width > 0 && domRect.height > 0
          ? {
              top: domRect.top,
              left: domRect.left,
              width: domRect.width,
              height: domRect.height,
            }
          : null,
    });
  };

  const handleReveal = async () => {
    const ok = await openInExplorer(notebook.root_path);
    if (!ok) {
      pushToast('纯浏览器模式下无法调用资源管理器', 'info', `目录相对路径：${notebook.root_path}`);
    }
  };

  const renderMenuItems = (MenuItem: typeof ContextMenuItem, Sep: typeof ContextMenuSeparator) => (
    <>
      <MenuItem onSelect={triggerOpen}>
        <ExternalLink className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
        打开工作台
      </MenuItem>
      <MenuItem onSelect={() => onTogglePin(notebook)}>
        {notebook.pinned ? (
          <PinOff className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
        ) : (
          <Pin className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
        )}
        {notebook.pinned ? '取消置顶' : '置顶到大厅顶部'}
      </MenuItem>
      <MenuItem onSelect={() => onEdit(notebook)}>
        <Pencil className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
        编辑笔记本信息
      </MenuItem>
      <MenuItem onSelect={() => void handleReveal()}>
        <FolderGit2 className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
        定位本地目录
      </MenuItem>
      <Sep />
      <MenuItem onSelect={() => onToggleArchive(notebook)}>
        <Archive className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
        {notebook.archived ? '从归档恢复' : '归档此笔记本'}
      </MenuItem>
      <MenuItem destructive onSelect={() => onDelete(notebook)}>
        <Trash2 className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
        移除笔记本...
      </MenuItem>
    </>
  );

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <article
          ref={cardRef}
          onClick={triggerOpen}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              triggerOpen();
            }
          }}
          tabIndex={0}
          role="button"
          data-testid={`notebook-card-${notebook.id}`}
          data-recently-returned={isRecentlyReturned ? 'true' : undefined}
          aria-label={`打开笔记本 ${notebook.title}`}
          className={cn(
            'group relative flex flex-col overflow-hidden rounded-2xl border border-border bg-elevated shadow-card transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-border-strong hover:shadow-popover active:scale-[0.988] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer',
            isRecentlyReturned && 'border-accent/45 ring-2 ring-accent/25 shadow-popover'
          )}
        >
          {/* Top Ink Accent Hairline */}
          <div
            className="h-1 w-full shrink-0"
            style={{ backgroundColor: notebook.accent_color || '#285973' }}
          />

          <div className="flex flex-1 flex-col p-5">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border/60"
                  style={{
                    backgroundColor: `${notebook.accent_color || '#285973'}18`,
                    color: notebook.accent_color || '#285973',
                  }}
                >
                  <Icon className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h3 className="truncate text-[16px] font-semibold text-foreground group-hover:text-accent transition-colors">
                      {notebook.title}
                    </h3>
                    {notebook.pinned && (
                      <Pin
                        className="h-3.5 w-3.5 shrink-0 text-cinnabar"
                        strokeWidth={1.85}
                        aria-label="已置顶"
                      />
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
                    <span className="truncate font-mono">{notebook.root_path}</span>
                    {notebook.storage_mode === 'mounted' && (
                      <Badge variant="neutral" className="px-1.5 py-0">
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
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-75 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100 cursor-pointer"
                  >
                    <MoreHorizontal className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                  {renderMenuItems(DropdownMenuItem, DropdownMenuSeparator)}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <p className="mt-3 line-clamp-2 min-h-[42px] text-[13.5px] leading-relaxed text-secondary-foreground">
              {notebook.description || '暂无简介，点击展开书案导入资料并整理双链笔记。'}
            </p>

            {/* Tags */}
            <div className="mt-3.5 flex flex-wrap gap-1.5 min-h-[24px]">
              {notebook.tags.slice(0, 4).map((tag) => (
                <Badge key={tag} variant="neutral">
                  {tag}
                </Badge>
              ))}
            </div>

            {/* Footer Stats */}
            <div className="mt-4 flex items-center justify-between border-t border-border/80 pt-3 text-[12.5px] text-muted-foreground">
              <div className="flex items-center gap-3.5 tabular-nums">
                <span className="inline-flex items-center gap-1" title="原始来源数">
                  <FileText className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                  {notebook.stats.source_count}
                </span>
                <span className="inline-flex items-center gap-1" title="Markdown 笔记数">
                  <FileCode2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                  {notebook.stats.note_count}
                </span>
                <span className="inline-flex items-center gap-1" title="Studio 产物数">
                  <Sparkles className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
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
