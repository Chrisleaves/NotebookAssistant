import { useId, useRef, type CSSProperties } from 'react';
import {
  Archive,
  ArrowUpRight,
  ExternalLink,
  FileCode2,
  FileText,
  FolderGit2,
  Hash,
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
import { cn, formatRelativeTime } from '@/lib/utils';

interface NotebookCardProps {
  notebook: NotebookSummary;
  onOpen: (id: string, meta?: OpenNotebookTransitionMeta) => void;
  onTogglePin: (notebook: NotebookSummary) => void;
  onEdit: (notebook: NotebookSummary) => void;
  onToggleArchive: (notebook: NotebookSummary) => void;
  onDelete: (notebook: NotebookSummary) => void;
}

/**
 * Modern Minimalist Editorial Book-Cover Card (ui-ux-pro-max: Minimalism & Swiss Style).
 * Harmonizes 1:1 with the HomeHub Hero's pure-white + soft cobalt-blue & warm-cream aesthetic:
 * - Refined hardcover book silhouette (subtle accent left spine + crisp inner crease)
 * - Atmospheric soft-gradient cover header band echoing the Hero mist wave
 * - Modular typographic hierarchy (bold title > comfortable body > crisp micro-stats footer)
 * - Balanced vertical rhythm with clean non-truncating `#` tag pills (up to 6) and zero hollow voids
 */
export function NotebookCard({
  notebook,
  onOpen,
  onTogglePin,
  onEdit,
  onToggleArchive,
  onDelete,
}: NotebookCardProps) {
  const Icon = getNotebookIcon(notebook.icon);
  const cardRef = useRef<HTMLElement | null>(null);
  const uid = useId().replace(/:/g, '');
  const isRecentlyReturned = useAppStore((s) => s.recentlyReturnedNotebookId === notebook.id);
  const accentColor = notebook.accent_color || '#3B7DDD';
  const visibleTags = notebook.tags.slice(0, 6);
  const extraTagCount = Math.max(0, notebook.tags.length - visibleTags.length);
  const waveGradId = `nb-cover-wave-${uid}`;

  const triggerOpen = () => {
    const rect = cardRef.current?.getBoundingClientRect();
    onOpen(notebook.id, {
      title: notebook.title,
      description: notebook.description,
      accentColor,
      icon: notebook.icon,
      originRect:
        rect && rect.width > 0 && rect.height > 0
          ? {
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
            }
          : null,
    });
  };

  const renderMenuItems = (
    Item: typeof DropdownMenuItem | typeof ContextMenuItem,
    Sep: typeof DropdownMenuSeparator | typeof ContextMenuSeparator
  ) => (
    <>
      <Item onSelect={() => triggerOpen()}>
        <FolderGit2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        进入工作台
      </Item>
      <Item onSelect={() => onTogglePin(notebook)}>
        {notebook.pinned ? (
          <>
            <PinOff className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
            取消置顶
          </>
        ) : (
          <>
            <Pin className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
            置顶到大厅顶部
          </>
        )}
      </Item>
      <Item onSelect={() => onEdit(notebook)}>
        <Pencil className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        编辑元信息与标签
      </Item>
      <Item onSelect={() => void openInExplorer(notebook.root_path)}>
        <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        在资源管理器中打开
      </Item>
      <Sep />
      <Item onSelect={() => onToggleArchive(notebook)}>
        <Archive className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        {notebook.archived ? '取消归档' : '归档此笔记本'}
      </Item>
      <Item destructive onSelect={() => onDelete(notebook)}>
        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        删除笔记本...
      </Item>
    </>
  );

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <article
          ref={cardRef}
          onClick={triggerOpen}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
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
          style={{ '--nb-accent': accentColor } as CSSProperties}
          className={cn(
            'group relative flex min-h-[292px] flex-row overflow-hidden rounded-l-[7px] rounded-r-[18px] border border-border bg-elevated shadow-card transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-1 hover:border-border-strong hover:shadow-popover active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer',
            isRecentlyReturned && 'border-accent/45 ring-2 ring-accent/25 shadow-popover'
          )}
        >
          {/* Left Hardcover Book Spine + Subtle Binding Crease */}
          <div
            aria-hidden="true"
            className="relative w-[6px] shrink-0 transition-all duration-200 group-hover:w-[7px]"
            style={{
              background: `linear-gradient(180deg, ${accentColor} 0%, ${accentColor}cc 100%)`,
            }}
          />
          <div
            aria-hidden="true"
            className="w-px shrink-0 bg-border/70"
          />

          {/* Main Book Cover Column */}
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Zone 1: Atmospheric Cover Header Band (Echoes Hero's soft blue-cream wave) */}
            <div
              className="relative overflow-hidden border-b border-border/60 px-5 pt-4 pb-4"
              style={{
                background: `linear-gradient(135deg, ${accentColor}18 0%, hsl(var(--surface-elevated)) 64%, var(--gradient-cream) 100%)`,
              }}
            >
              {/* Whisper-soft geometric wave echoing HomeHub Hero */}
              <svg
                viewBox="0 0 280 76"
                fill="none"
                preserveAspectRatio="none"
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-14 w-full opacity-80"
              >
                <defs>
                  <linearGradient id={waveGradId} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor={accentColor} stopOpacity="0.14" />
                    <stop offset="100%" stopColor={accentColor} stopOpacity="0.01" />
                  </linearGradient>
                </defs>
                <path
                  d="M0 54 Q 95 22, 185 42 T 280 28 L 280 76 L 0 76 Z"
                  fill={`url(#${waveGradId})`}
                />
              </svg>

              {/* Top Controls Row: Compact Icon + Pin & More Menu */}
              <div className="relative z-10 flex items-center justify-between gap-2">
                <div className="nb-accent-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border shadow-subtle transition-transform duration-200 group-hover:scale-[1.04]">
                  <Icon className="h-[18px] w-[18px]" strokeWidth={1.85} aria-hidden="true" />
                </div>

                <div className="flex items-center gap-1">
                  {notebook.pinned && (
                    <span
                      title="已置顶"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-elevated/85 border border-border/70 text-accent shadow-subtle"
                    >
                      <Pin className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                    </span>
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={`${notebook.title} 更多操作`}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-80 transition-colors hover:bg-elevated/90 hover:text-foreground group-hover:opacity-100 cursor-pointer"
                      >
                        <MoreHorizontal className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                      {renderMenuItems(DropdownMenuItem, DropdownMenuSeparator)}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>

              {/* Prominent Editorial Book Title */}
              <h3 className="relative z-10 mt-3.5 line-clamp-2 text-[1.24rem] font-bold leading-[1.35] tracking-tight text-foreground group-hover:text-accent transition-colors break-words">
                {notebook.title}
              </h3>
            </div>

            {/* Zone 2: Description & Tags (Clean Swiss spacing, zero hollow void) */}
            <div className="flex min-w-0 flex-1 flex-col px-5 pt-4 pb-3.5">
              <p className="line-clamp-3 text-[0.94rem] leading-[1.68] text-secondary-foreground">
                {notebook.description || '点击打开工作台，导入 PDF / PPT / Word 资料并沉淀双链笔记。'}
              </p>

              <div className="flex-1 min-h-[12px]" />

              {/* Zone 3: Crisp Non-Truncating Tag Pills (up to 6) */}
              {visibleTags.length > 0 && (
                <div
                  data-testid="notebook-card-tags"
                  className="mt-3.5 flex flex-wrap items-center gap-1.5"
                >
                  {visibleTags.map((tag) => (
                    <span
                      key={tag}
                      className="nb-accent-chip inline-flex max-w-[120px] items-center gap-0.5 truncate rounded-full border px-2.5 py-0.5 text-[0.78rem] font-medium leading-tight transition-colors"
                      title={tag}
                    >
                      <Hash className="h-2.5 w-2.5 shrink-0 opacity-75" strokeWidth={2} aria-hidden="true" />
                      <span className="truncate">{tag}</span>
                    </span>
                  ))}
                  {extraTagCount > 0 && (
                    <span
                      data-testid="notebook-card-tags-overflow"
                      className="inline-flex items-center rounded-full border border-border bg-muted/70 px-2 py-0.5 font-mono text-[0.75rem] font-medium leading-tight text-secondary-foreground tabular-nums"
                      title={`其余 ${extraTagCount} 个标签：${notebook.tags.slice(6).join('、')}`}
                    >
                      +{extraTagCount}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Zone 4: Structured Micro-Stats Footer */}
            <div className="flex items-center justify-between gap-2 border-t border-border/70 bg-sidebar/65 px-5 py-2.5 text-[0.82rem] text-muted-foreground">
              <div className="flex items-center gap-3 tabular-nums">
                <span className="inline-flex items-center gap-1" title="原始来源数">
                  <FileText className="h-3.5 w-3.5 opacity-80" strokeWidth={1.65} aria-hidden="true" />
                  <span className="font-medium text-secondary-foreground/90">
                    {notebook.stats.source_count}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1" title="Markdown 笔记数">
                  <FileCode2 className="h-3.5 w-3.5 opacity-80" strokeWidth={1.65} aria-hidden="true" />
                  <span className="font-medium text-secondary-foreground/90">
                    {notebook.stats.note_count}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1" title="Studio 产物数">
                  <Sparkles className="h-3.5 w-3.5 opacity-80" strokeWidth={1.65} aria-hidden="true" />
                  <span className="font-medium text-secondary-foreground/90">
                    {notebook.stats.studio_count}
                  </span>
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <span className="tabular-nums">{formatRelativeTime(notebook.updated_at)}</span>
                <ArrowUpRight
                  className="h-3.5 w-3.5 text-muted-foreground/70 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent"
                  strokeWidth={1.85}
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>
        </article>
      </ContextMenuTrigger>

      <ContextMenuContent>{renderMenuItems(ContextMenuItem, ContextMenuSeparator)}</ContextMenuContent>
    </ContextMenu>
  );
}
