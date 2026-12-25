import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { APP_DISPLAY_VERSION } from '@/lib/appVersion';
import { getCurrentReleaseEntry, markVersionSeen } from '@/lib/releaseNotes';
import { useUpdateStore } from '@/stores/useUpdateStore';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface UpdateWhatsNewCardProps {
  open: boolean;
  onDismiss: () => void;
  onOpenDetails: () => void;
}

/**
 * Bottom-right persistent floating card shown once after the user updates
 * to a new version. Clicking either action plays a smooth retract animation
 * before closing.
 */
export function UpdateWhatsNewCard({
  open,
  onDismiss,
  onOpenDetails,
}: UpdateWhatsNewCardProps) {
  const availableRelease = useUpdateStore((s) => s.availableRelease);
  const [rendered, setRendered] = useState(open);
  const [phase, setPhase] = useState<'entering' | 'visible' | 'leaving'>('entering');

  useEffect(() => {
    if (open) {
      setRendered(true);
      setPhase('entering');
      const raf = window.requestAnimationFrame(() => {
        setPhase('visible');
      });
      return () => window.cancelAnimationFrame(raf);
    }
    return undefined;
  }, [open]);

  if (!rendered) return null;

  const entry = getCurrentReleaseEntry(availableRelease);

  const triggerRetract = (afterRetract: () => void) => {
    if (phase === 'leaving') return;
    markVersionSeen(APP_DISPLAY_VERSION);
    setPhase('leaving');
    window.setTimeout(() => {
      setRendered(false);
      afterRetract();
    }, 260);
  };

  return (
    <aside
      role="region"
      aria-label="版本更新摘要"
      data-testid="whats-new-card"
      data-phase={phase}
      className={cn(
        'fixed bottom-5 right-5 z-[115] w-[356px] max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-elevated p-4 shadow-popover transition-all duration-[260ms] ease-[cubic-bezier(0.32,0.72,0,1)]',
        phase === 'visible'
          ? 'translate-x-0 scale-100 opacity-100'
          : 'translate-x-[115%] scale-95 opacity-0 pointer-events-none'
      )}
      style={{ backgroundColor: 'hsl(var(--surface-elevated))' }}
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
          <Sparkles className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="text-[0.94rem] font-semibold text-foreground">
              已更新至 {entry.version}
            </h3>
            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
              新版本
            </span>
          </div>
          <p className="mt-0.5 text-[0.8rem] text-muted-foreground">{entry.headline}</p>
        </div>
      </div>

      <ul className="mt-3 space-y-1.5 rounded-xl border border-border/80 bg-canvas/65 px-3 py-2.5 text-[0.82rem] leading-relaxed text-secondary-foreground">
        {entry.briefHighlights.slice(0, 3).map((item, idx) => (
          <li key={idx} className="flex items-start gap-2">
            <span
              className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
              aria-hidden="true"
            />
            <span>{item}</span>
          </li>
        ))}
      </ul>

      <div className="mt-3.5 flex items-center justify-between gap-2 pt-0.5">
        <Button
          type="button"
          size="sm"
          data-testid="whats-new-detail-btn"
          className="h-8 rounded-lg bg-accent px-3.5 text-[0.82rem] font-medium text-accent-foreground hover:bg-accent/90"
          onClick={() =>
            triggerRetract(() => {
              onDismiss();
              onOpenDetails();
            })
          }
        >
          了解详细
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="whats-new-dismiss-btn"
          className="h-8 rounded-lg px-3 text-[0.82rem] text-secondary-foreground hover:text-foreground"
          onClick={() => triggerRetract(onDismiss)}
        >
          我知道了
        </Button>
      </div>
    </aside>
  );
}
