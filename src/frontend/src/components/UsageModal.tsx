import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { BarChart3 } from 'lucide-react';
import { fetchSettings } from '@/api/endpoints/settings';
import { listNotebooks } from '@/api/endpoints/notebooks';
import { useAppStore } from '@/stores/useAppStore';
import { useI18n } from '@/i18n';
import { UsageSummaryTab, type UsageViewTab } from '@/components/ModelSettingsModal/UsageSummaryTab';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { AnimatedModalBody } from '@/components/ui/AnimatedModalBody';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function UsageModal() {
  const { t } = useI18n();
  const { usageModalOpen, activeNotebookId } = useAppStore(
    useShallow((s) => ({
      usageModalOpen: s.usageModalOpen,
      activeNotebookId: s.activeNotebookId,
    }))
  );
  const setUsageModalOpen = useAppStore.getState().setUsageModalOpen;
  const [activeTab, setActiveTab] = useState<UsageViewTab>('overview');

  // Reset tab to overview whenever entering a notebook (Workbench only shows current notebook overview)
  useEffect(() => {
    if (activeNotebookId) {
      setActiveTab('overview');
    }
  }, [activeNotebookId]);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: fetchSettings,
    enabled: usageModalOpen,
  });

  const notebooksQuery = useQuery({
    queryKey: ['notebooks', 'active'],
    queryFn: () => listNotebooks({ archived: false }),
    enabled: usageModalOpen,
  });

  const notebooks = notebooksQuery.data?.items ?? [];
  const currentNotebook = activeNotebookId
    ? notebooks.find((nb) => nb.id === activeNotebookId) ?? null
    : null;
  const effectiveTab: UsageViewTab = activeNotebookId ? 'overview' : activeTab;

  return (
    <Dialog open={usageModalOpen} onOpenChange={setUsageModalOpen}>
      <DialogContent
        className="max-w-3xl overflow-hidden p-0"
        data-testid="usage-modal"
      >
        <div className="border-b border-border px-5 pt-4 pb-3 pr-12">
          <DialogHeader className="mb-0">
            <div className="flex flex-wrap items-center gap-3">
              <DialogTitle className="flex items-center gap-2 text-sm">
                <BarChart3 className="h-4 w-4 text-accent" strokeWidth={1.7} aria-hidden="true" />
                <span>{t('usage.modalTitle')}</span>
                {activeNotebookId && currentNotebook && (
                  <span
                    data-testid="usage-current-notebook-badge"
                    className="max-w-[220px] truncate rounded-md border border-border bg-canvas px-2 py-0.5 text-[12px] font-medium text-secondary-foreground"
                  >
                    {currentNotebook.title}
                  </span>
                )}
              </DialogTitle>

              {/* HomeHub only: Overview | Notebook Details tab switcher right beside modal title */}
              {!activeNotebookId && (
                <div
                  role="tablist"
                  aria-label={t('usage.modalTitle')}
                  data-testid="usage-modal-tabs"
                  className="inline-flex items-center rounded-lg border border-border bg-canvas p-0.5 text-[12px]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveTab === 'overview'}
                    data-testid="usage-tab-overview"
                    onClick={() => setActiveTab('overview')}
                    className={cn(
                      'rounded-md px-2.5 py-1 font-medium transition-all cursor-pointer',
                      effectiveTab === 'overview'
                        ? 'bg-elevated text-accent shadow-subtle'
                        : 'text-secondary-foreground hover:text-foreground'
                    )}
                  >
                    {t('usage.tabOverview')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveTab === 'notebooks'}
                    data-testid="usage-tab-notebooks"
                    onClick={() => setActiveTab('notebooks')}
                    className={cn(
                      'rounded-md px-2.5 py-1 font-medium transition-all cursor-pointer',
                      effectiveTab === 'notebooks'
                        ? 'bg-elevated text-accent shadow-subtle'
                        : 'text-secondary-foreground hover:text-foreground'
                    )}
                  >
                    {t('usage.tabNotebooks')}
                  </button>
                </div>
              )}
            </div>
          </DialogHeader>
        </div>

        <AnimatedModalBody
          contentKey={activeNotebookId ? `nb-${activeNotebookId}` : `hub-${effectiveTab}`}
          maxHeightVh={0.74}
          innerClassName="px-5 py-4"
        >
          <UsageSummaryTab
            enabled={usageModalOpen}
            activeNotebookId={activeNotebookId}
            viewTab={effectiveTab}
            providers={settingsQuery.data?.providers || []}
            notebooks={notebooks}
          />
        </AnimatedModalBody>

        <div className="flex items-center justify-end border-t border-border bg-sidebar/40 px-5 py-2.5">
          <Button variant="ghost" size="sm" onClick={() => setUsageModalOpen(false)}>
            {t('common.close')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
