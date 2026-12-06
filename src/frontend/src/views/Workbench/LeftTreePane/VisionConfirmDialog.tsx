import { Eye, Loader2, ShieldAlert } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export interface VisionConfirmTarget {
  documentId: string;
  documentName: string;
  scannedPages: number[];
}

interface VisionConfirmDialogProps {
  target: VisionConfirmTarget | null;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (target: VisionConfirmTarget) => void;
}

export function VisionConfirmDialog({
  target,
  submitting,
  onClose,
  onConfirm,
}: VisionConfirmDialogProps) {
  const pageCount = target?.scannedPages.length ?? 0;
  const estCost = (pageCount * 0.0045).toFixed(3);

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Eye className="h-4 w-4 text-warning" strokeWidth={1.7} aria-hidden="true" />
            确认启用多模态视觉兜底解析
          </DialogTitle>
          <DialogDescription>
            系统检测到扫描页或低文本密度图表页，仅对这些页面调用视觉模型并按 SHA-256 永久缓存。
          </DialogDescription>
        </DialogHeader>

        {target && (
          <div className="space-y-3 text-xs">
            <div className="rounded-md border border-border bg-canvas/70 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground truncate">{target.documentName}</span>
                <Badge variant="warning">共 {pageCount} 页待识别</Badge>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[11px] text-muted-foreground">检测页码：</span>
                {target.scannedPages.map((p) => (
                  <span
                    key={p}
                    className="rounded border border-border bg-elevated px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums"
                  >
                    P.{p}
                  </span>
                ))}
              </div>
            </div>

            <div className="flex items-start gap-2 rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-[11.5px] text-warning">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
              <span>
                按当前 Vision 槽位估算单次费用约 <strong className="font-mono">${estCost} USD</strong>。
                识别结果将缓存在 <code>.notebook/index.sqlite</code> 的 <code>vision_cache</code> 表中，后续重索引绝不重复扣费。
              </span>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            暂不识别
          </Button>
          <Button
            disabled={!target || submitting}
            onClick={() => target && onConfirm(target)}
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            确认调用视觉识别 ({pageCount} 页)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
