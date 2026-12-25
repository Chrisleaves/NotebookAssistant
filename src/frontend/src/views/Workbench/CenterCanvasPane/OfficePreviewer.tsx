import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { fetchSourcePreview, reindexSource } from '@/api/endpoints/tree';
import { buildAuthorizedUrl } from '@/api/client';
import { isTauriRuntime, openWithDefaultApp } from '@/api/tauriBridge';
import { useI18n } from '@/i18n';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { FileTypeBadgeIcon } from '@/components/FileTypeBadgeIcon';
import { PdfCitationViewer } from '@/views/Workbench/CenterCanvasPane/PdfCitationViewer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

const REMARK_PLUGINS = [remarkGfm];

interface OfficePreviewerProps {
  notebookId: string;
  documentId: string;
  fileExt: string;
  relPath?: string;
}

export function OfficePreviewer({
  notebookId,
  documentId,
  fileExt,
  relPath,
}: OfficePreviewerProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const targetCitation = useWorkbenchStore((s) => s.targetCitation);
  const [highlightedUnitId, setHighlightedUnitId] = useState<string | null>(null);
  const unitRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const isPpt = fileExt === '.pptx';
  const previewQuery = useQuery({
    queryKey: ['preview', notebookId, documentId],
    queryFn: () =>
      fetchSourcePreview(notebookId, documentId, isPpt ? { unitsMode: 'page_summary' } : undefined),
    gcTime: 30_000,
  });

  const retryRenderMutation = useMutation({
    mutationFn: () =>
      reindexSource(notebookId, documentId, { enable_vision: false, skip_vision_confirm: true }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['preview', notebookId, documentId] });
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
    },
    onError: (err: Error) => {
      void queryClient.invalidateQueries({ queryKey: ['preview', notebookId, documentId] });
      pushToast('重新渲染失败', 'error', err.message);
    },
  });

  const preview = previewQuery.data;

  const handleOpenWithDefaultApp = useCallback(async () => {
    if (!preview) return;
    const targetPath = preview.abs_path || relPath || '';
    if (isTauriRuntime() && targetPath) {
      try {
        const opened = await openWithDefaultApp(targetPath);
        if (opened) {
          pushToast('已调用系统默认软件打开原文件', 'info', preview.name);
          return;
        }
      } catch (err) {
        pushToast('调用系统默认软件失败', 'error', (err as Error).message);
        return;
      }
    }

    if (!preview.raw_url) {
      pushToast('纯浏览器模式下请前往本地目录打开原文件', 'info', targetPath || preview.name);
      return;
    }
    try {
      const { url, token } = await buildAuthorizedUrl(preview.raw_url);
      const isDirect = url.startsWith('blob:') || url.startsWith('data:');
      const res = await fetch(
        url,
        isDirect ? undefined : { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      try {
        a.href = blobUrl;
        a.download = preview.name;
        document.body.appendChild(a);
        a.click();
      } finally {
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 2_000);
      }
      pushToast('已下载原文件，桌面端将直接调用默认软件打开', 'info', preview.name);
    } catch (err) {
      pushToast('获取原文件失败', 'error', (err as Error).message);
    }
  }, [preview, relPath]);

  // Page-level citation scroll & pulse highlight (for DOCX)
  useEffect(() => {
    if (!targetCitation || targetCitation.document_id !== documentId || !preview) return;
    if (isPpt) return;

    const units = preview.units;
    const matched =
      units.find((u) => u.page_no === targetCitation.page_no) ||
      units.find((u) => u.unit_id === targetCitation.unit_id) ||
      units.find((u) => u.anchor_code === targetCitation.anchor_code);
    if (!matched) return;

    setHighlightedUnitId(matched.unit_id);
    const el = unitRefs.current.get(matched.unit_id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    useWorkbenchStore.getState().clearTargetCitation();
    const timer = window.setTimeout(() => setHighlightedUnitId(null), 3200);
    return () => window.clearTimeout(timer);
  }, [targetCitation, documentId, isPpt, preview]);

  if (previewQuery.isLoading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center text-[0.9rem] text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin text-accent" aria-hidden="true" />
        <span>{isPpt ? '正在加载幻灯片预览...' : '正在加载结构化文档预览...'}</span>
      </div>
    );
  }

  if (previewQuery.isError && !preview) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <AlertTriangle className="h-6 w-6 text-warning" aria-hidden="true" />
        <div className="text-[15px] font-semibold text-foreground">{t('common.loadFailed')}</div>
        <p className="max-w-sm text-[13px] text-muted-foreground">
          {(previewQuery.error as Error | null)?.message || '无法加载文档预览内容'}
        </p>
        <Button size="sm" variant="outline" onClick={() => void previewQuery.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    );
  }

  if (!preview) {
    return (
      <div className="flex h-full items-center justify-center text-[0.9rem] text-muted-foreground">
        暂无可预览内容
      </div>
    );
  }

  // Streamlined PPTX Viewer: high-fidelity slides directly, or explicit render-failed state
  if (isPpt) {
    if (preview.rendered_pdf_url) {
      return (
        <PdfCitationViewer
          notebookId={notebookId}
          documentId={documentId}
          mode="pptx"
          pdfUrlOverride={preview.rendered_pdf_url}
          previewOverride={preview}
        />
      );
    }

    const missingEngine = Boolean(preview.render_missing_engine);

    return (
      <div
        data-testid="pptx-render-failed"
        className="flex h-full min-w-0 flex-col bg-canvas"
      >
        <div className="flex min-h-[42px] shrink-0 items-center justify-between gap-2 border-b border-border bg-elevated px-4 py-1.5 text-[0.875rem]">
          <div className="flex items-center gap-2 min-w-0">
            <FileTypeBadgeIcon
              ext={fileExt}
              name={preview.name}
              className="h-[1.45rem] w-[1.45rem]"
            />
            <span className="truncate font-medium text-foreground">{preview.name}</span>
            <Badge variant="neutral" className="font-mono tabular-nums shrink-0">
              {t('pdf.totalPages', { count: preview.page_count })}
            </Badge>
          </div>
        </div>

        <div
          data-testid={missingEngine ? 'pptx-missing-engine' : undefined}
          className="flex flex-1 flex-col items-center justify-center gap-3.5 px-6 text-center"
        >
          <div
            className={cn(
              'flex h-12 w-12 items-center justify-center rounded-2xl border',
              missingEngine
                ? 'border-accent/25 bg-accent/10 text-accent'
                : 'border-destructive/25 bg-destructive-bg/70 text-destructive'
            )}
          >
            {missingEngine ? (
              <Download className="h-6 w-6" strokeWidth={1.7} aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-6 w-6" strokeWidth={1.7} aria-hidden="true" />
            )}
          </div>
          <div className="space-y-1.5 max-w-md">
            <h3 className="text-[1rem] font-semibold text-foreground">
              {missingEngine ? t('pdf.missingPptEngineTitle') : t('pdf.renderFailed')}
            </h3>
            <p className="text-[0.86rem] leading-relaxed text-muted-foreground">
              {missingEngine ? t('pdf.missingPptEngineDesc') : t('pdf.renderFailedDesc')}
            </p>
          </div>
          {missingEngine && (
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <Badge variant="neutral">Microsoft PowerPoint</Badge>
              <Badge variant="neutral">WPS Office</Badge>
              <Badge variant="neutral">LibreOffice</Badge>
            </div>
          )}
          <Button
            variant="outline"
            size="sm"
            data-testid="pptx-retry-render-btn"
            disabled={retryRenderMutation.isPending || previewQuery.isFetching}
            onClick={() => retryRenderMutation.mutate()}
          >
            {retryRenderMutation.isPending || previewQuery.isFetching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {t('pdf.retryRender')}
          </Button>
        </div>
      </div>
    );
  }

  const totalImages = preview.media_images?.length ?? 0;

  return (
    <div
      data-testid="docx-structured-viewer"
      className="flex h-full min-w-0 flex-col bg-canvas"
    >
      {/* Header */}
      <div className="flex min-h-[42px] flex-wrap shrink-0 items-center justify-between gap-2 border-b border-border bg-elevated px-4 py-1.5 text-[13px]">
        <div className="flex items-center gap-2 min-w-0">
          <FileTypeBadgeIcon
            ext={fileExt}
            name={preview.name}
            className="h-[1.45rem] w-[1.45rem]"
          />
          <span className="truncate font-medium text-foreground">{preview.name}</span>
          <Badge variant="neutral" className="font-mono tabular-nums shrink-0">
            约 {preview.page_count} 页
          </Badge>
          {totalImages > 0 && (
            <Badge variant="accent" className="font-mono tabular-nums shrink-0">
              <ImageIcon className="h-3 w-3" aria-hidden="true" />
              {totalImages} 张配图
            </Badge>
          )}
        </div>
        <Button
          variant="outline"
          size="xs"
          onClick={() => void handleOpenWithDefaultApp()}
          title="使用系统默认软件打开原文档"
        >
          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>用默认软件打开</span>
        </Button>
      </div>

      {/* Document Content: Word (.docx) Structured Text Paper Sheet */}
      <div className="min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-7">
        <div className="mx-auto max-w-3xl rounded-2xl border border-border bg-elevated px-6 py-6 sm:px-9 sm:py-8 shadow-card space-y-5">
          {preview.units.map((unit) => {
            const active = highlightedUnitId === unit.unit_id;
            return (
              <div
                key={unit.unit_id}
                ref={(el) => {
                  if (el) unitRefs.current.set(unit.unit_id, el);
                  else unitRefs.current.delete(unit.unit_id);
                }}
                data-unit-id={unit.unit_id}
                style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 220px' }}
                className={cn(
                  'rounded-xl border border-transparent p-3.5 -mx-3.5 transition-all',
                  active && 'unit-highlight-active animate-citation-pulse'
                )}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-[16px] font-semibold text-foreground">{unit.heading_path}</h3>
                  <span className="shrink-0 font-mono text-[12px] text-muted-foreground tabular-nums">
                    第 {unit.page_no} 页
                  </span>
                </div>
                <div className="nb-prose overflow-x-auto text-[15.5px] leading-[1.78]">
                  <ReactMarkdown remarkPlugins={REMARK_PLUGINS}>{unit.content}</ReactMarkdown>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
