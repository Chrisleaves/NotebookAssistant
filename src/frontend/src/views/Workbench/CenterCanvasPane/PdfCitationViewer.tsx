import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertTriangle,
  BookOpen,
  ListTree,
  Loader2,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { fetchSourcePreview } from '@/api/endpoints/tree';
import { buildAuthorizedUrl } from '@/api/client';
import type { SourceTocNode } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useContainerWidth } from '@/hooks/useContainerWidth';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MAX_CANVAS_DPR = 1.5;
const MAX_CANVAS_PIXELS = 4_000_000;
const VIRTUAL_BUFFER_PAGES = 2;

interface PdfCitationViewerProps {
  notebookId: string;
  documentId: string;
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
  defaultSize: { width: number; height: number };
  shouldRender: boolean;
  highlight: PageHighlightState | null;
  registerPageRef: (pageNo: number, el: HTMLDivElement | null) => void;
}

const PdfPageSlot = React.memo(function PdfPageSlot({
  pdf,
  pageNumber,
  scale,
  defaultSize,
  shouldRender,
  highlight,
  registerPageRef,
}: PdfPageSlotProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);

  const displayWidth = Math.max(120, Math.round((naturalSize?.width ?? defaultSize.width) * scale));
  const displayHeight = Math.max(160, Math.round((naturalSize?.height ?? defaultSize.height) * scale));

  useEffect(() => {
    if (!shouldRender) {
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

        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) {
          page.cleanup();
          return;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          page.cleanup();
          return;
        }

        // Cap DPR (<= 1.5) and total pixel area (<= 4,000,000 px) to control memory usage
        const baseDpr = Math.min(window.devicePixelRatio || 1, MAX_CANVAS_DPR);
        const rawArea = viewport.width * baseDpr * viewport.height * baseDpr;
        const areaFactor = rawArea > MAX_CANVAS_PIXELS ? Math.sqrt(MAX_CANVAS_PIXELS / rawArea) : 1;
        const effectiveDpr = Math.max(0.5, baseDpr * areaFactor);

        canvas.width = Math.max(1, Math.floor(viewport.width * effectiveDpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * effectiveDpr));
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        ctx.setTransform(effectiveDpr, 0, 0, effectiveDpr, 0, 0);

        renderTask = page.render({ canvasContext: ctx, viewport });
        await renderTask.promise;
      } catch {
        // Ignore cancellation during rapid scrolling or zooming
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
    };
  }, [pdf, pageNumber, scale, shouldRender]);

  // Release GPU/Skia bitmap memory strictly when leaving the virtualized window or unmounting
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!shouldRender && canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    return () => {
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
        'relative mx-auto mb-5 overflow-hidden rounded-lg border border-border bg-white shadow-card transition-shadow',
        activeHighlight && 'pdf-page-citation-active'
      )}
      style={{ width: displayWidth, height: displayHeight }}
    >
      {shouldRender ? (
        <canvas ref={canvasRef} data-testid={`pdf-canvas-${pageNumber}`} className="block" />
      ) : (
        <div
          data-pdf-virtual-placeholder="true"
          className="flex h-full w-full flex-col items-center justify-center bg-[#FAF8F4] text-[#8E8A82] select-none"
        >
          <span className="font-mono text-[13px] tabular-nums">第 {pageNumber} 页</span>
        </div>
      )}

      {/* Subtle Page Number Seal */}
      <span className="pointer-events-none absolute right-2.5 top-2.5 rounded-md bg-black/55 px-2 py-0.5 font-mono text-[12px] text-white backdrop-blur-sm tabular-nums">
        第 {pageNumber} 页
      </span>

      {/* Whole-Page Citation Focus Seal (No fragmented word-level bbox boxes) */}
      {activeHighlight && (
        <div
          key={activeHighlight.nonce}
          data-testid="pdf-page-highlight-badge"
          className="pointer-events-none absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-lg border border-cinnabar/40 bg-cinnabar px-2.5 py-1 text-[12.5px] font-medium text-white shadow-popover"
        >
          <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{activeHighlight.label}</span>
        </div>
      )}
    </div>
  );
});

