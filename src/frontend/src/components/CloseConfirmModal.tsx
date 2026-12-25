import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { exitApp, hideToTray } from '@/api/tauriBridge';
import { useAppStore } from '@/stores/useAppStore';
import { useI18n } from '@/i18n';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/controls';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type CloseChoice = 'tray' | 'quit';

/**
 * Clean radio-option close confirmation dialog matching NotebookAssistant's serene palette:
 * - Two calm selectable radio options (Minimize to Tray / Quit Completely)
 * - Remember preference checkbox + Cancel / Confirm buttons
 */
export function CloseConfirmModal() {
  const { t } = useI18n();
  const { open } = useAppStore(
    useShallow((s) => ({
      open: s.closeConfirmOpen,
    }))
  );
  const { setCloseConfirmOpen, setCloseBehavior } = useAppStore.getState();
  const [selected, setSelected] = useState<CloseChoice>('tray');
  const [rememberChoice, setRememberChoice] = useState(false);

  useEffect(() => {
    if (open) {
      setSelected('tray');
      setRememberChoice(false);
    }
  }, [open]);

  const handleConfirm = async () => {
    if (rememberChoice) {
      setCloseBehavior(selected);
    }
    setCloseConfirmOpen(false);
    if (selected === 'tray') {
      await hideToTray();
    } else {
      await exitApp();
    }
  };

  const options: Array<{ id: CloseChoice; label: string; testId: string }> = [
    { id: 'tray', label: t('closeModal.minimizeToTray'), testId: 'close-action-tray' },
    { id: 'quit', label: t('closeModal.quitApp'), testId: 'close-action-quit' },
  ];

  return (
    <Dialog open={open} onOpenChange={setCloseConfirmOpen}>
      <DialogContent
        data-testid="close-confirm-modal"
        className="max-w-[368px] p-5"
      >
        <div className="space-y-4">
          <DialogHeader className="mb-0">
            <DialogTitle className="text-[15px] font-semibold text-foreground">
              {t('closeModal.title')}
            </DialogTitle>
          </DialogHeader>

          <div
            role="radiogroup"
            aria-label={t('closeModal.title')}
            className="space-y-2"
          >
            {options.map((opt) => {
              const active = selected === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={opt.testId}
                  onClick={() => setSelected(opt.id)}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left text-[13.5px] font-medium transition-colors cursor-pointer',
                    active
                      ? 'border-accent bg-accent-soft/75 text-accent shadow-subtle'
                      : 'border-border bg-canvas/60 text-foreground hover:bg-muted/70'
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                      active ? 'border-accent bg-accent' : 'border-border-strong bg-elevated'
                    )}
                  >
                    {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                  </span>
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <label className="flex select-none items-center gap-2 text-[12.5px] text-secondary-foreground cursor-pointer">
              <Checkbox
                checked={rememberChoice}
                onCheckedChange={(checked) => setRememberChoice(Boolean(checked))}
                data-testid="close-remember-checkbox"
              />
              <span>{t('closeModal.rememberChoice')}</span>
            </label>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="close-cancel-btn"
                onClick={() => setCloseConfirmOpen(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                size="sm"
                data-testid="close-confirm-btn"
                onClick={() => void handleConfirm()}
              >
                {t('common.confirm')}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
