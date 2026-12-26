import { useRef } from 'react';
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
import {
  DEFAULT_NOTEBOOK_ACCENT,
  getNotebookIcon,
  isPresetNotebookCover,
  resolveNotebookCover,
} from '@/views/HomeHub/notebookIcons';
import { isTauriRuntime, openInExplorer } from '@/api/tauriBridge';
import { pushToast } from '@/components/ui/toast';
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
import { useI18n } from '@/i18n';

interface NotebookCardProps {
  notebook: NotebookSummary;
  onOpen: (id: string, meta?: OpenNotebookTransitionMeta) => void;
  onTogglePin: (notebook: NotebookSummary) => void;
  onEdit: (notebook: NotebookSummary) => void;
  onToggleArchive: (notebook: NotebookSummary) => void;
  onDelete: (notebook: NotebookSummary) => void;
}

/**
 * Serene Editorial Scenic-Cover Notebook Card:
 * - Clean symmetric rounded-2xl card without legacy color spine stripes
 * - Soft-veil scenic landscape cover across the top header band so title & icons stay high-contrast
 * - Balanced vertical rhythm with crisp `#` tag pills (up to 6 + overflow badge) and micro-stats footer
 */
export function NotebookCard({
  notebook,
  onOpen,
  onTogglePin,
  onEdit,
  onToggleArchive,
  onDelete,
}: NotebookCardProps) {
  const { t, language } = useI18n();
  const Icon = getNotebookIcon(notebook.icon);
  const cardRef = useRef<HTMLElement | null>(null);
  const isRecentlyReturned = useAppStore((s) => s.recentlyReturnedNotebookId === notebook.id);
  const coverSrc = resolveNotebookCover(notebook.cover_image, notebook.id);
  const isCustomCover = !isPresetNotebookCover(coverSrc);
  const visibleTags = notebook.tags.slice(0, 6);
  const extraTagCount = Math.max(0, notebook.tags.length - visibleTags.length);

  const triggerOpen = () => {
    const rect = cardRef.current?.getBoundingClientRect();
    onOpen(notebook.id, {
      title: notebook.title,
      description: notebook.description,
      accentColor: DEFAULT_NOTEBOOK_ACCENT,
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
        {t('common.open')}
      </Item>
      <Item onSelect={() => onTogglePin(notebook)}>
        {notebook.pinned ? (
          <>
            <PinOff className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
            {t('home.cardUnpin')}
          </>
        ) : (
          <>
            <Pin className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
            {t('home.cardPin')}
          </>
        )}
      </Item>
      <Item onSelect={() => onEdit(notebook)}>
        <Pencil className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        {t('home.cardEdit')}
      </Item>
      <Item
        onSelect={async () => {
          if (!isTauriRuntime()) {
            pushToast('请在桌面客户端中打开所在文件夹', 'info');
            return;
          }
          try {
            const opened = await openInExplorer(notebook.root_path);
            if (!opened) {
              pushToast('未能打开笔记本所在文件夹', 'warning');
            }
          } catch {
            pushToast('未能打开笔记本所在文件夹', 'warning');
          }
        }}
      >
        <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        {t('home.cardOpenFolder')}
      </Item>
      <Sep />
      <Item onSelect={() => onToggleArchive(notebook)}>
        <Archive className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        {notebook.archived ? t('home.cardRestore') : t('home.cardArchive')}
      </Item>
      <Item destructive onSelect={() => onDelete(notebook)}>
        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        {t('home.cardDelete')}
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
          className={cn(
            'group relative flex min-h-[296px] flex-col overflow-hidden rounded-[16px] border border-border bg-elevated shadow-card transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-1 hover:border-border-strong hover:shadow-popover active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer',
            isRecentlyReturned && 'border-accent/45 ring-2 ring-accent/25 shadow-popover'
          )}
        >
          {/* Zone 1: Serene Scenic Cover Header Band (soft high-key veil prevents text occlusion) */}
          <div
            data-testid="notebook-card-cover-header"
            className="relative overflow-hidden border-b border-border/60 px-5 pt-4 pb-4"
          >
            <div
              data-testid="notebook-card-cover-image"
              data-cover-src={coverSrc}
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-0 bg-cover bg-center transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.04]',
                isCustomCover ? 'opacity-65 dark:opacity-38' : 'opacity-85 dark:opacity-45'
              )}
              style={{ backgroundImage: `url("${coverSrc}")` }}
            />
            <div
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-0 bg-gradient-to-b',
                isCustomCover
                  ? 'from-white/52 via-white/64 to-white/88 dark:from-[#161a1f]/58 dark:via-[#161a1f]/74 dark:to-[#161a1f]/92'
                  : 'from-white/36 via-white/52 to-white/86 dark:from-[#161a1f]/52 dark:via-[#161a1f]/68 dark:to-[#161a1f]/90'
              )}
            />

            {/* Top Controls Row: Solid Translucent Icon + Pin & More Menu (no per-card backdrop-blur layer bloat) */}
            <div className="relative z-10 flex items-center justify-between gap-2">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-white/92 text-accent shadow-subtle transition-transform duration-200 group-hover:scale-[1.04] dark:bg-elevated/92">
                <Icon className="h-[18px] w-[18px]" strokeWidth={1.85} aria-hidden="true" />
              </div>

              <div className="flex items-center gap-1">
                {notebook.pinned && (
                  <span
                    title="已置顶"
                    className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-border/70 bg-white/92 text-accent shadow-subtle dark:bg-elevated/92"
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
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/80 text-secondary-foreground transition-colors hover:bg-white hover:text-foreground dark:bg-elevated/80 dark:hover:bg-elevated cursor-pointer"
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
            <h3 className="relative z-10 mt-3.5 line-clamp-2 text-[1.24rem] font-bold leading-[1.35] tracking-tight text-foreground drop-shadow-[0_1px_4px_rgba(255,255,255,0.88)] transition-colors group-hover:text-accent break-words dark:drop-shadow-[0_1px_4px_rgba(0,0,0,0.45)]">
              {notebook.title}
            </h3>
          </div>

          {/* Zone 2: Description & Tags */}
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
                    className="inline-flex max-w-[120px] items-center gap-0.5 truncate rounded-full border border-accent/25 bg-accent-soft/80 px-2.5 py-0.5 text-[0.78rem] font-medium leading-tight text-accent transition-colors"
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
              <span className="inline-flex items-center gap-1" title={t('home.cardSources')}>
                <FileText className="h-3.5 w-3.5 opacity-80" strokeWidth={1.65} aria-hidden="true" />
                <span className="font-medium text-secondary-foreground/90">
                  {notebook.stats.source_count}
                </span>
              </span>
              <span className="inline-flex items-center gap-1" title={t('home.cardNotes')}>
                <FileCode2 className="h-3.5 w-3.5 opacity-80" strokeWidth={1.65} aria-hidden="true" />
                <span className="font-medium text-secondary-foreground/90">
                  {notebook.stats.note_count}
                </span>
              </span>
              <span className="inline-flex items-center gap-1" title={t('home.cardStudio')}>
                <Sparkles className="h-3.5 w-3.5 opacity-80" strokeWidth={1.65} aria-hidden="true" />
                <span className="font-medium text-secondary-foreground/90">
                  {notebook.stats.studio_count}
                </span>
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <span className="tabular-nums">{formatRelativeTime(notebook.updated_at, language)}</span>
              <ArrowUpRight
                className="h-3.5 w-3.5 text-muted-foreground/70 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent"
                strokeWidth={1.85}
                aria-hidden="true"
              />
            </div>
          </div>
        </article>
      </ContextMenuTrigger>

      <ContextMenuContent>{renderMenuItems(ContextMenuItem, ContextMenuSeparator)}</ContextMenuContent>
    </ContextMenu>
  );
}
