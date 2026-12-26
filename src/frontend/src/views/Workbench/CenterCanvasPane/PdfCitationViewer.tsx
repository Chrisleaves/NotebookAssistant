import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Hand,
  ListTree,
  Loader2,
  StickyNote,
} from 'lucide-react';
import { fetchSourcePreview } from '@/api/endpoints/tree';
import { buildAuthorizedUrl } from '@/api/client';
import type { SourcePreviewResponse, SourceTocNode } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { FileTypeBadgeIcon } from '@/components/FileTypeBadgeIcon';
import { useContainerWidth } from '@/hooks/useContainerWidth';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MAX_CANVAS_DPR = 1.5;
const MAX_CANVAS_PIXELS = 2_600_000;
const VIRTUAL_BUFFER_PAGES = 1;

export interface PdfCitationViewerProps {
  notebookId: string;
  documentId: string;
  /** Override PDF stream URL (e.g. backend PowerPoint/WPS/LibreOffice rendered slides PDF). */
  pdfUrlOverride?: string | null;
  /** Reuse already-fetched preview metadata when mounted inside OfficePreviewer. */
  previewOverride?: SourcePreviewResponse;
  /** Presentation mode adapts labels, 16:9 default ratio, slide thumbnails, and collapsible speaker notes. */
  mode?: 'pdf' | 'pptx';
  /** Optional subtle engine badge shown next to page count (e.g. PowerPoint 原版渲染). */
  engineBadge?: string | null;
  /** Optional custom controls appended to the viewer toolbar (e.g. view switcher & open externally). */
  toolbarExtra?: React.ReactNode;
}

interface PageHighlightState {
  pageNo: number;
  label: string;
  nonce: number;
}

interface PageSummaryItem {
  pageNo: number;
  heading: string;
  snippet: string;
}

interface PdfPageSlotProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  renderScale: number;
  defaultSize: { width: number; height: number };
  shouldRender: boolean;
  highlight: PageHighlightState | null;
  registerPageRef: (pageNo: number, el: HTMLDivElement | null) => void;
}

