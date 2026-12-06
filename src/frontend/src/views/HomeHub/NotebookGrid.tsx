import { BookOpen, Plus } from 'lucide-react';
import type { NotebookSummary } from '@/api/types';
import { NotebookCard } from '@/views/HomeHub/NotebookCard';
import { Button } from '@/components/ui/button';

interface NotebookGridProps {
  notebooks: NotebookSummary[];
  loading: boolean;
  onOpen: (id: string) => void;
  onCreate: () => void;
  onTogglePin: (nb: NotebookSummary) => void;
  onEdit: (nb: NotebookSummary) => void;
  onToggleArchive: (nb: NotebookSummary) => void;
  onDelete: (nb: NotebookSummary) => void;
}

export function NotebookGrid({
  notebooks,
  loading,
  onOpen,
  onCreate,
  onTogglePin,
  onEdit,
  onToggleArchive,
  onDelete,
}: NotebookGridProps) {
  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-44 animate-pulse rounded-lg border border-border bg-elevated/60"
          />
        ))}
      </div>
    );
  }

  if (notebooks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-elevated/50 py-16 text-center">
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-muted text-secondary-foreground">
          <BookOpen className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
        </div>
        <h3 className="text-sm font-semibold text-foreground">暂无符合条件的笔记本</h3>
        <p className="mt-1 max-w-sm text-xs text-muted-foreground">
          新建一个本地优先的 Notebook，或挂载您已有的文档与 Obsidian 笔记文件夹。
        </p>
        <Button className="mt-4" size="sm" onClick={onCreate}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          新建 Notebook
        </Button>
      </div>
    );
  }

  const pinned = notebooks.filter((nb) => nb.pinned);
  const regular = notebooks.filter((nb) => !nb.pinned);

  const renderSection = (label: string, list: NotebookSummary[]) => (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {label}
        </h2>
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground tabular-nums">
          {list.length}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {list.map((nb) => (
          <NotebookCard
            key={nb.id}
            notebook={nb}
            onOpen={onOpen}
            onTogglePin={onTogglePin}
            onEdit={onEdit}
            onToggleArchive={onToggleArchive}
            onDelete={onDelete}
          />
        ))}
      </div>
    </section>
  );

  return (
    <div className="space-y-7">
      {pinned.length > 0 && renderSection('置顶笔记本 · Pinned', pinned)}
      {regular.length > 0 &&
        renderSection(pinned.length > 0 ? '全部笔记本 · Notebooks' : '笔记本列表', regular)}
    </div>
  );
}
