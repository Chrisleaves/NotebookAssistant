import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Filter, Search, ShieldCheck, Tag } from 'lucide-react';
import {
  createNotebook,
  deleteNotebook,
  listNotebooks,
  updateNotebook,
} from '@/api/endpoints/notebooks';
import type { NotebookSummary } from '@/api/types';
import { useAppStore } from '@/stores/useAppStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useChatStore } from '@/stores/useChatStore';
import { HomeHeader } from '@/views/HomeHub/HomeHeader';
import { NotebookGrid } from '@/views/HomeHub/NotebookGrid';
import { CreateNotebookModal } from '@/views/HomeHub/CreateNotebookModal';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

export function HomeHub() {
  const queryClient = useQueryClient();
  const { openNotebook } = useAppStore();
  const { resetForNotebook: resetWorkbench } = useWorkbenchStore();
  const { resetForNotebook: resetChat } = useChatStore();

  const [filterText, setFilterText] = useState('');
  const [activeTag, setActiveTag] = useState<string>('');
  const [showArchived, setShowArchived] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingNotebook, setEditingNotebook] = useState<NotebookSummary | null>(null);
  const [deletingNotebook, setDeletingNotebook] = useState<NotebookSummary | null>(null);
  const [deleteFiles, setDeleteFiles] = useState(false);

  const notebooksQuery = useQuery({
    queryKey: ['notebooks', { archived: showArchived }],
    queryFn: () => listNotebooks({ archived: showArchived }),
  });

  const allItems = notebooksQuery.data?.items ?? [];

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const nb of allItems) {
      for (const tag of nb.tags) set.add(tag);
    }
    return Array.from(set);
  }, [allItems]);

  const filteredItems = useMemo(() => {
    return allItems.filter((nb) => {
      if (activeTag && !nb.tags.includes(activeTag)) return false;
      if (filterText.trim()) {
        const kw = filterText.trim().toLowerCase();
        const hit =
          nb.title.toLowerCase().includes(kw) ||
          nb.description.toLowerCase().includes(kw) ||
          nb.tags.some((t) => t.toLowerCase().includes(kw));
        if (!hit) return false;
      }
      return true;
    });
  }, [allItems, activeTag, filterText]);

  const handleOpenNotebook = (notebookId: string) => {
    resetWorkbench();
    resetChat();
    openNotebook(notebookId);
  };

  const createMutation = useMutation({
    mutationFn: createNotebook,
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      setModalOpen(false);
      pushToast(`已创建笔记本「${created.title}」`, 'success');
      handleOpenNotebook(created.id);
    },
    onError: (err: Error) => pushToast('创建笔记本失败', 'error', err.message),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Parameters<typeof updateNotebook>[1] }) =>
      updateNotebook(id, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      setModalOpen(false);
      setEditingNotebook(null);
    },
    onError: (err: Error) => pushToast('更新失败', 'error', err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, withFiles }: { id: string; withFiles: boolean }) =>
      deleteNotebook(id, withFiles),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      pushToast(
        deleteFiles ? '已移入回收站并注销笔记本' : '已从大厅安全移除（本地硬盘文件已保留）',
        'info'
      );
      setDeletingNotebook(null);
      setDeleteFiles(false);
    },
    onError: (err: Error) => pushToast('删除失败', 'error', err.message),
  });

  return (
    <div className="flex h-full flex-col bg-canvas">
      <HomeHeader
        onCreateClick={() => {
          setEditingNotebook(null);
          setModalOpen(true);
        }}
      />

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1360px] px-6 py-6 space-y-6">
          {/* Calm Editorial Hero Strip */}
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[11px] font-medium text-accent">
                <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                <span>Local-First · 原文坐标溯源 · 数据物理隔离</span>
              </div>
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                知识工程笔记本大厅
              </h1>
              <p className="text-xs text-secondary-foreground">
                选择任意 Notebook 进入三栏研读工作台，所有原始资料与 Markdown 笔记均真实落盘于本地目录。
              </p>
            </div>

            {/* Filter & View Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-56">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
                <Input
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  placeholder="筛选当前列表..."
                  className="pl-8"
                />
              </div>

              <Button
                variant={showArchived ? 'secondary' : 'outline'}
                size="md"
                onClick={() => {
                  setShowArchived((v) => !v);
                  setActiveTag('');
                }}
              >
                <Archive className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                {showArchived ? '查看活跃本' : '查看已归档'}
              </Button>
            </div>
          </div>

          {/* Tag Filter Bar */}
          {allTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 pr-1 text-[11px] text-muted-foreground">
                <Filter className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                标签：
              </span>
              <button
                type="button"
                onClick={() => setActiveTag('')}
                className={cn(
                  'rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                  !activeTag
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                )}
              >
                全部
              </button>
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setActiveTag((prev) => (prev === tag ? '' : tag))}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                    activeTag === tag
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                  )}
                >
                  <Tag className="h-2.5 w-2.5" strokeWidth={1.6} aria-hidden="true" />
                  {tag}
                </button>
              ))}
            </div>
          )}

          {/* Grid */}
          <NotebookGrid
            notebooks={filteredItems}
            loading={notebooksQuery.isLoading}
            onOpen={handleOpenNotebook}
            onCreate={() => {
              setEditingNotebook(null);
              setModalOpen(true);
            }}
            onTogglePin={(nb) =>
              updateMutation.mutate({ id: nb.id, payload: { pinned: !nb.pinned } })
            }
            onEdit={(nb) => {
              setEditingNotebook(nb);
              setModalOpen(true);
            }}
            onToggleArchive={(nb) => {
              updateMutation.mutate({ id: nb.id, payload: { archived: !nb.archived } });
              pushToast(nb.archived ? '已恢复至活跃大厅' : '已归档此笔记本', 'info');
            }}
            onDelete={(nb) => {
              setDeleteFiles(false);
              setDeletingNotebook(nb);
            }}
          />
        </div>
      </main>

      {/* Create / Edit Modal */}
      <CreateNotebookModal
        open={modalOpen}
        onOpenChange={(v) => {
          setModalOpen(v);
          if (!v) setEditingNotebook(null);
        }}
        editingNotebook={editingNotebook}
        submitting={createMutation.isPending || updateMutation.isPending}
        onCreate={(payload) => createMutation.mutate(payload)}
        onUpdate={(id, payload) => updateMutation.mutate({ id, payload })}
      />

      {/* Safe Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deletingNotebook)}
        onOpenChange={(v) => !v && setDeletingNotebook(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>移除笔记本「{deletingNotebook?.title}」</DialogTitle>
            <DialogDescription>
              默认仅从应用注册表移除，保留硬盘上的所有原始文档与 Markdown 笔记文件。
            </DialogDescription>
          </DialogHeader>

          {deletingNotebook?.storage_mode === 'managed' && (
            <label className="flex items-start gap-2.5 rounded-md border border-border bg-canvas/70 p-3 text-xs cursor-pointer">
              <Checkbox
                checked={deleteFiles}
                onCheckedChange={(v) => setDeleteFiles(Boolean(v))}
                className="mt-0.5"
              />
              <div>
                <div className="font-medium text-foreground">
                  同时将托管目录移入 Windows 回收站
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  {deletingNotebook.root_path}
                </div>
              </div>
            </label>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeletingNotebook(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() =>
                deletingNotebook &&
                deleteMutation.mutate({ id: deletingNotebook.id, withFiles: deleteFiles })
              }
            >
              确认移除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