const PdfPageSlot = React.memo(function PdfPageSlot({
  pdf,
  pageNumber,
  scale,
  renderScale,
  defaultSize,
  shouldRender,
  highlight,
  registerPageRef,
}: PdfPageSlotProps) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hasPaintedRef = useRef(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);

  const displayWidth = Math.max(120, Math.round((naturalSize?.width ?? defaultSize.width) * scale));
  const displayHeight = Math.max(160, Math.round((naturalSize?.height ?? defaultSize.height) * scale));

  useEffect(() => {
    if (!shouldRender) {
      hasPaintedRef.current = false;
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      return;
    }

    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
    let loadedPage: PDFPageProxy | null = null;
    let offscreenCanvas: HTMLCanvasElement | null = null;

    async function renderPage() {
      try {
        const page = await pdf.getPage(pageNumber);
        loadedPage = page;
        if (cancelled) {
          page.cleanup();
          return;
        }

        const baseVp = page.getViewport({ scale: 1 });
        setNaturalSize((prev) =>
          prev && Math.abs(prev.width - baseVp.width) < 1 && Math.abs(prev.height - baseVp.height) < 1
            ? prev
            : { width: baseVp.width, height: baseVp.height }
        );

        const viewport = page.getViewport({ scale: renderScale });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) {
          page.cleanup();
          return;
        }
        const visibleCtx = canvas.getContext('2d');
        if (!visibleCtx) {
          page.cleanup();
          return;
        }

        // Cap DPR (<= 1.5) and total pixel area (<= 4,000,000 px) to control memory usage
        const baseDpr = Math.min(window.devicePixelRatio || 1, MAX_CANVAS_DPR);
        const rawArea = viewport.width * baseDpr * viewport.height * baseDpr;
        const areaFactor = rawArea > MAX_CANVAS_PIXELS ? Math.sqrt(MAX_CANVAS_PIXELS / rawArea) : 1;
        const effectiveDpr = Math.max(0.5, baseDpr * areaFactor);
        const pixelW = Math.max(1, Math.floor(viewport.width * effectiveDpr));
        const pixelH = Math.max(1, Math.floor(viewport.height * effectiveDpr));

        // Double-buffer offscreen once the page has painted at least once so zooming NEVER flashes white
        let targetCanvas: HTMLCanvasElement = canvas;
        let targetCtx: CanvasRenderingContext2D = visibleCtx;
        if (hasPaintedRef.current && typeof document !== 'undefined') {
          const buffer = document.createElement('canvas');
          const bufCtx = buffer.getContext('2d');
          if (bufCtx) {
            offscreenCanvas = buffer;
            targetCanvas = buffer;
            targetCtx = bufCtx;
          }
        }

        targetCanvas.width = pixelW;
        targetCanvas.height = pixelH;
        targetCtx.setTransform(effectiveDpr, 0, 0, effectiveDpr, 0, 0);

        renderTask = page.render({ canvasContext: targetCtx, viewport });
        await renderTask.promise;

        if (!cancelled && offscreenCanvas && canvasRef.current) {
          const dest = canvasRef.current;
          const destCtx = dest.getContext('2d');
          if (destCtx) {
            dest.width = offscreenCanvas.width;
            dest.height = offscreenCanvas.height;
            destCtx.setTransform(1, 0, 0, 1, 0, 0);
            destCtx.drawImage(offscreenCanvas, 0, 0);
          }
          offscreenCanvas.width = 0;
          offscreenCanvas.height = 0;
          offscreenCanvas = null;
        }
        if (!cancelled) {
          hasPaintedRef.current = true;
        }

        // Release PDF.js operator list / font / image decode caches immediately after painting canvas
        try {
          page.cleanup();
        } catch {
          // Ignore cleanup errors on destroyed doc
        }
      } catch {
        // Ignore cancellation during rapid scrolling or zooming
      } finally {
        if (offscreenCanvas) {
          offscreenCanvas.width = 0;
          offscreenCanvas.height = 0;
          offscreenCanvas = null;
        }
      }
    }

    void renderPage();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // Ignore cancel race
      }
      try {
        loadedPage?.cleanup();
      } catch {
        // Ignore cleanup errors on already-destroyed document
      }
      if (offscreenCanvas) {
        offscreenCanvas.width = 0;
        offscreenCanvas.height = 0;
        offscreenCanvas = null;
      }
    };
  }, [pdf, pageNumber, renderScale, shouldRender]);

  // Release GPU/Skia bitmap memory strictly when leaving the virtualized window or unmounting
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!shouldRender && canvas) {
      hasPaintedRef.current = false;
      canvas.width = 0;
      canvas.height = 0;
    }
    return () => {
      hasPaintedRef.current = false;
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, [shouldRender]);

  const activeHighlight = highlight && highlight.pageNo === pageNumber ? highlight : null;

  return (
    <div
      ref={(el) => registerPageRef(pageNumber, el)}
      data-pdf-page={pageNumber}
      className={cn(
        'relative mx-auto mb-5 scroll-mt-4 overflow-hidden rounded-lg border border-border bg-white shadow-card transition-shadow',
        activeHighlight && 'pdf-page-citation-active'
      )}
      style={{ width: displayWidth, height: displayHeight }}
    >
      {shouldRender ? (
        <canvas
          ref={canvasRef}
          data-testid={`pdf-canvas-${pageNumber}`}
          className="block h-full w-full"
        />
      ) : (
        <div
          data-pdf-virtual-placeholder="true"
          className="flex h-full w-full flex-col items-center justify-center bg-[#FAF8F4] text-[#6B6760] select-none"
        >
          <span className="font-mono text-[13px] tabular-nums">
            {t('pdf.pageNo', { page: pageNumber })}
          </span>
        </div>
      )}

      {/* Subtle Page Number Seal */}
      <span className="pointer-events-none absolute right-2.5 top-2.5 rounded-md bg-black/55 px-2 py-0.5 font-mono text-[12px] text-white backdrop-blur-sm tabular-nums">
        {t('pdf.pageNo', { page: pageNumber })}
      </span>

      {/* Whole-Page Citation Focus Seal (No fragmented word-level bbox boxes) */}
      {activeHighlight && (
        <div
          key={activeHighlight.nonce}
          data-testid="pdf-page-highlight-badge"
          className="pointer-events-none absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-lg border border-cinnabar/40 bg-cinnabar px-2.5 py-1 text-[12.5px] font-medium text-accent-foreground shadow-popover"
        >
          <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{activeHighlight.label}</span>
        </div>
      )}
    </div>
  );
});

const SlideThumbnailCanvas = React.memo(function SlideThumbnailCanvas({
  pdf,
  pageNumber,
  inView,
  registerThumbRef,
}: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  inView: boolean;
  registerThumbRef: (pageNo: number, el: HTMLDivElement | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!inView) {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      return;
    }
    let cancelled = false;
    let loadedPage: PDFPageProxy | null = null;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    async function drawThumb() {
      try {
        const page = await pdf.getPage(pageNumber);
        loadedPage = page;
        if (cancelled) {
          page.cleanup();
          return;
        }
        const baseVp = page.getViewport({ scale: 1 });
        const targetWidth = 176;
        const scale = targetWidth / Math.max(100, baseVp.width);
        const vp = page.getViewport({ scale });
        const targetCanvas = canvasRef.current;
        if (!targetCanvas || cancelled) {
          page.cleanup();
          return;
        }
        const ctx = targetCanvas.getContext('2d');
        if (!ctx) {
          page.cleanup();
          return;
        }
        targetCanvas.width = Math.max(1, Math.floor(vp.width));
        targetCanvas.height = Math.max(1, Math.floor(vp.height));
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        renderTask = page.render({ canvasContext: ctx, viewport: vp });
        await renderTask.promise;
        try {
          page.cleanup();
        } catch {
          // Ignore cleanup errors
        }
      } catch {
        // Ignore cancellation
      }
    }

    void drawThumb();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // Ignore
      }
      try {
        loadedPage?.cleanup();
      } catch {
        // Ignore
      }
      // Always zero the captured canvas element even after React detaches canvasRef.current
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, [pdf, pageNumber, inView]);

  return (
    <div
      ref={(el) => registerThumbRef(pageNumber, el)}
      data-thumb-page={pageNumber}
      className="relative aspect-video w-full overflow-hidden rounded-md border border-border/80 bg-white shadow-subtle"
    >
      {inView ? (
        <canvas ref={canvasRef} className="block h-full w-full object-contain" />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-[#FAF8F4] font-mono text-[11px] text-muted-foreground">
          {pageNumber}
        </div>
      )}
    </div>
  );
});

