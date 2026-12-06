import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertTriangle,
  Crosshair,
  ListTree,
  Loader2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { fetchSourcePreview } from '@/api/endpoints/tree';
import { buildAuthorizedUrl } from '@/api/client';
import type { BBox, SourceUnit } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfCitationViewerProps {
  notebookId: string;
  documentId: string;
}

interface HighlightBox {
  pageNo: number;
  bbox: BBox;
  label: string;
  nonce: number;
}

interface PdfPageCanvasProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  highlight: HighlightBox | null;
  registerPageRef: (pageNo: number, el: HTMLDivElement | null) => void;
}

function PdfPageCanvas({
  pdf,
  pageNumber,
  scale,
  highlight,
  registerPageRef,
}: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 595 * scale, height: 842 * scale });

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    async function renderPage() {
      const page = await pdf.getPage(pageNumber);
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      setSize({ width: viewport.width, height: viewport.height });

      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      renderTask = page.render({ canvasContext: ctx, viewport });
      try {
        await renderTask.promise;
      } catch {
        // Ignore cancellation during rapid zoom
      }
    }

    void renderPage();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdf, pageNumber, scale]);

  const activeHighlight = highlight && highlight.pageNo === pageNumber ? highlight : null;

  return (
    <div
      ref={(el) => registerPageRef(pageNumber, el)}
      data-pdf-page={pageNumber}
      className="relative mx-auto mb-5 overflow-hidden rounded-md border border-border bg-white shadow-subtle"
      style={{ width: size.width, height: size.height }}
    >
      <canvas ref={canvasRef} className="block" />

      {/* Page corner tag */}
      <span className="pointer-events-none absolute right-2 top-2 rounded bg-slate-900/65 px-1.5 py-0.5 font-mono text-[10px] text-white tabular-nums">
        P.{pageNumber}
      </span>

      {/* Normalized bbox highlight overlay (0.0 ~ 1.0 top-left origin) */}
      {activeHighlight && (
        <div
          key={activeHighlight.nonce}
          data-testid="pdf-bbox-highlight"
          className="citation-bbox-highlight animate-citation-pulse absolute"
          style={{
            left: `${activeHighlight.bbox[0] * 100}%`,
            top: `${activeHighlight.bbox[1] * 100}%`,
            width: `${Math.max(0.02, activeHighlight.bbox[2] - activeHighlight.bbox[0]) * 100}%`,
            height: `${Math.max(0.015, activeHighlight.bbox[3] - activeHighlight.bbox[1]) * 100}%`,
          }}
        >
          <span className="absolute -top-5 left-0 inline-flex items-center gap-1 whitespace-nowrap rounded bg-amber-600 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white shadow-sm">
            <Crosshair className="h-2.5 w-2.5" aria-hidden="true" />
            {activeHighlight.label}
          </span>
        </div>
      )}
    </div>
  );
}

