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
import { useAppStore, type OpenNotebookTransitionMeta } from '@/stores/useAppStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useChatStore } from '@/stores/useChatStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { HomeHeader } from '@/views/HomeHub/HomeHeader';
import { NotebookGrid } from '@/views/HomeHub/NotebookGrid';
import { CreateNotebookModal } from '@/views/HomeHub/CreateNotebookModal';
import { CinnabarSeal, InkMountainBackdrop } from '@/components/InkMotifs';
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
  const openNotebook = useAppStore((s) => s.openNotebook);
  const resetWorkbench = useWorkbenchStore.getState().resetForNotebook;
  const resetChat = useChatStore.getState().resetForNotebook;
  const resetStudio = useStudioStore.getState().resetForNotebook;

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

  const handleOpenNotebook = (notebookId: string, meta?: OpenNotebookTransitionMeta) => {
    resetWorkbench();
    resetChat();
    resetStudio();
    openNotebook(notebookId, meta);
  };

  const createMutation = useMutation({
    mutationFn: createNotebook,
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      setModalOpen(false);
      pushToast(`已创建笔记本「${created.title}」`, 'success');
      handleOpenNotebook(created.id, {
        title: created.title,
        description: created.description,
        accentColor: created.accent_color,
        icon: created.icon,
      });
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
    <div className="flex h-full flex-col bg-canvas ink-paper-backdrop">
      <HomeHeader
        onCreateClick={() => {
          setEditingNotebook(null);
          setModalOpen(true);
        }}
      />

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1380px] px-6 py-7 space-y-7">
          {/* Apple × Chinese Ink Editorial Hero Strip */}
          <div className="relative overflow-hidden rounded-2xl border border-border bg-elevated/85 px-6 py-6 shadow-card">
            <InkMountainBackdrop className="absolute inset-x-0 bottom-0 h-32 w-full opacity-55" />
            <div className="relative z-10 flex flex-wrap items-end justify-between gap-5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-[12.5px] font-medium text-accent">
                  <ShieldCheck className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                  <span>Local-First · 页级出处溯源 · 宣纸素墨书案</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <h1 className="text-[24px] font-semibold tracking-wide text-foreground">
                    知识工程笔记本大厅
                  </h1>
                  <CinnabarSeal char="卷" size="sm" />
                </div>
                <p className="text-[14px] leading-relaxed text-secondary-foreground">
                  择一笔记本展开三栏研读工作台，所有原始资料与双链笔记均透明落盘于本地目录。
                </p>
              </div>

              {/* Filter & View Controls */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative w-60">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                    strokeWidth={1.65}
                    aria-hidden="true"
                  />
                  <Input
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                    placeholder="筛选当前列表..."
                    className="pl-9"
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
                  <Archive className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
                  {showArchived ? '查看活跃本' : '查看已归档'}
                </Button>
              </div>
            </div>
          </div>

          {/* Tag Filter Bar */}
          {allTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 pr-1 text-[13px] text-muted-foreground">
                <Filter className="h-3.5 w-3.5" strokeWidth={1.65} aria-hidden="true" />
                标签：
              </span>
              <button
                type="button"
                onClick={() => setActiveTag('')}
                className={cn(
                  'rounded-lg border px-2.5 py-1 text-[12.5px] font-medium transition-colors cursor-pointer',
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
                    'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12.5px] font-medium transition-colors cursor-pointer',
                    activeTag === tag
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                  )}
                >
                  <Tag className="h-3 w-3" strokeWidth={1.65} aria-hidden="true" />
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
            <label className="flex items-start gap-2.5 rounded-xl border border-border bg-canvas/70 p-3.5 text-[13.5px] cursor-pointer">
              <Checkbox
                checked={deleteFiles}
                onCheckedChange={(v) => setDeleteFiles(Boolean(v))}
                className="mt-0.5"
              />
              <div>
                <div className="font-medium text-foreground">
                  同时将托管目录移入 Windows 回收站
                </div>
                <div className="mt-1 font-mono text-[12px] text-muted-foreground">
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
