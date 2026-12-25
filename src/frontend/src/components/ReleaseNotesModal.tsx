import { useMemo } from 'react';
import { Sparkles } from 'lucide-react';
import { APP_DISPLAY_VERSION } from '@/lib/appVersion';
import { getCurrentReleaseEntry } from '@/lib/releaseNotes';
import { useUpdateStore } from '@/stores/useUpdateStore';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { AnimatedModalBody } from '@/components/ui/AnimatedModalBody';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface ReleaseNotesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const CATEGORY_STYLE: Record<'新增' | '优化' | '修复', string> = {
  新增: 'bg-accent-soft text-accent',
  优化: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  修复: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
};

/**
 * Centered release changelog modal matching the clean sectioned card aesthetic
 * of AppSettingsModal — displays ONLY the current release's update notes.
 */
export function ReleaseNotesModal({ open, onOpenChange }: ReleaseNotesModalProps) {
  const availableRelease = useUpdateStore((s) => s.availableRelease);

  const entry = useMemo(
    () => getCurrentReleaseEntry(availableRelease),
    [availableRelease]
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-2xl p-0 overflow-hidden bg-elevated"
        style={{ backgroundColor: 'hsl(var(--surface-elevated))' }}
        data-testid="release-notes-modal"
      >
        <div className="border-b border-border px-6 pt-5 pb-3.5">
          <DialogHeader className="mb-0">
            <DialogTitle className="flex items-center gap-2 text-[16px]">
              <Sparkles
                className="h-[18px] w-[18px] text-accent"
                strokeWidth={1.7}
                aria-hidden="true"
              />
              <span>更新日志</span>
              <span className="ml-1 rounded-full bg-accent-soft px-2.5 py-0.5 font-mono text-[11.5px] font-semibold text-accent">
                {entry.version || APP_DISPLAY_VERSION}
              </span>
            </DialogTitle>
            <DialogDescription className="sr-only">
              查看本次版本的更新内容与体验优化
            </DialogDescription>
          </DialogHeader>
        </div>

        <AnimatedModalBody
          contentKey={`release-notes-${entry.version}`}
          maxHeightVh={0.72}
          innerClassName="px-6 py-5"
        >
          <div className="space-y-4">
            {/* Release Headline Banner Card */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas/60 px-4 py-3.5">
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-accent-foreground">
                  本次更新
                </span>
                <span className="text-[0.94rem] font-semibold text-foreground">
                  {entry.headline}
                </span>
              </div>
              <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
                {entry.date}
              </span>
            </div>

            {/* Sectioned Cards per Category (新增 / 优化 / 修复) */}
            {entry.sections.map((section) => (
              <section
                key={section.category}
                className="rounded-xl border border-border bg-canvas/60 p-4 space-y-2.5"
              >
                <span
                  className={cn(
                    'inline-flex items-center rounded-md px-2.5 py-0.5 text-[12px] font-semibold',
                    CATEGORY_STYLE[section.category]
                  )}
                >
                  {section.category}
                </span>
                <ul className="space-y-2 pl-1 text-[0.88rem] leading-relaxed text-foreground/90">
                  {section.items.map((line, i) => (
                    <li key={i} className="flex items-start gap-2.5">
                      <span
                        className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-accent/80"
                        aria-hidden="true"
                      />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </AnimatedModalBody>

        <div className="flex items-center justify-end border-t border-border bg-elevated px-6 py-3.5">
          <Button type="button" size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