export function PdfCitationViewer({ notebookId, documentId }: PdfCitationViewerProps) {
  const targetCitation = useWorkbenchStore((s) => s.targetCitation);

  const [zoomMode, setZoomMode] = useState<'fit-width' | 'manual'>('fit-width');
  const [manualScale, setManualScale] = useState(1.0);
  const [basePageSize, setBasePageSize] = useState({ width: 595, height: 842 });
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(true);
  const [pageHighlight, setPageHighlight] = useState<PageHighlightState | null>(null);
  const [showOutline, setShowOutline] = useState(false);
  const [outlineTab, setOutlineTab] = useState<'toc' | 'pages'>('toc');
  const [visiblePages, setVisiblePages] = useState<number[]>([1, 2, 3]);
  const [pinnedPage, setPinnedPage] = useState<number | null>(null);

  const { ref: scrollViewportRef, width: viewportWidth } = useContainerWidth(680);
  const pageElsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const visibleSetRef = useRef<Set<number>>(new Set([1, 2, 3]));

  const previewQuery = useQuery({
    queryKey: ['preview', notebookId, documentId],
    queryFn: () => fetchSourcePreview(notebookId, documentId),
    gcTime: 120_000,
  });

  // Load PDF binary with Authorization: Bearer header passthrough + strict destroy on switch/unmount
  useEffect(() => {
    const rawUrl = previewQuery.data?.raw_url;
    if (!rawUrl) return;

    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;
    setPdfLoading(true);
    setPdfError(null);
    setPdfDoc(null);
    setVisiblePages([1, 2, 3]);
    visibleSetRef.current = new Set([1, 2, 3]);

    async function load() {
      try {
        const { url, token } = await buildAuthorizedUrl(rawUrl!);
        const isDirect = url.startsWith('blob:') || url.startsWith('data:');
        const task = getDocument(
          isDirect
            ? { url }
            : {
                url,
                httpHeaders: { Authorization: `Bearer ${token}` },
              }
        );
        const doc = await task.promise;
        if (cancelled) {
          void doc.destroy();
          return;
        }
        loadedDoc = doc;

        // Inspect page 1 natural dimensions for accurate Fit-Width scaling
        try {
          const p1 = await doc.getPage(1);
          if (!cancelled) {
            const vp = p1.getViewport({ scale: 1 });
            setBasePageSize({ width: vp.width || 595, height: vp.height || 842 });
          }
          p1.cleanup();
        } catch {
          // Keep standard A4 fallback dimensions
        }

        if (!cancelled) {
          setPdfDoc(doc);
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
      if (loadedDoc) {
        void loadedDoc.destroy();
      }
    };
  }, [previewQuery.data?.raw_url, documentId]);

  const preview = previewQuery.data;
  const pageCount = pdfDoc?.numPages || preview?.page_count || 0;

  // Compute responsive Fit-Width scale so narrow windows never clip PDF pages horizontally
  const fitScale = useMemo(() => {
    const horizontalPadding = viewportWidth < 520 ? 24 : 44;
    const usableWidth = Math.max(220, viewportWidth - horizontalPadding);
    const raw = usableWidth / Math.max(200, basePageSize.width);
    return Number(Math.min(2.2, Math.max(0.35, raw)).toFixed(3));
  }, [viewportWidth, basePageSize.width]);

  const effectiveScale = zoomMode === 'fit-width' ? fitScale : manualScale;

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
        rootMargin: '280px 0px',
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

  const scrollToPage = useCallback((pageNo: number) => {
    setPinnedPage(pageNo);
    const el = pageElsRef.current.get(pageNo);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  // React to page-level citation clicks from RightAgentPane / StudioCanvas
  useEffect(() => {
    if (!targetCitation || targetCitation.document_id !== documentId) return;
    const targetPage = Math.max(1, targetCitation.page_no || 1);
    setPinnedPage(targetPage);
    setPageHighlight({
      pageNo: targetPage,
      label: `引用 [${targetCitation.index}] · 第 ${targetPage} 页`,
      nonce: targetCitation._nonce,
    });
    const scrollTimer = window.setTimeout(() => {
      scrollToPage(targetPage);
    }, 80);
    return () => {
      window.clearTimeout(scrollTimer);
    };
  }, [targetCitation, documentId, pdfDoc, scrollToPage]);

  // Build concise chapter outline + 1-row-per-page index (replaces noisy 589-block anchor list)
  const tocNodes: SourceTocNode[] = useMemo(() => preview?.toc_nodes ?? [], [preview?.toc_nodes]);

  useEffect(() => {
    setOutlineTab(tocNodes.length > 0 ? 'toc' : 'pages');
  }, [tocNodes.length, documentId]);

  const pageSummaries: PageSummaryItem[] = useMemo(() => {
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
  }, [preview?.units, pageCount]);

  const handleStepZoom = (delta: number) => {
    const base = effectiveScale;
    const next = Math.min(2.2, Math.max(0.4, Number((base + delta).toFixed(2))));
    setManualScale(next);
    setZoomMode('manual');
  };

  return (
    <div className="flex h-full min-w-0 flex-col bg-canvas">
      {/* PDF Toolbar */}
      <div className="flex min-h-[40px] shrink-0 flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 border-b border-border bg-elevated px-3.5 py-1.5 text-[13px]">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <span className="min-w-0 truncate font-medium text-foreground">
            {preview?.name || 'PDF 预览'}
          </span>
          {pageCount > 0 && (
            <Badge variant="neutral" className="hidden lg:inline-flex shrink-0 font-mono tabular-nums">
              共 {pageCount} 页
            </Badge>
          )}
          {pageHighlight && (
            <Badge
              variant="accent"
              className="max-w-[190px] truncate border-cinnabar-border bg-cinnabar-bg text-cinnabar"
            >
              {pageHighlight.label}
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant={showOutline ? 'secondary' : 'ghost'}
            size="xs"
            data-testid="pdf-outline-toggle"
            onClick={() => setShowOutline((v) => !v)}
          >
            <ListTree className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>页码/章节目录</span>
          </Button>
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <Button
            variant={zoomMode === 'fit-width' ? 'secondary' : 'ghost'}
            size="xs"
            data-testid="pdf-fit-width-btn"
            aria-pressed={zoomMode === 'fit-width'}
            title="自适应容器宽度"
            onClick={() => setZoomMode('fit-width')}
          >
            <Maximize2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden md:inline">自适应</span>
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="缩小"
            onClick={() => handleStepZoom(-0.15)}
          >
            <ZoomOut className="h-4 w-4" aria-hidden="true" />
          </Button>
          <span
            data-testid="pdf-zoom-percent"
            className="w-12 text-center font-mono text-[12.5px] text-secondary-foreground tabular-nums"
          >
            {Math.round(effectiveScale * 100)}%
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="放大"
            onClick={() => handleStepZoom(0.15)}
          >
            <ZoomIn className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Body: Optional Concise Page/Chapter Sidebar + Virtualized PDF Scroll */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {showOutline && preview && (
          <aside
            aria-label="页码与章节目录"
            className="flex w-60 shrink-0 flex-col border-r border-border bg-sidebar"
          >
            {tocNodes.length > 0 && (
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

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {outlineTab === 'toc' && tocNodes.length > 0 ? (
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

        <div
          ref={scrollViewportRef}
          data-testid="pdf-scroll-container"
          className="min-w-0 flex-1 overflow-auto px-3 py-5 sm:px-5"
        >
          {previewQuery.isLoading || pdfLoading ? (
            <div className="flex h-full items-center justify-center gap-2 text-[14px] text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
              正在加载原文档页面...
            </div>
          ) : pdfError || !pdfDoc ? (
            <div className="mx-auto max-w-lg rounded-2xl border border-border bg-elevated p-6 text-center space-y-2.5 shadow-card">
              <AlertTriangle className="mx-auto h-6 w-6 text-warning" aria-hidden="true" />
              <div className="text-[15px] font-semibold text-foreground">PDF 二进制渲染暂不可用</div>
              <p className="text-[13px] text-muted-foreground">{pdfError}</p>
              {preview && preview.units.length > 0 && (
                <div className="mt-4 space-y-2.5 text-left border-t border-border pt-4">
                  <div className="text-[13px] font-medium text-secondary-foreground">
                    已提取的原文结构化段落：
                  </div>
                  {preview.units.slice(0, 20).map((u) => (
                    <div key={u.unit_id} className="rounded-lg border border-border bg-canvas p-3 text-[14px]">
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
                  defaultSize={basePageSize}
                  shouldRender={activeRenderPages.has(pageNumber)}
                  highlight={pageHighlight}
                  registerPageRef={registerPageRef}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