export function PdfCitationViewer({ notebookId, documentId }: PdfCitationViewerProps) {
  const { targetCitation } = useWorkbenchStore();
  const [scale, setScale] = useState(1.15);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(true);
  const [highlight, setHighlight] = useState<HighlightBox | null>(null);
  const [showOutline, setShowOutline] = useState(false);

  const pageElsRef = useRef<Map<number, HTMLDivElement>>(new Map());

  const previewQuery = useQuery({
    queryKey: ['preview', notebookId, documentId],
    queryFn: () => fetchSourcePreview(notebookId, documentId),
  });

  // Load PDF binary with Authorization: Bearer header passthrough (01-API-CONTRACT §3.3)
  useEffect(() => {
    const rawUrl = previewQuery.data?.raw_url;
    if (!rawUrl) return;

    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;
    setPdfLoading(true);
    setPdfError(null);

    async function load() {
      try {
        const { url, token } = await buildAuthorizedUrl(rawUrl!);
        const isBlob = url.startsWith('blob:');
        const task = getDocument(
          isBlob
            ? { url }
            : {
                url,
                httpHeaders: { Authorization: `Bearer ${token}` },
              }
        );
        loadedDoc = await task.promise;
        if (!cancelled) {
          setPdfDoc(loadedDoc);
          setPdfLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setPdfError((err as Error).message || 'PDF 文件渲染失败');
          setPdfLoading(false);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
      void loadedDoc?.destroy();
    };
  }, [previewQuery.data?.raw_url]);

  const scrollToPage = (pageNo: number) => {
    const el = pageElsRef.current.get(pageNo);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  // React to citation clicks from RightAgentPane / StudioCanvas -> jump to page & paint bbox
  useEffect(() => {
    if (!targetCitation || targetCitation.document_id !== documentId) return;
    const units = previewQuery.data?.units ?? [];
    const matchedUnit =
      units.find((u) => targetCitation.unit_id && u.unit_id === targetCitation.unit_id) ||
      units.find((u) => targetCitation.anchor_code && u.anchor_code === targetCitation.anchor_code);
    const bbox: BBox = targetCitation.bbox ?? matchedUnit?.bbox ?? [0.08, 0.14, 0.92, 0.25];
    setHighlight({
      pageNo: targetCitation.page_no,
      bbox,
      label: `[${targetCitation.index}] ${targetCitation.anchor_code}`,
      nonce: targetCitation._nonce,
    });
    const timer = window.setTimeout(() => {
      scrollToPage(targetCitation.page_no);
    }, 100);
    return () => window.clearTimeout(timer);
  }, [targetCitation, documentId, pdfDoc, previewQuery.data?.units]);

  const handleUnitClick = (unit: SourceUnit) => {
    if (unit.bbox) {
      setHighlight({
        pageNo: unit.page_no,
        bbox: unit.bbox,
        label: unit.anchor_code,
        nonce: Date.now(),
      });
    }
    scrollToPage(unit.page_no);
  };

  const preview = previewQuery.data;
  const pageCount = pdfDoc?.numPages || preview?.page_count || 0;

  return (
    <div className="flex h-full flex-col bg-canvas">
      {/* PDF Toolbar */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-border bg-elevated px-3 py-1 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          <span className="min-w-0 truncate font-medium text-foreground">{preview?.name || 'PDF 预览'}</span>
          {pageCount > 0 && (
            <Badge variant="neutral" className="hidden sm:inline-flex font-mono tabular-nums">
              {pageCount} 页
            </Badge>
          )}
          {highlight && (
            <Badge variant="warning" className="max-w-[160px] truncate font-mono">
              {highlight.label} · P.{highlight.pageNo}
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant={showOutline ? 'secondary' : 'ghost'}
            size="xs"
            onClick={() => setShowOutline((v) => !v)}
          >
            <ListTree className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden xl:inline">锚点目录</span>
            <span className="font-mono tabular-nums">({preview?.units.length ?? 0})</span>
          </Button>
          <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="缩小"
            onClick={() => setScale((s) => Math.max(0.75, Number((s - 0.15).toFixed(2))))}
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <span className="w-10 text-center font-mono text-[11px] text-secondary-foreground tabular-nums">
            {Math.round(scale * 100)}%
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="放大"
            onClick={() => setScale((s) => Math.min(2.0, Number((s + 0.15).toFixed(2))))}
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Scanned Pages Warning */}
      {preview && preview.scanned_pages.length > 0 && (
        <div className="flex items-center gap-2 border-b border-warning-border bg-warning-bg px-3 py-1.5 text-[11.5px] text-warning">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            检测到第 {preview.scanned_pages.join(', ')} 页为扫描图像页，可在左栏点击橙色页码徽章按需启用视觉兜底识别。
          </span>
        </div>
      )}

      {/* Body: Optional Anchor Sidebar + PDF Canvas Scroll */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {showOutline && preview && (
          <div className="w-60 shrink-0 overflow-y-auto border-r border-border bg-sidebar p-2 space-y-1">
            <div className="px-1.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
              原文溯源单元 (Source Units)
            </div>
            {preview.units.map((unit) => (
              <button
                key={unit.unit_id}
                type="button"
                onClick={() => handleUnitClick(unit)}
                className={cn(
                  'w-full rounded-md border border-transparent p-2 text-left transition-colors hover:border-border hover:bg-elevated cursor-pointer',
                  highlight?.label.includes(unit.anchor_code) && 'border-accent/40 bg-accent-soft'
                )}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-[10.5px] font-semibold text-accent">
                    {unit.anchor_code}
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                    P.{unit.page_no}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[11px] font-medium text-foreground">
                  {unit.heading_path}
                </div>
                <p className="mt-0.5 line-clamp-2 text-[10.5px] text-muted-foreground">
                  {unit.content}
                </p>
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-auto p-6">
          {previewQuery.isLoading || pdfLoading ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              正在使用 PDF.js 渲染原文档...
            </div>
          ) : pdfError || !pdfDoc ? (
            <div className="mx-auto max-w-md rounded-lg border border-border bg-elevated p-5 text-center space-y-2">
              <AlertTriangle className="mx-auto h-6 w-6 text-warning" aria-hidden="true" />
              <div className="text-xs font-semibold text-foreground">PDF 二进制渲染暂不可用</div>
              <p className="text-[11.5px] text-muted-foreground">{pdfError}</p>
              {preview && preview.units.length > 0 && (
                <div className="mt-3 space-y-2 text-left border-t border-border pt-3">
                  <div className="text-[11px] font-medium text-secondary-foreground">
                    已提取的原文结构化段落：
                  </div>
                  {preview.units.map((u) => (
                    <div key={u.unit_id} className="rounded border border-border bg-canvas p-2 text-xs">
                      <div className="font-mono text-[10.5px] text-accent">
                        {u.anchor_code} · P.{u.page_no}
                      </div>
                      <p className="mt-1 text-foreground">{u.content}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div>
              {Array.from({ length: pdfDoc.numPages }, (_, i) => i + 1).map((pageNumber) => (
                <PdfPageCanvas
                  key={`${documentId}-p-${pageNumber}`}
                  pdf={pdfDoc}
                  pageNumber={pageNumber}
                  scale={scale}
                  highlight={highlight}
                  registerPageRef={(pNo, el) => {
                    if (el) pageElsRef.current.set(pNo, el);
                    else pageElsRef.current.delete(pNo);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
