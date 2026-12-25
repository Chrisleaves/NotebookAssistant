import { ArrowUpCircle, Loader2, RotateCw } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { formatBytes, formatVersionTag } from '@/api/endpoints/updater';
import { useUpdateStore } from '@/stores/useUpdateStore';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

export function UpdateCapsule() {
  const { t } = useI18n();
  const { status, availableRelease, downloadProgress, readyVersion } = useUpdateStore(
    useShallow((s) => ({
      status: s.status,
      availableRelease: s.availableRelease,
      downloadProgress: s.downloadProgress,
      readyVersion: s.readyVersion,
    }))
  );
  const { startBackgroundDownload, requestApplyVersion, setRollbackModalOpen } =
    useUpdateStore.getState();

  if (
    status !== 'available' &&
    status !== 'downloading' &&
    status !== 'ready' &&
    status !== 'applying'
  ) {
    return null;
  }

  const versionTag = formatVersionTag(
    readyVersion || availableRelease?.version || downloadProgress?.version || ''
  );

  if (status === 'available') {
    const label = t('update.capsuleUpdateTitle', { version: versionTag });
    return (
      <button
        type="button"
        data-no-drag="true"
        data-testid="topbar-update-capsule"
        data-update-state="available"
        aria-label={label}
        title={label}
        onClick={() => void startBackgroundDownload()}
        className={cn(
          'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-accent px-3 text-[12.5px] font-medium text-accent-foreground shadow-subtle',
          'transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-accent-hover active:scale-[0.98]',
          'animate-[ink-menu-enter_180ms_cubic-bezier(0.22,1,0.36,1)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
        )}
      >
        <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
        <span className="whitespace-nowrap">{t('update.capsuleUpdate')}</span>
      </button>
    );
  }

  if (status === 'downloading') {
    const pct = Math.max(0, Math.min(100, Math.round(downloadProgress?.percent ?? 0)));
    const detailParts: string[] = [
      t('update.capsuleDownloadingTitle', { version: versionTag, percent: pct }),
    ];
    if (downloadProgress && downloadProgress.totalBytes > 0) {
      detailParts.push(
        `${formatBytes(downloadProgress.downloadedBytes)} / ${formatBytes(downloadProgress.totalBytes)}`
      );
    }
    if (downloadProgress && downloadProgress.speedBytesPerSec > 0) {
      detailParts.push(`${formatBytes(downloadProgress.speedBytesPerSec)}/s`);
    }
    const tooltip = detailParts.join(' · ');

    return (
      <button
        type="button"
        data-no-drag="true"
        data-testid="topbar-update-capsule"
        data-update-state="downloading"
        aria-label={tooltip}
        title={tooltip}
        onClick={() => setRollbackModalOpen(true)}
        className={cn(
          'relative inline-flex h-7 min-w-[94px] shrink-0 items-center justify-center gap-1.5 overflow-hidden rounded-full',
          'border border-accent/55 bg-accent-soft px-3 text-[12.5px] font-semibold text-accent dark:text-foreground shadow-subtle',
          'transition-colors hover:border-accent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
        )}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 bg-accent/20 transition-[width] duration-200 ease-out"
          style={{ width: `${pct}%` }}
        />
        <span
          data-testid="update-capsule-progress-bar"
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-0 h-[2.5px] bg-accent transition-[width] duration-200 ease-out"
          style={{ width: `${pct}%` }}
        />
        <Loader2
          className="relative z-10 h-3.5 w-3.5 shrink-0 animate-spin text-accent"
          strokeWidth={2}
          aria-hidden="true"
        />
        <span className="relative z-10 whitespace-nowrap tabular-nums">
          {t('update.capsuleDownloading', { percent: pct })}
        </span>
      </button>
    );
  }

  const isApplying = status === 'applying';
  const readyLabel = t('update.capsuleRestartTitle', { version: versionTag });
  return (
    <button
      type="button"
      data-no-drag="true"
      data-testid="topbar-update-capsule"
      data-update-state={status}
      disabled={isApplying}
      aria-label={readyLabel}
      title={readyLabel}
      onClick={() => {
        if (readyVersion) void requestApplyVersion(readyVersion);
      }}
      className={cn(
        'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-accent px-3 text-[12.5px] font-medium text-accent-foreground shadow-subtle',
        'transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-accent-hover active:scale-[0.98]',
        'disabled:opacity-75 disabled:cursor-wait cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
      )}
    >
      {isApplying ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={2} aria-hidden="true" />
      ) : (
        <RotateCw className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
      )}
      <span className="whitespace-nowrap">
        {isApplying ? t('update.capsuleApplying') : t('update.capsuleRestart')}
      </span>
    </button>
  );
}