export function PdfCitationViewer({
  notebookId,
  documentId,
  pdfUrlOverride,
  previewOverride,
  mode = 'pdf',
  engineBadge = null,
  toolbarExtra,
}: PdfCitationViewerProps) {
  const { t } = useI18n();
  const isPptxMode = mode === 'pptx';
  const targetCitation = useWorkbenchStore((s) => s.targetCitation);

  const [zoomMode, setZoomMode] = useState<'fit-width' | 'free'>('fit-width');
  const [manualScale, setManualScale] = useState(1.0);
  const [isFreeDragging, setIsFreeDragging] = useState(false);
  const freeDragRef = useRef<{
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const effectiveScaleRef = useRef(1.0);
  const [basePageSize, setBasePageSize] = useState(() =>
    isPptxMode ? { width: 960, height: 540 } : { width: 595, height: 842 }
  );
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(true);
  const [pageHighlight, setPageHighlight] = useState<PageHighlightState | null>(null);
  const [showOutline, setShowOutline] = useState(false);
  const [outlineTab, setOutlineTab] = useState<'toc' | 'pages'>('toc');
  const [visiblePages, setVisiblePages] = useState<number[]>([1, 2, 3]);
  const [pinnedPage, setPinnedPage] = useState<number | null>(null);
  const [notesExpanded, setNotesExpanded] = useState(false);

  const { ref: scrollViewportRef, width: viewportWidth } = useContainerWidth(680);
  const pageElsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const visibleSetRef = useRef<Set<number>>(new Set([1, 2]));
  const thumbScrollRef = useRef<HTMLDivElement | null>(null);
  const thumbElsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const thumbObserverRef = useRef<IntersectionObserver | null>(null);
  const visibleThumbSetRef = useRef<Set<number>>(new Set([1, 2, 3, 4]));
  const [visibleThumbPages, setVisibleThumbPages] = useState<Set<number>>(
    () => new Set([1, 2, 3, 4])
  );
  const lastCleanupPageRef = useRef<number>(1);
  const pendingJumpPageRef = useRef<number | null>(null);

  const previewQuery = useQuery({
    queryKey: ['preview', notebookId, documentId],
    queryFn: () => fetchSourcePreview(notebookId, documentId, { unitsMode: 'page_summary' }),
    gcTime: 30_000,
    enabled: !previewOverride,
  });

  const preview = previewOverride ?? previewQuery.data;
  const resolvedPdfUrl = pdfUrlOverride ?? preview?.raw_url;

  // Load PDF binary with Authorization: Bearer header passthrough + strict destroy on switch/unmount
  useEffect(() => {
    const rawUrl = resolvedPdfUrl;
    if (!rawUrl) return;

    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;
    let activeTask: ReturnType<typeof getDocument> | null = null;
    setPdfLoading(true);
    setPdfError(null);
    setPdfDoc(null);
    setVisiblePages([1, 2]);
    visibleSetRef.current = new Set([1, 2]);
    lastCleanupPageRef.current = 1;

    async function load() {
      try {
        const { url, token } = await buildAuthorizedUrl(rawUrl!);
        if (cancelled) return;
        const isDirect = url.startsWith('blob:') || url.startsWith('data:');
        const task = getDocument(
          isDirect
            ? { url, maxImageSize: 16_777_216 }
            : {
                url,
                httpHeaders: { Authorization: `Bearer ${token}` },
                disableAutoFetch: true,
                disableStream: true,
                maxImageSize: 16_777_216,
              }
        );
        activeTask = task;
        const doc = await task.promise;
        if (cancelled) {
          void Promise.resolve(doc.destroy()).catch(() => {});
          return;
        }
        loadedDoc = doc;

        // Inspect page 1 natural dimensions for accurate Fit-Width scaling
        try {
          const p1 = await doc.getPage(1);
          if (!cancelled) {
            const vp = p1.getViewport({ scale: 1 });
            setBasePageSize({
              width: vp.width || (isPptxMode ? 960 : 595),
              height: vp.height || (isPptxMode ? 540 : 842),
            });
          }
          p1.cleanup();
        } catch {
          // Keep default fallback dimensions
        }

        if (!cancelled) {
          setPdfDoc(doc);
          setPdfLoading(false);
        }
      } catch (err) {
        if (activeTask && typeof activeTask.destroy === 'function') {
          void Promise.resolve(activeTask.destroy()).catch(() => {});
          activeTask = null;
        }
        if (!cancelled) {
          setPdfError((err as Error).message || 'PDF 文件渲染失败');
          setPdfLoading(false);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
      if (loadedDoc) {
        void Promise.resolve(loadedDoc.destroy()).catch(() => {});
        loadedDoc = null;
      } else if (activeTask && typeof activeTask.destroy === 'function') {
        void Promise.resolve(activeTask.destroy()).catch(() => {});
      }
      activeTask = null;
    };
  }, [resolvedPdfUrl, documentId, isPptxMode]);

  const pageCount = pdfDoc?.numPages || preview?.page_count || 0;

  const [debouncedViewportWidth, setDebouncedViewportWidth] = useState(viewportWidth);
  useEffect(() => {
    if (zoomMode !== 'fit-width' || !pdfDoc) {
      setDebouncedViewportWidth(viewportWidth);
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedViewportWidth(viewportWidth);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [viewportWidth, zoomMode, pdfDoc]);

  // Compute responsive Fit-Width scale so narrow windows never clip PDF pages horizontally
  const fitScale = useMemo(() => {
    const horizontalPadding = debouncedViewportWidth < 520 ? 24 : 44;
    const usableWidth = Math.max(220, debouncedViewportWidth - horizontalPadding);
    const raw = usableWidth / Math.max(200, basePageSize.width);
    return Number(Math.min(2.2, Math.max(0.35, raw)).toFixed(3));
  }, [debouncedViewportWidth, basePageSize.width]);

  const effectiveScale = zoomMode === 'fit-width' ? fitScale : manualScale;
  effectiveScaleRef.current = effectiveScale;

  // Debounce high-DPI PDF.js re-render during Free Operation wheel zoom so CSS scaling stays 60fps & zero-flash
  const [settledRenderScale, setSettledRenderScale] = useState(effectiveScale);
  useEffect(() => {
    if (zoomMode !== 'free') {
      setSettledRenderScale(effectiveScale);
      return;
    }
    const timer = window.setTimeout(() => {
      setSettledRenderScale(effectiveScale);
    }, 140);
    return () => window.clearTimeout(timer);
  }, [effectiveScale, zoomMode]);

  // In Free Operation Mode: mouse wheel zooms smoothly around cursor; in Fit-Width mode: wheel scrolls pages naturally
  useEffect(() => {
    const el = scrollViewportRef.current;
    if (!el || zoomMode !== 'free') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const curScale = effectiveScaleRef.current;
      const factor = e.deltaY > 0 ? 0.92 : 1.09;
      const nextScale = Number(Math.min(3.0, Math.max(0.4, curScale * factor)).toFixed(3));
      if (nextScale === curScale) return;

      const rect = el.getBoundingClientRect();
      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;
      const ratio = nextScale / curScale;
      const nextScrollLeft = Math.max(0, (el.scrollLeft + offsetX) * ratio - offsetX);
      const nextScrollTop = Math.max(0, (el.scrollTop + offsetY) * ratio - offsetY);

      setManualScale(nextScale);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          el.scrollLeft = nextScrollLeft;
          el.scrollTop = nextScrollTop;
        });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomMode, scrollViewportRef]);

  // IntersectionObserver for page virtualization (only renders visible pages ± VIRTUAL_BUFFER_PAGES)
  useEffect(() => {
    const rootEl = scrollViewportRef.current;
    if (!rootEl || !pdfDoc || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          const rawPage = (entry.target as HTMLElement).dataset.pdfPage;
          const pNo = rawPage ? Number.parseInt(rawPage, 10) : NaN;
          if (!Number.isFinite(pNo)) continue;
          if (entry.isIntersecting) {
            if (!visibleSetRef.current.has(pNo)) {
              visibleSetRef.current.add(pNo);
              changed = true;
            }
          } else {
            if (visibleSetRef.current.has(pNo)) {
              visibleSetRef.current.delete(pNo);
              changed = true;
            }
          }
        }
        if (changed) {
          const next = Array.from(visibleSetRef.current).sort((a, b) => a - b);
          if (next.length > 0) {
            setVisiblePages(next);
          }
        }
      },
      {
        root: rootEl,
        rootMargin: '120px 0px',
        threshold: 0.01,
      }
    );

    observerRef.current = observer;
    for (const el of pageElsRef.current.values()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [pdfDoc, pageCount, scrollViewportRef]);

  // Single shared IntersectionObserver for all PPTX slide thumbnails (eliminates N observers)
  useEffect(() => {
    if (!showOutline || !isPptxMode || !pdfDoc || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const rootEl = thumbScrollRef.current;
    if (!rootEl) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          const raw = (entry.target as HTMLElement).dataset.thumbPage;
          const pNo = raw ? Number.parseInt(raw, 10) : NaN;
          if (!Number.isFinite(pNo)) continue;
          if (entry.isIntersecting) {
            if (!visibleThumbSetRef.current.has(pNo)) {
              visibleThumbSetRef.current.add(pNo);
              changed = true;
            }
          } else if (visibleThumbSetRef.current.has(pNo)) {
            visibleThumbSetRef.current.delete(pNo);
            changed = true;
          }
        }
        if (changed) {
          setVisibleThumbPages(new Set(visibleThumbSetRef.current));
        }
      },
      { root: rootEl, rootMargin: '120px 0px', threshold: 0.01 }
    );

    thumbObserverRef.current = observer;
    for (const el of thumbElsRef.current.values()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
      thumbObserverRef.current = null;
    };
  }, [showOutline, isPptxMode, pdfDoc, pageCount]);

  const registerThumbRef = useCallback((pageNo: number, el: HTMLDivElement | null) => {
    const prev = thumbElsRef.current.get(pageNo);
    if (prev && prev !== el) {
      thumbObserverRef.current?.unobserve(prev);
    }
    if (el) {
      thumbElsRef.current.set(pageNo, el);
      thumbObserverRef.current?.observe(el);
    } else {
      thumbElsRef.current.delete(pageNo);
    }
  }, []);

  // Periodically flush PDF.js worker-side decoded font/image pools after scrolling >15 pages
  useEffect(() => {
    if (!pdfDoc || visiblePages.length === 0) return;
    const anchor = visiblePages[0];
    if (Math.abs(anchor - lastCleanupPageRef.current) >= 15) {
      lastCleanupPageRef.current = anchor;
      try {
        void pdfDoc.cleanup(true);
      } catch {
        // Ignore cleanup race
      }
    }
  }, [pdfDoc, visiblePages]);

  const registerPageRef = useCallback((pageNo: number, el: HTMLDivElement | null) => {
    const prev = pageElsRef.current.get(pageNo);
    if (prev && prev !== el) {
      observerRef.current?.unobserve(prev);
    }
    if (el) {
      pageElsRef.current.set(pageNo, el);
      observerRef.current?.observe(el);
    } else {
      pageElsRef.current.delete(pageNo);
    }
  }, []);

  const activeRenderPages = useMemo(() => {
    const set = new Set<number>();
    if (pageCount <= 0) return set;

    const minVis = visiblePages.length > 0 ? Math.min(...visiblePages) : 1;
    const maxVis = visiblePages.length > 0 ? Math.max(...visiblePages) : Math.min(pageCount, 3);
    const start = Math.max(1, minVis - VIRTUAL_BUFFER_PAGES);
    const end = Math.min(pageCount, maxVis + VIRTUAL_BUFFER_PAGES);
    for (let p = start; p <= end; p++) {
      set.add(p);
    }
    if (pinnedPage && pinnedPage >= 1 && pinnedPage <= pageCount) {
      for (let d = -VIRTUAL_BUFFER_PAGES; d <= VIRTUAL_BUFFER_PAGES; d++) {
        const p = pinnedPage + d;
        if (p >= 1 && p <= pageCount) set.add(p);
      }
    }
    return set;
  }, [visiblePages, pinnedPage, pageCount]);

  // Release pinnedPage once it enters visiblePages or after scroll settles, preventing 5 extra canvases from staying pinned in GPU RAM
  useEffect(() => {
    if (pinnedPage === null) return;
    if (visiblePages.includes(pinnedPage)) {
      const clearTimer = window.setTimeout(() => setPinnedPage(null), 600);
      return () => window.clearTimeout(clearTimer);
    }
    const fallbackTimer = window.setTimeout(() => setPinnedPage(null), 2000);
    return () => window.clearTimeout(fallbackTimer);
  }, [pinnedPage, visiblePages]);

  const scrollToPage = useCallback((pageNo: number) => {
    setPinnedPage(pageNo);
    const el = pageElsRef.current.get(pageNo);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  // React to page-level citation clicks from RightAgentPane / StudioCanvas and consume targetCitation once
  useEffect(() => {
    if (!targetCitation || targetCitation.document_id !== documentId) return;
    const targetPage = Math.max(1, targetCitation.page_no || 1);
    setPinnedPage(targetPage);
    setPageHighlight({
      pageNo: targetPage,
      label: `引用 [${targetCitation.index}] · 第 ${targetPage} 页`,
      nonce: targetCitation._nonce,
    });
    pendingJumpPageRef.current = targetPage;
    useWorkbenchStore.getState().clearTargetCitation();
  }, [targetCitation, documentId]);

  useEffect(() => {
    const targetPage = pendingJumpPageRef.current;
    if (!targetPage || !pdfDoc) return;
    pendingJumpPageRef.current = null;
    const scrollTimer = window.setTimeout(() => {
      scrollToPage(targetPage);
    }, 80);
    return () => {
      window.clearTimeout(scrollTimer);
    };
  }, [pdfDoc, pageCount, pageHighlight?.nonce, scrollToPage]);

  // Auto-fade transient citation badge after 4s so it never sticks permanently on scroll
  useEffect(() => {
    if (!pageHighlight) return;
    const timer = window.setTimeout(() => {
      setPageHighlight((prev) => (prev && prev.nonce === pageHighlight.nonce ? null : prev));
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [pageHighlight]);

  // Build concise chapter outline + 1-row-per-page index (replaces noisy 589-block anchor list)
  const tocNodes: SourceTocNode[] = useMemo(() => preview?.toc_nodes ?? [], [preview?.toc_nodes]);

  useEffect(() => {
    setOutlineTab(tocNodes.length > 0 ? 'toc' : 'pages');
  }, [tocNodes.length, documentId]);

  const pageSummaries: PageSummaryItem[] = useMemo(() => {
    if (!showOutline) return [];
    const units = preview?.units ?? [];
    const byPage = new Map<number, PageSummaryItem>();
    for (const u of units) {
      if (!byPage.has(u.page_no)) {
        const cleanHeading = (u.heading_path || '').trim();
        const cleanSnippet = (u.content || '').replace(/\s+/g, ' ').trim().slice(0, 72);
        byPage.set(u.page_no, {
          pageNo: u.page_no,
          heading: cleanHeading && cleanHeading !== `第 ${u.page_no} 页` ? cleanHeading : '',
          snippet: cleanSnippet,
        });
      }
    }
    const total = Math.max(pageCount, ...Array.from(byPage.keys()), 0);
    const list: PageSummaryItem[] = [];
    for (let p = 1; p <= total; p++) {
      list.push(
        byPage.get(p) ?? {
          pageNo: p,
          heading: '',
          snippet: '',
        }
      );
    }
    return list;
  }, [showOutline, preview?.units, pageCount]);

  const slideNotesByPage = useMemo(() => {
    const map = new Map<number, string[]>();
    if (!isPptxMode || !preview?.units) return map;
    for (const u of preview.units) {
      if (u.unit_type !== 'slide_notes' || !u.content.trim()) continue;
      const arr = map.get(u.page_no) ?? [];
      arr.push(u.content.trim());
      map.set(u.page_no, arr);
    }
    return map;
  }, [isPptxMode, preview?.units]);

  const currentSlideNo = visiblePages[0] ?? pinnedPage ?? 1;
  const currentSlideNotes = slideNotesByPage.get(currentSlideNo) ?? [];

  const handleToggleFreeMode = () => {
    if (zoomMode === 'free') {
      setZoomMode('fit-width');
      setIsFreeDragging(false);
      freeDragRef.current = null;
    } else {
      setManualScale(fitScale);
      setZoomMode('free');
    }
  };

  return (
    <div
      data-testid={isPptxMode ? 'pptx-native-slide-viewer' : 'pdf-citation-viewer'}
      className="flex h-full min-w-0 flex-col bg-canvas"
    >
      {/* PDF / Native PPTX Toolbar */}
      <div className="flex min-h-[42px] shrink-0 flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 border-b border-border bg-elevated px-3.5 py-1.5 text-[0.875rem]">
        <div className="flex min-w-[28px] flex-1 items-center gap-2 overflow-hidden pl-0.5">
          <FileTypeBadgeIcon
            kind={isPptxMode ? 'pptx' : 'pdf'}
            className="h-[1.45rem] w-[1.45rem]"
          />
          <span className="min-w-0 truncate font-medium text-foreground">
            {preview?.name || (isPptxMode ? '幻灯片原版预览' : 'PDF 预览')}
          </span>
          {pageCount > 0 && (
            <Badge variant="neutral" className="hidden lg:inline-flex shrink-0 font-mono tabular-nums">
              {t('pdf.totalPages', { count: pageCount })}
            </Badge>
          )}
          {engineBadge && (
            <Badge
              variant="zeroloss"
              data-testid="pptx-render-engine-badge"
              className="hidden xl:inline-flex shrink-0"
            >
              {engineBadge}
            </Badge>
          )}
          {pageHighlight && (
            <Badge
              variant="accent"
              className="hidden xl:inline-flex max-w-[190px] truncate border-cinnabar-border bg-cinnabar-bg text-cinnabar"
            >
              {pageHighlight.label}
            </Badge>
          )}
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          {toolbarExtra}
          <div className="flex flex-wrap items-center gap-1">
            <Button
              variant={showOutline ? 'secondary' : 'ghost'}
              size="xs"
              data-testid="pdf-outline-toggle"
              onClick={() => setShowOutline((v) => !v)}
            >
              <ListTree className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('pdf.toc')}</span>
            </Button>
            <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />
            <Button
              variant={zoomMode === 'free' ? 'secondary' : 'ghost'}
              size="xs"
              data-testid="pdf-free-mode-btn"
              aria-pressed={zoomMode === 'free'}
              title={t('pdf.freeModeHint')}
              onClick={handleToggleFreeMode}
              className={cn(
                zoomMode === 'free' &&
                  'border border-accent/40 bg-accent-soft text-accent hover:bg-accent-soft'
              )}
            >
              <Hand className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('pdf.freeMode')}</span>
              {zoomMode === 'free' && (
                <span
                  data-testid="pdf-zoom-percent"
                  className="ml-0.5 font-mono text-[11.5px] tabular-nums opacity-85"
                >
                  {Math.round(effectiveScale * 100)}%
                </span>
              )}
            </Button>
          </div>
        </div>
      </div>

      {/* Body: Optional Concise Page/Chapter/Slide Sidebar + Virtualized Scroll */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {showOutline && preview && (
          <aside
            aria-label={isPptxMode ? '幻灯片缩略图目录' : '页码与章节目录'}
            className={cn(
              'flex shrink-0 flex-col border-r border-border bg-sidebar',
              isPptxMode ? 'w-56' : 'w-60'
            )}
          >
            {!isPptxMode && tocNodes.length > 0 && (
              <div className="grid grid-cols-2 gap-1 border-b border-border p-2">
                <button
                  type="button"
                  onClick={() => setOutlineTab('toc')}
                  className={cn(
                    'rounded-md py-1 text-[12.5px] font-medium transition-colors cursor-pointer',
                    outlineTab === 'toc'
                      ? 'bg-elevated text-foreground shadow-subtle'
                      : 'text-secondary-foreground hover:text-foreground'
                  )}
                >
                  章节大纲 ({tocNodes.length})
                </button>
                <button
                  type="button"
                  onClick={() => setOutlineTab('pages')}
                  className={cn(
                    'rounded-md py-1 text-[12.5px] font-medium transition-colors cursor-pointer',
                    outlineTab === 'pages'
                      ? 'bg-elevated text-foreground shadow-subtle'
                      : 'text-secondary-foreground hover:text-foreground'
                  )}
                >
                  按页索引 ({pageSummaries.length})
                </button>
              </div>
            )}

            <div ref={thumbScrollRef} className="flex-1 overflow-y-auto p-2 space-y-1.5">
              {isPptxMode && pdfDoc ? (
                pageSummaries.map((item) => {
                  const isCurrent =
                    pageHighlight?.pageNo === item.pageNo || currentSlideNo === item.pageNo;
                  return (
                    <button
                      key={item.pageNo}
                      type="button"
                      data-testid={`pptx-thumb-${item.pageNo}`}
                      onClick={() => {
                        setPageHighlight({
                          pageNo: item.pageNo,
                          label: `第 ${item.pageNo} 页`,
                          nonce: Date.now(),
                        });
                        scrollToPage(item.pageNo);
                      }}
                      className={cn(
                        'w-full rounded-xl border p-2 text-left transition-colors cursor-pointer space-y-1.5',
                        isCurrent
                          ? 'border-accent bg-accent-soft/80'
                          : 'border-transparent hover:border-border hover:bg-elevated'
                      )}
                    >
                      <SlideThumbnailCanvas
                        pdf={pdfDoc}
                        pageNumber={item.pageNo}
                        inView={
                          typeof IntersectionObserver === 'undefined' ||
                          visibleThumbPages.has(item.pageNo)
                        }
                        registerThumbRef={registerThumbRef}
                      />
                      <div className="flex items-center justify-between gap-1.5 px-0.5">
                        <span className="shrink-0 font-mono text-[12px] font-semibold text-accent tabular-nums">
                          {String(item.pageNo).padStart(2, '0')}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[12px] text-secondary-foreground">
                          {item.heading || item.snippet || `第 ${item.pageNo} 页`}
                        </span>
                      </div>
                    </button>
                  );
                })
              ) : outlineTab === 'toc' && tocNodes.length > 0 ? (
                tocNodes.map((node) => (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => {
                      setPageHighlight({
                        pageNo: node.page_start,
                        label: `${node.title} · 第 ${node.page_start} 页`,
                        nonce: Date.now(),
                      });
                      scrollToPage(node.page_start);
                    }}
                    style={{ paddingLeft: `${Math.min(3, Math.max(0, node.level - 1)) * 12 + 10}px` }}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-lg pr-2.5 py-2 text-left text-[13px] transition-colors hover:bg-elevated cursor-pointer',
                      pageHighlight?.pageNo === node.page_start
                        ? 'bg-accent-soft text-accent font-medium'
                        : 'text-foreground/90'
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate" title={node.title}>
                      {node.title}
                    </span>
                    <span className="shrink-0 font-mono text-[12px] text-muted-foreground tabular-nums">
                      P.{node.page_start}
                    </span>
                  </button>
                ))
              ) : (
                pageSummaries.map((item) => (
                  <button
                    key={item.pageNo}
                    type="button"
                    onClick={() => {
                      setPageHighlight({
                        pageNo: item.pageNo,
                        label: `第 ${item.pageNo} 页`,
                        nonce: Date.now(),
                      });
                      scrollToPage(item.pageNo);
                    }}
                    className={cn(
                      'w-full rounded-lg border border-transparent px-2.5 py-2 text-left transition-colors hover:border-border hover:bg-elevated cursor-pointer',
                      pageHighlight?.pageNo === item.pageNo && 'border-accent/40 bg-accent-soft'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[12.5px] font-semibold text-accent tabular-nums">
                        第 {item.pageNo} 页
                      </span>
                      {item.heading && (
                        <span className="min-w-0 truncate text-[12px] text-secondary-foreground">
                          {item.heading}
                        </span>
                      )}
                    </div>
                    {item.snippet && (
                      <p className="mt-1 line-clamp-2 text-[12px] leading-snug text-muted-foreground">
                        {item.snippet}
                      </p>
                    )}
                  </button>
                ))
              )}
            </div>
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div
            ref={scrollViewportRef}
            data-testid="pdf-scroll-container"
            data-free-mode={zoomMode === 'free' ? 'true' : 'false'}
            onMouseDown={(e) => {
              if (zoomMode !== 'free' || e.button !== 0) return;
              const el = scrollViewportRef.current;
              if (!el) return;
              e.preventDefault();
              setIsFreeDragging(true);
              freeDragRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                scrollLeft: el.scrollLeft,
                scrollTop: el.scrollTop,
              };
            }}
            onMouseMove={(e) => {
              if (!freeDragRef.current) return;
              const el = scrollViewportRef.current;
              if (!el) return;
              const dx = e.clientX - freeDragRef.current.startX;
              const dy = e.clientY - freeDragRef.current.startY;
              el.scrollLeft = freeDragRef.current.scrollLeft - dx;
              el.scrollTop = freeDragRef.current.scrollTop - dy;
            }}
            onMouseUp={() => {
              freeDragRef.current = null;
              setIsFreeDragging(false);
            }}
            onMouseLeave={() => {
              freeDragRef.current = null;
              setIsFreeDragging(false);
            }}
            className={cn(
              'min-w-0 flex-1 overflow-auto px-3 py-5 sm:px-5',
              zoomMode === 'free' &&
                (isFreeDragging ? 'cursor-grabbing select-none' : 'cursor-grab select-none')
            )}
          >
            {!previewOverride && previewQuery.isError && !preview ? (
              <div className="mx-auto max-w-md rounded-2xl border border-border bg-elevated p-6 text-center space-y-3 shadow-card">
                <AlertTriangle className="mx-auto h-6 w-6 text-warning" aria-hidden="true" />
                <div className="text-[15px] font-semibold text-foreground">
                  {t('common.loadFailed')}
                </div>
                <p className="text-[13px] text-muted-foreground">
                  {(previewQuery.error as Error | null)?.message || '无法加载文档预览元数据'}
                </p>
                <Button size="sm" variant="outline" onClick={() => void previewQuery.refetch()}>
                  {t('common.retry')}
                </Button>
              </div>
            ) : (!previewOverride && previewQuery.isLoading) || pdfLoading ? (
              <div className="flex h-full items-center justify-center gap-2 text-[14px] text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                {isPptxMode ? '正在渲染原版幻灯片画面...' : '正在加载原文档页面...'}
              </div>
            ) : pdfError || !pdfDoc ? (
              <div className="mx-auto max-w-lg rounded-2xl border border-border bg-elevated p-6 text-center space-y-2.5 shadow-card">
                <AlertTriangle className="mx-auto h-6 w-6 text-warning" aria-hidden="true" />
                <div className="text-[15px] font-semibold text-foreground">
                  {isPptxMode ? '原版幻灯片画布渲染暂不可用' : 'PDF 二进制渲染暂不可用'}
                </div>
                <p className="text-[13px] text-muted-foreground">{pdfError}</p>
                {preview && preview.units.length > 0 && (
                  <div className="mt-4 space-y-2.5 text-left border-t border-border pt-4">
                    <div className="text-[13px] font-medium text-secondary-foreground">
                      已提取的原文结构化段落：
                    </div>
                    {preview.units.slice(0, 20).map((u) => (
                      <div
                        key={u.unit_id}
                        className="rounded-lg border border-border bg-canvas p-3 text-[14px]"
                      >
                        <div className="font-mono text-[12px] text-accent">第 {u.page_no} 页</div>
                        <p className="mt-1 leading-relaxed text-foreground">{u.content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div data-testid="pdf-pages-list">
                {Array.from({ length: pdfDoc.numPages }, (_, i) => i + 1).map((pageNumber) => (
                  <PdfPageSlot
                    key={`${documentId}-p-${pageNumber}`}
                    pdf={pdfDoc}
                    pageNumber={pageNumber}
                    scale={effectiveScale}
                    renderScale={settledRenderScale}
                    defaultSize={basePageSize}
                    shouldRender={activeRenderPages.has(pageNumber)}
                    highlight={pageHighlight?.pageNo === pageNumber ? pageHighlight : null}
                    registerPageRef={registerPageRef}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Collapsible Speaker Notes Drawer for PPTX Native Slide Mode */}
          {isPptxMode && (
            <div
              data-testid="pptx-speaker-notes-bar"
              className="shrink-0 border-t border-border bg-elevated/95"
            >
              <button
                type="button"
                aria-expanded={notesExpanded}
                data-testid="pptx-speaker-notes-toggle"
                onClick={() => setNotesExpanded((v) => !v)}
                className="flex w-full items-center justify-between gap-2 px-4 py-2 text-left text-[13px] text-secondary-foreground hover:bg-muted/60 hover:text-foreground transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <StickyNote className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                  <span className="font-medium text-foreground">
                    第 {currentSlideNo} 页 · 演讲者备注
                  </span>
                  <span className="truncate text-[12px] text-muted-foreground">
                    {currentSlideNotes.length > 0
                      ? currentSlideNotes[0].slice(0, 60)
                      : slideNotesByPage.size > 0
                        ? `本页无备注（整套共 ${slideNotesByPage.size} 页含备注）`
                        : '本套幻灯片无演讲者备注'}
                  </span>
                </span>
                {notesExpanded ? (
                  <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
              </button>

              {notesExpanded && (
                <div
                  data-testid="pptx-speaker-notes-body"
                  className="max-h-40 overflow-y-auto border-t border-border/75 bg-canvas/70 px-4 py-3 text-[14px] leading-relaxed text-foreground"
                >
                  {currentSlideNotes.length > 0 ? (
                    <div className="space-y-2 whitespace-pre-wrap">
                      {currentSlideNotes.map((note, idx) => (
                        <p key={idx}>{note}</p>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[13px] text-muted-foreground">
                      第 {currentSlideNo} 页未包含演讲者备注。
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
