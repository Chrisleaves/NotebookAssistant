import { KeyRound, ShieldAlert } from 'lucide-react';
import { useAppStore } from '@/stores/useAppStore';
import { CinnabarSeal } from '@/components/InkMotifs';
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
                {apiKeyAlert?.title || '尚未配置大模型 API Key'}
              </DialogTitle>
              <CinnabarSeal char="警" size="xs" />
            </div>
          </div>
          <DialogDescription className="text-[14px] leading-relaxed text-secondary-foreground">
            {apiKeyAlert?.description ||
              '当前尚未配置可用的大模型 API Key，请前往大模型设置填入密钥并绑定默认模型。'}
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border border-border bg-canvas/85 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
          所有 API Key 均由本地系统凭据管理器（Windows Credential Manager）安全加密托管，工作区磁盘零明文存储。
        </div>

        <DialogFooter className="mt-5">
          <Button variant="ghost" onClick={closeApiKeyAlert}>
            稍后再说
          </Button>
          <Button
            data-testid="api-key-missing-go-settings"
            onClick={() => openModelSettings(apiKeyAlert?.targetTab || 'models')}
            className="bg-cinnabar text-white hover:bg-cinnabar/90"
          >
            <KeyRound className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            前往大模型设置
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
