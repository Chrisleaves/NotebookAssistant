import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpCircle,
  ChevronDown,
  History,
  Loader2,
  RefreshCw,
  RotateCw,
  Sparkles,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { BrandLogo } from '@/components/BrandLogo';
import { formatVersionTag } from '@/api/endpoints/updater';
import { APP_DISPLAY_VERSION } from '@/lib/appVersion';
import { useAppStore } from '@/stores/useAppStore';
import { useUpdateStore } from '@/stores/useUpdateStore';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

export { APP_DISPLAY_VERSION };

export function BrandVersionMenu() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [anchorPos, setAnchorPos] = useState<{ top: number; left: number }>({
    top: 48,
    left: 14,
  });
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const { status, availableRelease, downloadProgress, readyVersion, cachedCount, maxCachedCount } =
    useUpdateStore(
      useShallow((s) => ({
        status: s.status,
        availableRelease: s.availableRelease,
        downloadProgress: s.downloadProgress,
        readyVersion: s.readyVersion,
        cachedCount: s.cachedUpdates.length,
        maxCachedCount: s.maxCachedCount,
      }))
    );

  const {
    checkManually,
    startBackgroundDownload,
    requestApplyVersion,
    refreshCachedUpdates,
    setRollbackModalOpen,
  } = useUpdateStore.getState();

  const updateAnchorPosition = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    setAnchorPos({
      top: Math.round(rect.bottom + 7),
      left: Math.max(8, Math.round(rect.left)),
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    updateAnchorPosition();
    void refreshCachedUpdates();

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        (wrapRef.current && wrapRef.current.contains(target)) ||
        (popoverRef.current && popoverRef.current.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', updateAnchorPosition);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', updateAnchorPosition);
    };
  }, [open, refreshCachedUpdates, updateAnchorPosition]);

  const handlePrimaryUpdateAction = async () => {
    if (status === 'available') {
      setOpen(false);
      void startBackgroundDownload();
      return;
    }
    if (status === 'downloading') {
      setOpen(false);
      setRollbackModalOpen(true);
      return;
    }
    if (status === 'ready' && readyVersion) {
      setOpen(false);
      void requestApplyVersion(readyVersion);
      return;
    }
    const result = await checkManually();
    if (result === 'available') {
      setOpen(false);
    }
  };

  const pct = Math.max(0, Math.min(100, Math.round(downloadProgress?.percent ?? 0)));
  const isBusy = status === 'checking' || status === 'applying';
  const isAccentAction = status === 'available' || status === 'ready';

  const popoverNode = (
    <div
      ref={popoverRef}
      data-testid="brand-version-popover"
      data-state={open ? 'open' : 'closed'}
      aria-hidden={!open}
      style={{ top: anchorPos.top, left: anchorPos.left }}
      className={cn(
        'fixed z-[60] grid w-[256px] origin-top-left transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
        open
          ? 'grid-rows-[1fr] opacity-100 translate-y-0 scale-100 pointer-events-auto'
          : 'grid-rows-[0fr] opacity-0 -translate-y-1.5 scale-[0.97] pointer-events-none'
      )}
    >
      <div
        data-testid="brand-version-card"
        className="overflow-hidden rounded-xl border border-border-strong/75 bg-elevated text-foreground shadow-popover"
        style={{ backgroundColor: 'hsl(var(--surface-elevated))' }}
      >
        <div className="p-3.5 space-y-3">
          <div className="flex items-center gap-2.5">
            <BrandLogo className="h-9 w-9 shrink-0 rounded-xl shadow-subtle" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[0.96rem] font-bold tracking-tight text-foreground">
                NotebookAssistant
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border bg-sidebar px-3 py-2 text-[12.5px]">
            <span className="text-secondary-foreground">{t('nav.currentVersion')}</span>
            <span
              data-testid="app-version-badge"
              className="rounded-md bg-accent-soft px-2 py-0.5 font-mono text-[12px] font-semibold text-accent tabular-nums"
            >
              {APP_DISPLAY_VERSION}
            </span>
          </div>

          <div className="space-y-1.5">
            <button
              type="button"
              tabIndex={open ? 0 : -1}
              disabled={isBusy}
              data-testid="manual-check-update-btn"
              onClick={() => void handlePrimaryUpdateAction()}
              className={cn(
                'flex h-9 w-full items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors cursor-pointer',
                'disabled:opacity-65 disabled:cursor-wait focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isAccentAction
                  ? 'bg-accent text-accent-foreground hover:bg-accent-hover shadow-subtle'
                  : status === 'downloading'
                    ? 'border border-accent/45 bg-accent-soft text-accent hover:border-accent'
                    : 'border border-border-strong/75 bg-sidebar text-foreground hover:bg-muted'
              )}
            >
              {status === 'checking' || status === 'applying' || status === 'downloading' ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              ) : status === 'available' ? (
                <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : status === 'ready' ? (
                <RotateCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
              )}
              <span className="truncate tabular-nums">
                {status === 'checking'
                  ? t('update.checkingBtn')
                  : status === 'available' && availableRelease
                    ? t('update.downloadNowBtn', {
                        version: formatVersionTag(availableRelease.version),
                      })
                    : status === 'downloading'
                      ? t('update.capsuleDownloading', { percent: pct })
                      : status === 'ready'
                        ? t('update.capsuleRestart')
                        : status === 'applying'
                          ? t('update.capsuleApplying')
                          : t('update.checkBtn')}
              </span>
            </button>

            <button
              type="button"
              tabIndex={open ? 0 : -1}
              data-testid="open-release-notes-btn"
              onClick={() => {
                setOpen(false);
                useAppStore.getState().setReleaseNotesOpen(true);
              }}
              className="flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-[12px] text-secondary-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <span>更新日志</span>
              </span>
            </button>

            <button
              type="button"
              tabIndex={open ? 0 : -1}
              data-testid="open-rollback-modal-btn"
              onClick={() => {
                setOpen(false);
                setRollbackModalOpen(true);
              }}
              className="flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-[12px] text-secondary-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="inline-flex items-center gap-1.5">
                <History className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <span>{t('update.rollbackEntry')}</span>
              </span>
              {cachedCount > 0 && (
                <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                  {cachedCount}/{maxCachedCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div ref={wrapRef} data-no-drag="true" className="relative flex shrink-0 items-center">
      <button
        type="button"
        data-testid="brand-version-trigger"
        aria-label="NotebookAssistant 版本信息"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={t('nav.versionCardTitle')}
        onClick={() => {
          updateAnchorPosition();
          setOpen((v) => !v);
        }}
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

      {typeof document !== 'undefined' ? createPortal(popoverNode, document.body) : null}
    </div>
  );
}
