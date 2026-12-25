import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Bookmark, Hash, Plus, Search } from 'lucide-react';
import {
  createNotebook,
  deleteNotebook,
  listNotebooks,
  updateNotebook,
} from '@/api/endpoints/notebooks';
import type { NotebookSummary } from '@/api/types';
import { useAppStore, type OpenNotebookTransitionMeta } from '@/stores/useAppStore';
import { useI18n } from '@/i18n';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useChatStore } from '@/stores/useChatStore';
import { useScopeStore } from '@/stores/useScopeStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { HomeHeader } from '@/views/HomeHub/HomeHeader';
import { NotebookGrid } from '@/views/HomeHub/NotebookGrid';
import { CreateNotebookModal } from '@/views/HomeHub/CreateNotebookModal';
import { InkMountainBackdrop } from '@/components/InkMotifs';
import { BlueRobotMascot } from '@/views/Workbench/RightAgentPane/BlueRobotMascot';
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
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const openNotebook = useAppStore((s) => s.openNotebook);
  const resetWorkbench = useWorkbenchStore.getState().resetForNotebook;
  const resetChat = useChatStore.getState().resetForNotebook;
  const resetScope = useScopeStore.getState().reset;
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
    resetScope();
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
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      setModalOpen(false);
      setEditingNotebook(null);
      if (variables.payload.archived !== undefined) {
        pushToast(
          variables.payload.archived ? '已归档此笔记本' : '已恢复至活跃大厅',
          'info'
        );
      }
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
    <div className="na-island-shell flex h-full flex-col overflow-hidden">
      <HomeHeader />

      <div className="min-h-0 flex-1 overflow-hidden px-2.5 pb-2.5 pt-1">
        <main className="na-island h-full overflow-y-auto">
          <div className="mx-auto max-w-[1380px] px-6 py-7 space-y-7">
          {/* Centered Welcome Hero Strip with Primary Create Notebook CTA */}
          <div
            data-testid="home-hero-banner"
            className="relative overflow-hidden rounded-2xl border border-border blue-cream-surface px-8 py-9 sm:py-10 shadow-card"
          >
            <InkMountainBackdrop className="absolute inset-x-0 bottom-0 h-36 w-full opacity-55" />
            <div className="relative z-10 flex flex-col items-center justify-center text-center">
              <BlueRobotMascot mode="happy-scholar" size={54} />
              <h1 className="mt-3 text-[2.1rem] sm:text-[2.4rem] font-bold tracking-tight text-foreground leading-tight">
                Notebook Assistant
              </h1>
              <p className="mt-2 max-w-xl text-[0.98rem] leading-relaxed text-secondary-foreground">
                {t('home.subtitle')}
              </p>
              <Button
                size="md"
                data-testid="hero-create-notebook-btn"
                onClick={() => {
                  setEditingNotebook(null);
                  setModalOpen(true);
                }}
                className="mt-5 px-5 shadow-subtle"
              >
                <Plus className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
                {t('home.newNotebook')}
              </Button>
            </div>
          </div>

          {/* Tag Filter Bar & List Controls */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2.5">
              {allTags.length > 0 && (
                <>
                  <span className="inline-flex items-center gap-1.5 pr-1 text-[0.94rem] font-medium text-secondary-foreground">
                    <Bookmark className="h-4 w-4 text-accent" strokeWidth={1.75} aria-hidden="true" />
                    {t('home.tagsLabel')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTag('')}
                    className={cn(
                      'rounded-lg border px-3 py-1.5 text-[0.9rem] font-medium transition-colors cursor-pointer',
                      !activeTag
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                    )}
                  >
                    {t('common.all')}
                  </button>
                  {allTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setActiveTag((prev) => (prev === tag ? '' : tag))}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-[0.9rem] font-medium transition-colors cursor-pointer',
                        activeTag === tag
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                      )}
                    >
                      <Hash className="h-3.5 w-3.5 opacity-75" strokeWidth={1.8} aria-hidden="true" />
                      {tag}
                    </button>
                  ))}
                </>
              )}
            </div>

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
                  placeholder={t('home.filterPlaceholder')}
                  className="pl-9 text-[0.9rem]"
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
                {showArchived ? t('home.backToActive') : t('home.viewArchived')}
              </Button>
            </div>
          </div>

          {/* Grid */}
          {notebooksQuery.isError && !notebooksQuery.data ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-elevated px-6 py-12 text-center shadow-card">
              <div className="text-[15px] font-semibold text-foreground">
                {t('common.loadFailed')}
              </div>
              <p className="max-w-md text-[13px] text-muted-foreground">
                {(notebooksQuery.error as Error | null)?.message || '无法加载笔记本列表，请检查本地引擎状态'}
              </p>
              <Button size="sm" variant="outline" onClick={() => void notebooksQuery.refetch()}>
                {t('common.retry')}
              </Button>
            </div>
          ) : (
            <NotebookGrid
              notebooks={filteredItems}
              loading={notebooksQuery.isLoading}
              showArchived={showArchived}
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
              }}
              onDelete={(nb) => {
                setDeleteFiles(false);
                setDeletingNotebook(nb);
              }}
            />
          )}
        </div>
      </main>
      </div>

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
            <DialogTitle>{t('home.deleteTitle', { title: deletingNotebook?.title ?? '' })}</DialogTitle>
            <DialogDescription>
              {t('home.deleteDesc')}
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
                  {t('home.deleteWithFiles')}
                </div>
                <div className="mt-1 font-mono text-[12px] text-muted-foreground">
                  {deletingNotebook.root_path}
                </div>
              </div>
            </label>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeletingNotebook(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() =>
                deletingNotebook &&
                deleteMutation.mutate({ id: deletingNotebook.id, withFiles: deleteFiles })
              }
            >
              {t('home.confirmRemove')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
