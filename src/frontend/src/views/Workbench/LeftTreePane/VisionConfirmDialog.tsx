import { useEffect, useState } from 'react';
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
import { cn } from '@/lib/utils';

export interface VisionConfirmTarget {
  documentId: string;
  documentName: string;
  scannedPages: number[];
  source?: 'sse' | 'manual';
}

interface VisionConfirmDialogProps {
  target: VisionConfirmTarget | null;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (target: VisionConfirmTarget, selectedPages: number[]) => void;
}

export function VisionConfirmDialog({
  target,
  submitting,
  onClose,
  onConfirm,
}: VisionConfirmDialogProps) {
  const [selectedPages, setSelectedPages] = useState<number[]>([]);

  useEffect(() => {
    if (target) {
      setSelectedPages([...target.scannedPages]);
    } else {
      setSelectedPages([]);
    }
  }, [target]);

  const totalDetected = target?.scannedPages.length ?? 0;
  const activeCount = selectedPages.length;
  const estCost = (activeCount * 0.0045).toFixed(4);

  const togglePage = (pageNo: number) => {
    setSelectedPages((prev) =>
      prev.includes(pageNo)
        ? prev.filter((p) => p !== pageNo)
        : [...prev, pageNo].sort((a, b) => a - b)
    );
  };

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md" data-testid="vision-confirm-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Eye className="h-4 w-4 text-warning" strokeWidth={1.7} aria-hidden="true" />
            确认启用多模态视觉兜底解析
          </DialogTitle>
          <DialogDescription>
            {target?.source === 'sse'
              ? '后台实时解析检测到扫描页或低文本密度图表页，请确认需调用视觉模型的页码（按 SHA-256 永久缓存）。'
              : '系统检测到扫描页或低文本密度图表页，仅对所选页面调用视觉模型并按 SHA-256 永久缓存。'}
          </DialogDescription>
        </DialogHeader>

        {target && (
          <div className="space-y-3 text-xs">
            <div className="rounded-md border border-border bg-canvas/70 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground truncate">{target.documentName}</span>
                <Badge variant="warning">
                  已选 {activeCount} / {totalDetected} 页
                </Badge>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>点击页码可按需勾选待识别扫描页：</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedPages(
                        activeCount === totalDetected ? [] : [...target.scannedPages]
                      )
                    }
                    className="font-medium text-accent hover:underline cursor-pointer"
                  >
                    {activeCount === totalDetected ? '全不选' : '全选全部扫描页'}
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {target.scannedPages.map((p) => {
                    const checked = selectedPages.includes(p);
                    return (
                      <button
                        key={p}
                        type="button"
                        aria-pressed={checked}
                        onClick={() => togglePage(p)}
                        className={cn(
                          'rounded border px-2 py-0.5 font-mono text-[10.5px] tabular-nums transition-colors cursor-pointer',
                          checked
                            ? 'border-accent bg-accent-soft text-accent font-semibold'
                            : 'border-border bg-elevated text-muted-foreground hover:border-border-strong'
                        )}
                      >
                        P.{p}
                      </button>
                    );
                  })}
                </div>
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
            disabled={!target || activeCount === 0 || submitting}
            onClick={() => target && onConfirm(target, selectedPages)}
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            确认调用视觉识别 ({activeCount} 页)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
