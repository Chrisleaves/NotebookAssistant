import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { BookOpen, Search } from 'lucide-react';
import { globalSearch } from '@/api/endpoints/notebooks';
import type { GlobalSearchItem } from '@/api/types';
import { useAppStore } from '@/stores/useAppStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { FileTypeBadgeIcon } from '@/components/FileTypeBadgeIcon';
import { inferStudioTypeFromPath } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { cn, getExtension } from '@/lib/utils';

export function GlobalSearchPalette() {
  const { searchOpen, activeNotebookId } = useAppStore(
    useShallow((s) => ({
      searchOpen: s.searchOpen,
      activeNotebookId: s.activeNotebookId,
    }))
  );
  const { setSearchOpen, openNotebook } = useAppStore.getState();
  const { openDocumentTab, resetForNotebook } = useWorkbenchStore.getState();
  const [keyword, setKeyword] = useState('');
  const [debounced, setDebounced] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(keyword), 160);
    return () => window.clearTimeout(timer);
  }, [keyword]);

  useEffect(() => {
    if (searchOpen) {
      setSelectedIdx(0);
    }
  }, [searchOpen, debounced]);

  const searchQuery = useQuery({
    queryKey: ['global-search', debounced],
    queryFn: ({ signal }) => globalSearch(debounced, 24, signal),
    enabled: searchOpen,
  });

  const items = searchQuery.data?.items ?? [];

  const handleSelect = (item: GlobalSearchItem) => {
    if (activeNotebookId !== item.notebook_id) {
      resetForNotebook();
      openNotebook(item.notebook_id, { title: item.notebook_title });
    }
    openDocumentTab({
      documentId: item.document_id,
      title: item.title,
      zone: item.zone,
      fileExt: getExtension(item.title) || '.md',
      relPath: item.rel_path,
    });
    setSearchOpen(false);
  };

  return (
    <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
      <DialogContent hideClose className="max-w-xl p-0 overflow-hidden gap-0">
        <DialogTitle className="sr-only">跨 Notebook 全局检索</DialogTitle>
        <DialogDescription className="sr-only">
          输入关键词检索全部未归档笔记本中的来源文档、Markdown 笔记与 Studio 产物
        </DialogDescription>
        <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.6} aria-hidden="true" />
          <input
            autoFocus
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(Math.max(0, items.length - 1), i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && items[selectedIdx]) {
                e.preventDefault();
                handleSelect(items[selectedIdx]);
              }
            }}
            placeholder="跨 Notebook 检索来源、笔记标题与全文片段..."
            className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
          />
          <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[12px] text-muted-foreground">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              {searchQuery.isLoading ? '正在检索本地索引...' : '未找到匹配的文档或笔记'}
            </div>
          ) : (
            <ul role="listbox" className="space-y-0.5">
              {items.map((item, idx) => {
                const active = idx === selectedIdx;
                return (
                  <li key={`${item.notebook_id}-${item.document_id}`}>
                    <button
                      type="button"
                      onMouseEnter={() => setSelectedIdx(idx)}
                      onClick={() => handleSelect(item)}
                      className={cn(
                        'flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors cursor-pointer',
                        active ? 'bg-accent-soft text-foreground' : 'hover:bg-muted/70'
                      )}
                    >
                      <span className="mt-0.5 shrink-0">
                        <FileTypeBadgeIcon
                          ext={getExtension(item.title)}
                          name={item.title}
                          zone={item.zone}
                          studioType={
                            item.zone === 'studio'
                              ? inferStudioTypeFromPath(item.rel_path, getExtension(item.title))
                              : null
                          }
                          className="h-[1.4rem] w-[1.4rem]"
                        />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-medium text-foreground">
                            {item.title}
                          </span>
                          <Badge variant="neutral" className="text-[12px]">
                            <BookOpen className="h-2.5 w-2.5" aria-hidden="true" />
                            <span className="max-w-[120px] truncate">{item.notebook_title}</span>
                          </Badge>
                          {item.page_no ? (
                            <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
                              P.{item.page_no}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-[12px] text-muted-foreground">
                          {item.snippet}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-sidebar/50 px-3.5 py-1.5 text-[12px] text-muted-foreground">
          <span>↑↓ 选择 · Enter 跳转打开</span>
          <span>共 {items.length} 条结果</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
