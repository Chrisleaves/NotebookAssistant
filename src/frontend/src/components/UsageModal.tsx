import { useQuery } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { BarChart3 } from 'lucide-react';
import { fetchSettings } from '@/api/endpoints/settings';
import { useAppStore } from '@/stores/useAppStore';
import { useI18n } from '@/i18n';
import { UsageSummaryTab } from '@/components/ModelSettingsModal/UsageSummaryTab';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { AnimatedModalBody } from '@/components/ui/AnimatedModalBody';
import { Button } from '@/components/ui/button';

export function UsageModal() {
  const { t } = useI18n();
  const { usageModalOpen, activeNotebookId } = useAppStore(
    useShallow((s) => ({
      usageModalOpen: s.usageModalOpen,
      activeNotebookId: s.activeNotebookId,
    }))
  );
  const setUsageModalOpen = useAppStore.getState().setUsageModalOpen;

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: fetchSettings,
    enabled: usageModalOpen,
  });

  return (
    <Dialog open={usageModalOpen} onOpenChange={setUsageModalOpen}>
      <DialogContent
        className="max-w-3xl overflow-hidden p-0"
        data-testid="usage-modal"
      >
        <div className="border-b border-border px-5 pt-4 pb-3">
          <DialogHeader className="mb-0">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <BarChart3 className="h-4 w-4 text-accent" strokeWidth={1.7} aria-hidden="true" />
              {t('usage.modalTitle')}
            </DialogTitle>
          </DialogHeader>
        </div>

        <AnimatedModalBody
          contentKey={activeNotebookId ? 'notebook' : 'global'}
          maxHeightVh={0.72}
          innerClassName="px-5 py-4"
        >
          <UsageSummaryTab
            enabled={usageModalOpen}
            activeNotebookId={activeNotebookId}
            providers={settingsQuery.data?.providers || []}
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
