import { BookOpen, Plus } from 'lucide-react';
import type { NotebookSummary } from '@/api/types';
import type { OpenNotebookTransitionMeta } from '@/stores/useAppStore';
import { NotebookCard } from '@/views/HomeHub/NotebookCard';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';

interface NotebookGridProps {
  notebooks: NotebookSummary[];
  loading: boolean;
  showArchived?: boolean;
  onOpen: (id: string, meta?: OpenNotebookTransitionMeta) => void;
  onCreate: () => void;
  onTogglePin: (nb: NotebookSummary) => void;
  onEdit: (nb: NotebookSummary) => void;
  onToggleArchive: (nb: NotebookSummary) => void;
  onDelete: (nb: NotebookSummary) => void;
}

export function NotebookGrid({
  notebooks,
  loading,
  showArchived = false,
  onOpen,
  onCreate,
  onTogglePin,
  onEdit,
  onToggleArchive,
  onDelete,
}: NotebookGridProps) {
  const { t } = useI18n();
  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="min-h-[296px] animate-pulse rounded-[16px] border border-border bg-elevated/60"
          />
        ))}
      </div>
    );
  }

  if (notebooks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-elevated/60 py-16 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-muted text-secondary-foreground">
          <BookOpen className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
        </div>
        <h3 className="text-[16px] font-semibold text-foreground">
          {showArchived ? t('home.emptyArchived') : t('home.emptyFiltered')}
        </h3>
        <p className="mt-1.5 max-w-sm text-[13.5px] text-muted-foreground">
          {showArchived
            ? t('home.emptyArchived')
            : t('home.emptyDefault')}
        </p>
        {!showArchived && (
          <Button className="mt-5" size="md" onClick={onCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('home.newNotebook')}
          </Button>
        )}
      </div>
    );
  }

  const pinned = notebooks.filter((nb) => nb.pinned);
  const regular = notebooks.filter((nb) => !nb.pinned);

  const renderSection = (label: string, list: NotebookSummary[]) => (
    <section className="space-y-4">
      <div className="flex items-center gap-2.5">
        <h2 className="text-[1.04rem] font-semibold tracking-wide text-foreground">
          {label}
        </h2>
        <span className="rounded-md bg-muted px-2.5 py-0.5 font-mono text-[0.86rem] font-medium text-secondary-foreground tabular-nums">
          {list.length}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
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
    <div className="space-y-8">
      {pinned.length > 0 && renderSection(t('home.pinnedSection'), pinned)}
      {regular.length > 0 &&
        renderSection(
          showArchived ? t('home.archivedSection') : t('home.allSection'),
          regular
        )}
    </div>
  );
}
