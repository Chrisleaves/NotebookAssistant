import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';
import { useAppStore } from '@/stores/useAppStore';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

export const APP_DISPLAY_VERSION = 'v0.0.14';

export function BrandVersionMenu() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const backendStatus = useAppStore((s) => s.backendStatus);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} data-no-drag="true" className="relative flex shrink-0 items-center">
      <button
        type="button"
        data-testid="brand-version-trigger"
        aria-label="NotebookAssistant 版本信息"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={t('nav.versionCardTitle')}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'group inline-flex h-8 items-center gap-1 rounded-lg px-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          open ? 'bg-muted/90' : 'hover:bg-muted/75'
        )}
      >
        <BrandLogo className="h-7 w-7 shrink-0 rounded-lg shadow-subtle" />
        <ChevronDown
          className={cn(
            'h-3 w-3 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:text-foreground',
            open && 'rotate-180 text-foreground'
          )}
          strokeWidth={1.85}
          aria-hidden="true"
        />
      </button>

      {/* Smooth Downward-Expanding Version Card (CSS Grid + Spring Transform) */}
      <div
        data-testid="brand-version-popover"
        data-state={open ? 'open' : 'closed'}
        aria-hidden={!open}
        className={cn(
          'absolute left-0 top-[calc(100%+7px)] z-50 grid w-[248px] origin-top-left transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
          open
            ? 'grid-rows-[1fr] opacity-100 translate-y-0 scale-100 pointer-events-auto'
            : 'grid-rows-[0fr] opacity-0 -translate-y-1.5 scale-[0.97] pointer-events-none'
        )}
      >
        <div className="overflow-hidden rounded-xl border border-border bg-elevated/98 shadow-popover backdrop-blur-md">
          <div className="p-3.5 space-y-3">
            <div className="flex items-center gap-2.5">
              <BrandLogo className="h-9 w-9 shrink-0 rounded-xl shadow-subtle" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[0.96rem] font-bold tracking-tight text-foreground">
                  NotebookAssistant
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border/80 bg-sidebar/75 px-3 py-2 text-[12.5px]">
              <span className="text-secondary-foreground">{t('nav.currentVersion')}</span>
              <span
                data-testid="app-version-badge"
                className="rounded-md bg-accent-soft px-2 py-0.5 font-mono text-[12px] font-semibold text-accent tabular-nums"
              >
                {APP_DISPLAY_VERSION}
              </span>
            </div>

            <div className="flex items-center justify-between px-0.5 text-[12px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={cn(
                    'h-2 w-2 rounded-full',
                    backendStatus === 'ready'
                      ? 'bg-grounding-zeroloss'
                      : backendStatus === 'offline'
                        ? 'bg-destructive'
                        : 'bg-warning'
                  )}
                />
                {t('nav.localService')} ·{' '}
                {backendStatus === 'ready'
                  ? t('nav.serviceReady')
                  : backendStatus === 'offline'
                    ? t('nav.serviceOffline')
                    : t('nav.serviceConnecting')}
              </span>
              <span className="font-mono text-[11.5px] opacity-80">Windows</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
