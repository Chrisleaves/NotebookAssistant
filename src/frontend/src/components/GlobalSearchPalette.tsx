import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { BookOpen, Loader2, Search, X } from 'lucide-react';
import { globalSearch } from '@/api/endpoints/notebooks';
import type { GlobalSearchItem } from '@/api/types';
import { useAppStore } from '@/stores/useAppStore';
import { useChatStore } from '@/stores/useChatStore';
import { useScopeStore } from '@/stores/useScopeStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { FileTypeBadgeIcon } from '@/components/FileTypeBadgeIcon';
import { inferStudioTypeFromPath } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { Badge } from '@/components/ui/badge';
import { cn, getExtension } from '@/lib/utils';

interface InlineGlobalSearchProps {
  placeholder?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Inline top-bar search input with an anchored live dropdown of matching documents/notes directly below.
 * Focuses automatically on click or global Ctrl+K shortcut without popping a separate center modal.
 */
export function InlineGlobalSearch({
  placeholder = '跨 Notebook 全局检索文档、笔记与原文片段...',
  compact = false,
  className,
}: InlineGlobalSearchProps) {
  const { searchOpen, activeNotebookId } = useAppStore(
    useShallow((s) => ({
      searchOpen: s.searchOpen,
      activeNotebookId: s.activeNotebookId,
    }))
  );
  const { setSearchOpen, openNotebook, setPendingOpenDoc } = useAppStore.getState();
  const { openDocumentTab, jumpToCitation, resetForNotebook } = useWorkbenchStore.getState();
  const resetChatForNotebook = useChatStore.getState().resetForNotebook;
  const resetScopeForNotebook = useScopeStore.getState().reset;
  const resetStudioForNotebook = useStudioStore.getState().resetForNotebook;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [debounced, setDebounced] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(keyword), 160);
    return () => window.clearTimeout(timer);
  }, [keyword]);

  useEffect(() => {
    if (open) {
      setSelectedIdx(0);
    }
  }, [open, debounced]);

  // Respond to global Ctrl+K trigger when this bar is visibly mounted
  useEffect(() => {
    if (!searchOpen) return;
    const el = inputRef.current;
    if (el && el.offsetParent !== null) {
      setOpen(true);
      el.focus();
      el.select();
      setSearchOpen(false);
    }
  }, [searchOpen, setSearchOpen]);

  // Close anchored dropdown on click outside or Escape key anywhere
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        inputRef.current?.blur();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const searchQuery = useQuery({
    queryKey: ['global-search', debounced],
    queryFn: ({ signal }) => globalSearch(debounced, 24, signal),
    enabled: open,
    gcTime: 15_000,
  });

  const items = searchQuery.data?.items ?? [];

  useEffect(() => {
    if (!open || items.length === 0) return;
    const el = itemRefs.current[selectedIdx];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [open, selectedIdx, items.length]);

  const handleSelect = (item: GlobalSearchItem) => {
    const fileExt = getExtension(item.title) || '.md';
    const inferredStudioType =
      item.zone === 'studio' ? inferStudioTypeFromPath(item.rel_path, fileExt) ?? undefined : undefined;
    if (activeNotebookId !== item.notebook_id) {
      if (!useAppStore.getState().transitionHostMounted) {
        resetForNotebook();
        resetChatForNotebook();
        resetScopeForNotebook();
        resetStudioForNotebook();
      }
      setPendingOpenDoc({
        notebookId: item.notebook_id,
        documentId: item.document_id,
        title: item.title,
        zone: item.zone,
        fileExt,
        relPath: item.rel_path,
        pageNo: item.page_no ?? null,
      });
      openNotebook(item.notebook_id, { title: item.notebook_title });
    } else {
      openDocumentTab({
        documentId: item.document_id,
        title: item.title,
        zone: item.zone,
        fileExt,
        relPath: item.rel_path,
        studioType: inferredStudioType,
      });
      if (item.page_no && item.page_no > 0) {
        jumpToCitation({
          index: 1,
          unit_id: item.document_id,
          document_id: item.document_id,
          document_name: item.title,
          anchor_code: `P${item.page_no}`,
          page_no: item.page_no,
          bbox: null,
          excerpt: item.snippet || '',
        });
      }
    }
    setOpen(false);
    setKeyword('');
    inputRef.current?.blur();
  };

  return (
    <div ref={containerRef} className={cn('relative min-w-0', className)}>
      <div
        className={cn(
          'flex w-full items-center gap-2 border bg-elevated transition-all',
          compact ? 'h-8 rounded-lg px-2.5' : 'h-9 rounded-xl px-3.5',
          open
            ? 'border-accent ring-2 ring-accent/15 shadow-subtle'
            : 'border-border hover:border-border-strong'
        )}
      >
        <Search
          className={cn(
            'shrink-0 transition-colors',
            compact ? 'h-3.5 w-3.5' : 'h-4 w-4',
            open ? 'text-accent' : 'text-muted-foreground'
          )}
          strokeWidth={1.65}
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-label="全局检索文档与笔记"
          data-testid="global-search-input"
          value={keyword}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setKeyword(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              setOpen(false);
              inputRef.current?.blur();
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setSelectedIdx((i) => Math.min(Math.max(0, items.length - 1), i + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSelectedIdx((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter' && open && items[selectedIdx]) {
              e.preventDefault();
              handleSelect(items[selectedIdx]);
            }
          }}
          placeholder={placeholder}
          className={cn(
            'min-w-0 flex-1 bg-transparent text-foreground placeholder:text-muted-foreground outline-none',
            compact ? 'text-[0.84rem]' : 'text-[0.9rem]'
          )}
        />
        {keyword ? (
          <button
            type="button"
            aria-label="清空搜索"
            onClick={() => {
              setKeyword('');
              inputRef.current?.focus();
            }}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : (
          <kbd className="hidden md:inline-block shrink-0 rounded-md border border-border bg-canvas px-1.5 py-0.5 font-mono text-[11.5px] text-muted-foreground">
            Ctrl+K
          </kbd>
        )}
      </div>

      {/* Anchored Live Dropdown Directly Underneath Input */}
      {open && (
        <div
          data-testid="global-search-dropdown"
          data-state="open"
          className={cn(
            'ink-menu-surface absolute top-[calc(100%+6px)] z-50 overflow-hidden rounded-xl border border-border bg-elevated shadow-popover',
            compact
              ? 'left-1/2 -translate-x-1/2 w-[min(420px,calc(100vw-2rem))]'
              : 'left-0 right-0 min-w-[min(340px,calc(100vw-2rem))]'
          )}
        >
          <div className="max-h-80 overflow-y-auto p-1.5">
            {searchQuery.isLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-[0.86rem] text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                正在检索本地索引...
              </div>
            ) : searchQuery.isError && items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-7 text-center text-[0.84rem] text-muted-foreground">
                <span>{(searchQuery.error as Error | null)?.message || '全局检索请求失败'}</span>
                <button
                  type="button"
                  onClick={() => void searchQuery.refetch()}
                  className="rounded-md border border-border bg-canvas px-2.5 py-1 text-[0.8rem] font-medium text-foreground hover:bg-muted cursor-pointer"
                >
                  重试
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="py-8 text-center text-[0.86rem] text-muted-foreground">
                {debounced.trim() ? '未找到匹配的文档或笔记' : '输入关键词快速匹配全部笔记本来源与笔记'}
              </div>
            ) : (
              <ul role="listbox" className="space-y-0.5">
                {items.map((item, idx) => {
                  const active = idx === selectedIdx;
                  return (
                    <li key={`${item.notebook_id}-${item.document_id}`} role="option" aria-selected={active}>
                      <button
                        ref={(el) => {
                          itemRefs.current[idx] = el;
                        }}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setSelectedIdx(idx)}
                        onClick={() => handleSelect(item)}
                        className={cn(
                          'flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors cursor-pointer',
                          active ? 'bg-accent-soft text-foreground' : 'hover:bg-muted/70'
                        )}
                      >
                        <span className="mt-0.5 shrink-0">
                          <FileTypeBadgeIcon
                            ext={getExtension(item.title)}
                            name={item.title}
                            zone={item.zone}
                            studioType={
                              item.zone === 'studio' ? inferStudioTypeFromPath(item.rel_path) : null
                            }
                            className="h-5 w-5"
                          />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-[0.88rem] font-medium text-foreground">
                              {item.title}
                            </span>
                            <Badge variant="neutral" className="shrink-0 gap-1 py-0 text-[0.74rem]">
                              <BookOpen className="h-2.5 w-2.5" aria-hidden="true" />
                              {item.notebook_title}
                            </Badge>
                          </div>
                          {item.snippet && (
                            <p className="mt-0.5 line-clamp-2 text-[0.8rem] leading-relaxed text-muted-foreground">
                              {item.snippet}
                            </p>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="flex items-center justify-between border-t border-border bg-sidebar/70 px-3 py-1.5 text-[0.76rem] text-muted-foreground">
            <span>↑ ↓ 选择 · Enter 直达</span>
            <span>ESC 收起</span>
          </div>
        </div>
      )}
    </div>
  );
}

// Keep legacy export alias for any external import compatibility
export const GlobalSearchPalette = InlineGlobalSearch;
