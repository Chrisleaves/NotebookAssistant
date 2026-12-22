import { KeyRound, ShieldAlert } from 'lucide-react';
import { useAppStore } from '@/stores/useAppStore';
import { useI18n } from '@/i18n';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export function ApiKeyMissingDialog() {
  const { t } = useI18n();
  const apiKeyAlert = useAppStore((s) => s.apiKeyAlert);
  const { closeApiKeyAlert, openModelSettings } = useAppStore.getState();
  const isOpen = Boolean(apiKeyAlert?.open);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && closeApiKeyAlert()}>
      <DialogContent
        data-testid="api-key-missing-dialog"
        className="max-w-md border-cinnabar-border/90"
      >
        <DialogHeader>
          <div className="mb-2 flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cinnabar-border bg-cinnabar-bg text-cinnabar shadow-subtle">
              <ShieldAlert className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <DialogTitle className="text-[17px] font-bold text-foreground">
                {apiKeyAlert?.title || t('apiKey.defaultTitle')}
              </DialogTitle>
            </div>
          </div>
          <DialogDescription className="text-[14px] leading-relaxed text-secondary-foreground">
            {apiKeyAlert?.description || t('apiKey.defaultDesc')}
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border border-border bg-canvas/85 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
          {t('aiSettings.footerHint')}
        </div>

        <DialogFooter className="mt-5">
          <Button variant="ghost" onClick={closeApiKeyAlert}>
            {t('apiKey.later')}
          </Button>
          <Button
            data-testid="api-key-missing-go-settings"
            onClick={() => openModelSettings(apiKeyAlert?.targetTab || 'models')}
            className="bg-cinnabar text-white hover:bg-cinnabar/90"
          >
            <KeyRound className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            {t('apiKey.goSettings')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
