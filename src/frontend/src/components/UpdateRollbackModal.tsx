import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  ChevronRight,
  FolderOpen,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  compareSemver,
  formatBytes,
  formatVersionTag,
  normalizeVersion,
  openUpdateCacheDir,
} from '@/api/endpoints/updater';
import { useUpdateStore } from '@/stores/useUpdateStore';
import { useI18n } from '@/i18n';
import { pushToast } from '@/components/ui/toast';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export function UpdateRollbackModal() {
  const { t } = useI18n();
  const [mirrorExpanded, setMirrorExpanded] = useState(false);

  const {
    currentVersion,
    status,
    availableRelease,
    downloadProgress,
    readyVersion,
    cachedUpdates,
    updateDirPath,
    maxCachedCount,
    rollbackModalOpen,
    pendingDirtyRestartVersion,
    mirrorPrefix,
  } = useUpdateStore(
    useShallow((s) => ({
      currentVersion: s.currentVersion,
      status: s.status,
      availableRelease: s.availableRelease,
      downloadProgress: s.downloadProgress,
      readyVersion: s.readyVersion,
      cachedUpdates: s.cachedUpdates,
      updateDirPath: s.updateDirPath,
      maxCachedCount: s.maxCachedCount,
      rollbackModalOpen: s.rollbackModalOpen,
      pendingDirtyRestartVersion: s.pendingDirtyRestartVersion,
      mirrorPrefix: s.mirrorPrefix,
    }))
  );

  const {
    checkManually,
    startBackgroundDownload,
    cancelDownload,
    requestApplyVersion,
    clearPendingDirtyRestart,
    setRollbackModalOpen,
    setMirrorPrefix,
  } = useUpdateStore.getState();

  const isOpen = rollbackModalOpen || Boolean(pendingDirtyRestartVersion);
  const currentNorm = normalizeVersion(currentVersion);
  const pct = Math.max(0, Math.min(100, Math.round(downloadProgress?.percent ?? 0)));

  const handleOpenFolder = async () => {
    const ok = await openUpdateCacheDir(updateDirPath);
    if (!ok) {
      pushToast(t('update.openFolder'), 'info', updateDirPath || 'update/');
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(next) => setRollbackModalOpen(next)}>
      <DialogContent
        data-testid="update-rollback-modal"
        className="max-w-[540px] bg-elevated p-5"
        style={{ backgroundColor: 'hsl(var(--surface-elevated))' }}
      >
        <DialogHeader className="mb-3">
          <DialogTitle className="flex items-center gap-2 text-[1.02rem]">
            <History className="h-[18px] w-[18px] text-accent" strokeWidth={1.85} aria-hidden="true" />
            <span>{t('update.modalTitle')}</span>
          </DialogTitle>
          <DialogDescription className="sr-only">{t('update.modalTitle')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Dirty-tab save guard confirmation banner */}
          {pendingDirtyRestartVersion && (
            <div
              data-testid="update-dirty-confirm-banner"
              className="rounded-xl border border-warning-border bg-warning-bg p-3.5 space-y-2.5"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                  strokeWidth={2}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-[13.5px] font-semibold text-foreground">
                    {t('update.dirtyWarnTitle')}
                  </div>
                  <p className="text-[12.5px] leading-relaxed text-secondary-foreground">
                    {t('update.dirtyWarnDesc')}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    clearPendingDirtyRestart();
                    setRollbackModalOpen(false);
                  }}
                >
                  {t('update.dirtySaveFirst')}
                </Button>
                <Button
                  size="sm"
                  variant="default"
                  data-testid="update-dirty-force-restart-btn"
                  onClick={() =>
                    void requestApplyVersion(pendingDirtyRestartVersion, { ignoreDirty: true })
                  }
                >
                  {t('update.dirtyForceRestart')}
                </Button>
              </div>
            </div>
          )}

          {/* Current Version + Primary Update Status / Action */}
          <div className="rounded-xl border border-border bg-sidebar p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-[13px] font-medium text-secondary-foreground">
                  {t('update.currentTag')}
                </span>
                <span className="rounded-md bg-accent-soft px-2 py-0.5 font-mono text-[12.5px] font-semibold text-accent tabular-nums">
                  {formatVersionTag(currentVersion)}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {status === 'available' && availableRelease && (
                  <Button
                    size="sm"
                    variant="default"
                    data-testid="modal-download-update-btn"
                    onClick={() => void startBackgroundDownload()}
                  >
                    <ArrowUpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('update.downloadNowBtn', {
                      version: formatVersionTag(availableRelease.version),
                    })}
                  </Button>
                )}

                {status === 'downloading' && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-testid="modal-cancel-download-btn"
                    onClick={() => cancelDownload()}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('update.cancelDownload')}
                  </Button>
                )}

                {(status === 'ready' || status === 'applying') && readyVersion && (
                  <Button
                    size="sm"
                    variant="default"
                    disabled={status === 'applying'}
                    data-testid="modal-restart-update-btn"
                    onClick={() => void requestApplyVersion(readyVersion)}
                  >
                    {status === 'applying' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {status === 'applying'
                      ? t('update.capsuleApplying')
                      : t('update.capsuleRestart')}
                  </Button>
                )}

                {(status === 'idle' ||
                  status === 'checking' ||
                  status === 'up-to-date' ||
                  status === 'error') && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={status === 'checking'}
                    data-testid="modal-check-update-btn"
                    onClick={() => void checkManually()}
                  >
                    {status === 'checking' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {status === 'checking' ? t('update.checkingBtn') : t('update.checkBtn')}
                  </Button>
                )}
              </div>
            </div>

            {/* Live Silent Download Progress Bar */}
            {status === 'downloading' && downloadProgress && (
              <div data-testid="modal-download-progress" className="space-y-1.5">
                <div className="flex items-center justify-between text-[12px] text-secondary-foreground tabular-nums">
                  <span>
                    {formatVersionTag(downloadProgress.version)} · {pct}%
                  </span>
                  <span>
                    {downloadProgress.totalBytes > 0
                      ? `${formatBytes(downloadProgress.downloadedBytes)} / ${formatBytes(downloadProgress.totalBytes)}`
                      : formatBytes(downloadProgress.downloadedBytes)}
                    {downloadProgress.speedBytesPerSec > 0
                      ? ` · ${formatBytes(downloadProgress.speedBytesPerSec)}/s`
                      : ''}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-200 ease-out"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            )}

            {/* Available Release Notes Preview */}
            {availableRelease && (
              <div className="rounded-lg border border-border/80 bg-elevated px-3 py-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[12.5px] font-semibold text-foreground">
                  <span>
                    {t('update.latestFound', {
                      version: formatVersionTag(availableRelease.version),
                    })}
                  </span>
                  {availableRelease.assetSizeBytes > 0 && (
                    <span className="font-mono text-[11.5px] font-normal text-muted-foreground tabular-nums">
                      {formatBytes(availableRelease.assetSizeBytes)}
                    </span>
                  )}
                </div>
                {availableRelease.notes && (
                  <div className="max-h-24 overflow-y-auto whitespace-pre-wrap text-[12px] leading-relaxed text-secondary-foreground">
                    {availableRelease.notes}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Local update/ Cache & Rollback List (max 5 versions) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13px] font-semibold text-foreground">
                {t('update.historyTitle', { max: maxCachedCount })}
              </h3>
              <button
                type="button"
                data-testid="open-update-dir-btn"
                onClick={() => void handleOpenFolder()}
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium text-secondary-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('update.openFolder')}</span>
              </button>
            </div>

            {cachedUpdates.length === 0 ? (
              <div
                data-testid="cached-updates-empty"
                className="rounded-xl border border-dashed border-border-strong/75 bg-sidebar/60 px-4 py-6 text-center text-[12.5px] text-muted-foreground"
              >
                {t('update.historyEmpty')}
              </div>
            ) : (
              <div
                data-testid="cached-updates-list"
                className="max-h-56 overflow-y-auto space-y-2 pr-0.5"
              >
                {cachedUpdates.map((item) => {
                  const itemNorm = normalizeVersion(item.version);
                  const isCurrent = itemNorm === currentNorm;
                  const isOlder = compareSemver(item.version, currentVersion) < 0;
                  const dateLabel = item.downloaded_at
                    ? new Date(item.downloaded_at).toLocaleDateString()
                    : '';

                  return (
                    <div
                      key={itemNorm}
                      data-testid={`cached-update-row-${itemNorm}`}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border bg-sidebar px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[13px] font-semibold text-foreground tabular-nums">
                            {formatVersionTag(item.version)}
                          </span>
                          {item.sha256 && (
                            <span
                              title={`SHA-256: ${item.sha256}`}
                              className="inline-flex items-center gap-0.5 text-[11px] text-grounding-zeroloss"
                            >
                              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            </span>
                          )}
                          <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                            {formatBytes(item.size_bytes)}
                          </span>
                          {dateLabel && (
                            <span className="text-[11.5px] text-muted-foreground tabular-nums">
                              · {dateLabel}
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[11.5px] text-muted-foreground">
                          {item.notes || item.filename}
                        </div>
                      </div>

                      {isCurrent ? (
                        <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11.5px] font-semibold text-accent">
                          {t('update.currentBadge')}
                        </span>
                      ) : (
                        <Button
                          size="sm"
                          variant={isOlder ? 'outline' : 'default'}
                          disabled={status === 'applying'}
                          data-testid={`rollback-apply-${itemNorm}`}
                          onClick={() => void requestApplyVersion(item.version)}
                          className="shrink-0 h-7 px-2.5 text-[12px]"
                        >
                          {isOlder ? (
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <RotateCw className="h-3 w-3" aria-hidden="true" />
                          )}
                          {isOlder ? t('update.rollbackBtn') : t('update.switchBtn')}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Collapsible Optional Mirror Prefix */}
          <div className="border-t border-border/80 pt-2.5">
            <button
              type="button"
              data-testid="update-mirror-toggle-btn"
              onClick={() => setMirrorExpanded((v) => !v)}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            >
              <ChevronRight
                className={cn(
                  'h-3.5 w-3.5 transition-transform duration-150',
                  mirrorExpanded && 'rotate-90'
                )}
                aria-hidden="true"
              />
              <span>{t('update.mirrorToggle')}</span>
            </button>
            {mirrorExpanded && (
              <div className="mt-2">
                <input
                  type="text"
                  data-testid="update-mirror-input"
                  value={mirrorPrefix}
                  onChange={(e) => setMirrorPrefix(e.target.value)}
                  placeholder={t('update.mirrorPlaceholder')}
                  className="h-8 w-full rounded-lg border border-border-strong/80 bg-elevated px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="mt-4">
          <Button variant="outline" size="sm" onClick={() => setRollbackModalOpen(false)}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
