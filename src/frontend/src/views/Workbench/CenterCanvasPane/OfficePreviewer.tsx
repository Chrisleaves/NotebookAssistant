import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Image as ImageIcon,
  Info,
  LayoutList,
  Loader2,
  Maximize2,
  Presentation,
  StickyNote,
  X,
} from 'lucide-react';
import { fetchSourcePreview } from '@/api/endpoints/tree';
import { buildAuthorizedUrl } from '@/api/client';
import { isTauriRuntime, openWithDefaultApp } from '@/api/tauriBridge';
import type { PptxRenderEngine, SourceMediaImage, SourceUnit } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { FileTypeBadgeIcon } from '@/components/FileTypeBadgeIcon';
import { observeOnceInView } from '@/lib/lazyObserver';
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

function getRenderEngineLabel(engine?: PptxRenderEngine | null): string | null {
  if (engine === 'powerpoint') return 'PowerPoint 原版渲染';
  if (engine === 'wps') return 'WPS 原版渲染';
  if (engine === 'libreoffice') return '内置引擎原版渲染';
  return null;
}

interface LightboxEntry {
  media: SourceMediaImage;
  slideTitle: string;
}

interface AuthorizedSlideImageProps {
  media: SourceMediaImage;
  indexOnSlide: number;
  slideTitle: string;
  onOpenLightbox: (media: SourceMediaImage, resolvedSrc: string | null) => void;
}

const AuthorizedSlideImage = React.memo(function AuthorizedSlideImage({
  media,
  indexOnSlide,
  slideTitle,
  onOpenLightbox,
}: AuthorizedSlideImageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(
    () => typeof IntersectionObserver === 'undefined'
  );
  const [imgSrc, setImgSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (inView || !containerRef.current) return;
    return observeOnceInView(containerRef.current, () => setInView(true), '400px 0px');
  }, [inView]);

  useEffect(() => {
    if (!inView) return;

    let cancelled = false;
    let createdObjectUrl: string | null = null;
    const controller = new AbortController();

    async function loadMedia() {
      setLoading(true);
      setFailed(false);
      try {
        const { url, token } = await buildAuthorizedUrl(media.media_url);
        if (url.startsWith('data:') || url.startsWith('blob:')) {
          if (!cancelled) {
            setImgSrc(url);
            setLoading(false);
          }
          return;
        }
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        createdObjectUrl = objectUrl;
        setImgSrc(objectUrl);
        setLoading(false);
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        setFailed(true);
        setLoading(false);
      }
    }

    void loadMedia();

    return () => {
      cancelled = true;
      controller.abort();
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [inView, media.media_url]);

  return (
    <div
      ref={containerRef}
      data-testid={`pptx-slide-image-${media.page_no}-${indexOnSlide}`}
      className="group relative overflow-hidden rounded-xl border border-border bg-canvas/85 shadow-subtle transition-all hover:border-accent/50"
    >
      {loading || (!imgSrc && !failed) ? (
        <div className="flex h-48 w-full flex-col items-center justify-center gap-2 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
          <span>加载幻灯片配图...</span>
        </div>
      ) : failed || !imgSrc ? (
        <div className="flex h-40 w-full flex-col items-center justify-center gap-1.5 text-[12.5px] text-muted-foreground">
          <ImageIcon className="h-5 w-5 opacity-60" aria-hidden="true" />
          <span>图片暂无法显示（{media.filename}）</span>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onOpenLightbox(media, imgSrc)}
          aria-label={`放大查看 ${slideTitle} 配图 ${indexOnSlide + 1}`}
          className="relative block w-full cursor-zoom-in text-left"
        >
          <img
            src={imgSrc}
            alt={`${slideTitle} 配图 ${indexOnSlide + 1}`}
            loading="lazy"
            decoding="async"
            className="mx-auto max-h-[380px] w-full object-contain bg-white/90 p-2"
          />
          <span className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-md bg-black/60 px-2 py-0.5 text-[12px] text-white opacity-0 transition-opacity group-hover:opacity-100">
            <Maximize2 className="h-3 w-3" aria-hidden="true" />
            放大预览
          </span>
        </button>
      )}

      <div className="flex items-center justify-between border-t border-border/70 bg-elevated/85 px-3 py-1.5 text-[12px] text-muted-foreground">
        <span className="truncate">
          第 {media.page_no} 页 · 图 {indexOnSlide + 1}
        </span>
        {media.width && media.height ? (
          <span className="shrink-0 font-mono tabular-nums">
            {media.width}×{media.height}
          </span>
        ) : null}
      </div>
    </div>
  );
});

function LightboxModal({
  entries,
  activeIndex,
  initialSrc,
  onChangeIndex,
  onClose,
}: {
  entries: LightboxEntry[];
  activeIndex: number;
  initialSrc: string | null;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
}) {
  const entry = entries[activeIndex];
  const initialIndexRef = useRef<number | null>(initialSrc ? activeIndex : null);
  const [src, setSrc] = useState<string | null>(initialSrc);
  const [loading, setLoading] = useState(!initialSrc);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && activeIndex > 0) onChangeIndex(activeIndex - 1);
      else if (e.key === 'ArrowRight' && activeIndex < entries.length - 1)
        onChangeIndex(activeIndex + 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, entries.length, onChangeIndex, onClose]);

  useEffect(() => {
    if (!entry) return;
    // Reuse already-resolved blob/data URL from the thumbnail on initial open;
    // never revoke initialSrc because ownership stays with AuthorizedSlideImage.
    if (initialSrc && activeIndex === initialIndexRef.current) {
      setSrc(initialSrc);
      setLoading(false);
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;
    const controller = new AbortController();

    async function fetchLightboxImage() {
      setLoading(true);
      try {
        const { url, token } = await buildAuthorizedUrl(entry.media.media_url);
        if (url.startsWith('data:') || url.startsWith('blob:')) {
          if (!cancelled) {
            setSrc(url);
            setLoading(false);
          }
          return;
        }
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        createdUrl = objectUrl;
        setSrc(objectUrl);
        setLoading(false);
      } catch {
        if (!cancelled) setLoading(false);
      }
    }

    void fetchLightboxImage();
    return () => {
      cancelled = true;
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [entry, activeIndex, initialSrc]);

  if (!entry) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="幻灯片图片灯箱预览"
      data-testid="pptx-lightbox-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/80 p-5 backdrop-blur-md animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[92vh] max-w-[92vw] flex-col items-center gap-3"
      >
        <div className="flex w-full items-center justify-between gap-4 rounded-xl bg-black/60 px-4 py-2 text-[13.5px] text-white backdrop-blur-md">
          <span className="truncate font-medium">
            {entry.slideTitle} · 第 {entry.media.page_no} 页（{activeIndex + 1}/{entries.length}）
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {entries.length > 1 && (
              <>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={activeIndex <= 0}
                  onClick={() => onChangeIndex(activeIndex - 1)}
                  aria-label="上一张图片"
                  className="text-white hover:bg-white/15"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={activeIndex >= entries.length - 1}
                  onClick={() => onChangeIndex(activeIndex + 1)}
                  aria-label="下一张图片"
                  className="text-white hover:bg-white/15"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </>
            )}
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={onClose}
              aria-label="关闭图片预览"
              className="text-white hover:bg-white/15"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>

        <div className="flex min-h-[260px] items-center justify-center rounded-xl bg-white/95 p-3 shadow-2xl">
          {loading || !src ? (
            <div className="flex items-center gap-2 px-10 py-12 text-[14px] text-neutral-600">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              正在加载高清图片...
            </div>
          ) : (
            <img
              src={src}
              alt={`${entry.slideTitle} 高清大图`}
              className="max-h-[78vh] max-w-[86vw] object-contain"
            />
          )}
        </div>
      </div>
    </div>
  );
}

export function OfficePreviewer({ notebookId, documentId, fileExt, relPath }: OfficePreviewerProps) {
  const targetCitation = useWorkbenchStore((s) => s.targetCitation);
  const [viewMode, setViewMode] = useState<'slides' | 'structured'>('slides');
  const [highlightedPage, setHighlightedPage] = useState<number | null>(null);
  const [highlightedUnitId, setHighlightedUnitId] = useState<string | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    index: number;
    initialSrc: string | null;
  } | null>(null);

  const slideRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const unitRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    setViewMode('slides');
  }, [documentId]);

  const previewQuery = useQuery({
    queryKey: ['preview', notebookId, documentId],
    queryFn: () => fetchSourcePreview(notebookId, documentId),
    gcTime: 120_000,
  });

  const isPpt = fileExt === '.pptx';
  const preview = previewQuery.data;
  const hasNativeSlidesPdf = Boolean(isPpt && preview?.rendered_pdf_url);
  const effectivePptMode: 'slides' | 'structured' =
    hasNativeSlidesPdf && viewMode === 'slides' ? 'slides' : 'structured';
  const engineLabel = getRenderEngineLabel(preview?.render_engine);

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

    // Pure browser dev mode fallback: fetch authorized raw file and trigger local download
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
      a.href = blobUrl;
      a.download = preview.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 15_000);
      pushToast('已下载原文件，桌面端将直接调用默认软件打开', 'info', preview.name);
    } catch (err) {
      pushToast('获取原文件失败', 'error', (err as Error).message);
    }
  }, [preview, relPath]);

  // Build unified per-slide data (supports slides with text, tables, speaker notes, AND image-only slides)
  const pptSlides = useMemo(() => {
    if (!isPpt || !preview) return [];
    const textMap = new Map<number, { main: SourceUnit[]; notes: SourceUnit[] }>();
    const mediaMap = new Map<number, SourceMediaImage[]>();

    let maxSlide = preview.page_count || 0;
    for (const unit of preview.units) {
      maxSlide = Math.max(maxSlide, unit.page_no);
      const bucket = textMap.get(unit.page_no) || { main: [], notes: [] };
      if (unit.unit_type === 'slide_notes') bucket.notes.push(unit);
      else bucket.main.push(unit);
      textMap.set(unit.page_no, bucket);
    }
    for (const img of preview.media_images ?? []) {
      maxSlide = Math.max(maxSlide, img.page_no);
      const arr = mediaMap.get(img.page_no) || [];
      arr.push(img);
      mediaMap.set(img.page_no, arr);
    }

    const slides: Array<{
      slideNo: number;
      title: string;
      main: SourceUnit[];
      notes: SourceUnit[];
      images: SourceMediaImage[];
    }> = [];
    for (let s = 1; s <= maxSlide; s++) {
      const bucket = textMap.get(s) || { main: [], notes: [] };
      const images = mediaMap.get(s) || [];
      if (bucket.main.length === 0 && bucket.notes.length === 0 && images.length === 0) {
        continue;
      }
      const title =
        bucket.main[0]?.heading_path?.trim() || `Slide ${s}`;
      slides.push({
        slideNo: s,
        title,
        main: bucket.main,
        notes: bucket.notes,
        images,
      });
    }
    return slides;
  }, [isPpt, preview]);

  const allLightboxEntries = useMemo<LightboxEntry[]>(() => {
    const out: LightboxEntry[] = [];
    for (const slide of pptSlides) {
      for (const img of slide.images) {
        out.push({ media: img, slideTitle: slide.title });
      }
    }
    return out;
  }, [pptSlides]);

  const handleOpenLightbox = useCallback(
    (media: SourceMediaImage, resolvedSrc: string | null) => {
      const idx = allLightboxEntries.findIndex(
        (e) => e.media.filename === media.filename && e.media.page_no === media.page_no
      );
      if (idx >= 0) {
        setLightboxState({ index: idx, initialSrc: resolvedSrc });
      }
    },
    [allLightboxEntries]
  );

  // Page-level citation scroll & pulse highlight (for DOCX and PPTX structured view)
  useEffect(() => {
    if (!targetCitation || targetCitation.document_id !== documentId || !preview) return;
    if (isPpt && effectivePptMode === 'slides') return;

    if (isPpt) {
      const pageNo = targetCitation.page_no || 1;
      setHighlightedPage(pageNo);
      const el = slideRefs.current.get(pageNo);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      const timer = window.setTimeout(() => setHighlightedPage(null), 3200);
      return () => window.clearTimeout(timer);
    }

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
    const timer = window.setTimeout(() => setHighlightedUnitId(null), 3200);
    return () => window.clearTimeout(timer);
  }, [targetCitation, documentId, isPpt, effectivePptMode, preview]);

  const pptToolbarControls = useMemo(
    () =>
      isPpt ? (
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="幻灯片视图切换"
            data-testid="pptx-view-switcher"
            className="inline-flex max-w-full flex-wrap items-center rounded-lg border border-border bg-canvas/90 p-0.5"
          >
            <button
              type="button"
              data-testid="pptx-mode-slides"
              disabled={!hasNativeSlidesPdf}
              title={
                hasNativeSlidesPdf
                  ? '切换为内置引擎高保真原版幻灯片视图'
                  : '当前环境暂未就绪内置 PPTX 渲染引擎，暂不可用原版渲染'
              }
              onClick={() => setViewMode('slides')}
              className={cn(
                'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-[12px] font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45',
                effectivePptMode === 'slides'
                  ? 'bg-elevated text-foreground shadow-subtle'
                  : 'text-secondary-foreground hover:text-foreground'
              )}
            >
              <Presentation className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>原版幻灯片视图</span>
            </button>
            <button
              type="button"
              data-testid="pptx-mode-structured"
              title="切换为结构化文字与独立配图灯箱视图，便于复制文本"
              onClick={() => setViewMode('structured')}
              className={cn(
                'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-[12px] font-medium transition-colors cursor-pointer',
                effectivePptMode === 'structured'
                  ? 'bg-elevated text-foreground shadow-subtle'
                  : 'text-secondary-foreground hover:text-foreground'
              )}
            >
              <LayoutList className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>结构化文本与配图视图</span>
            </button>
          </div>

          <Button
            variant="outline"
            size="xs"
            data-testid="pptx-open-external"
            onClick={() => void handleOpenWithDefaultApp()}
            title="使用系统默认软件打开原文档"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>用默认软件打开</span>
          </Button>
        </div>
      ) : null,
    [isPpt, hasNativeSlidesPdf, effectivePptMode, handleOpenWithDefaultApp]
  );

  if (previewQuery.isLoading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center text-[14px] text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin text-accent" aria-hidden="true" />
        <span>
          {isPpt
            ? '正在准备高保真原版幻灯片预览（首次打开大型 PPT 将调用本机引擎缓存）...'
            : '正在加载结构化文档预览...'}
        </span>
      </div>
    );
  }

  if (!preview) {
    return (
      <div className="flex h-full items-center justify-center text-[14px] text-muted-foreground">
        暂无可预览内容
      </div>
    );
  }

  const totalImages = preview.media_images?.length ?? 0;

  // High-fidelity WYSIWYG Native Slides View (reusing PdfCitationViewer virtualized kernel)
  if (isPpt && effectivePptMode === 'slides' && preview.rendered_pdf_url) {
    return (
      <PdfCitationViewer
        notebookId={notebookId}
        documentId={documentId}
        mode="pptx"
        pdfUrlOverride={preview.rendered_pdf_url}
        previewOverride={preview}
        engineBadge={engineLabel}
        toolbarExtra={pptToolbarControls}
      />
    );
  }

  return (
    <div
      data-testid={isPpt ? 'pptx-structured-viewer' : 'docx-structured-viewer'}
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
            {isPpt ? `${preview.page_count} 页幻灯片` : `约 ${preview.page_count} 页`}
          </Badge>
          {isPpt && totalImages > 0 && (
            <Badge variant="accent" className="font-mono tabular-nums shrink-0">
              <ImageIcon className="h-3 w-3" aria-hidden="true" />
              {totalImages} 张配图
            </Badge>
          )}
        </div>
        {isPpt ? (
          pptToolbarControls
        ) : (
          <Button
            variant="outline"
            size="xs"
            onClick={() => void handleOpenWithDefaultApp()}
            title="使用系统默认软件打开原文档"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>用默认软件打开</span>
          </Button>
        )}
      </div>

      {/* Subtle non-blocking notice when native PPT engine is unavailable */}
      {isPpt && !hasNativeSlidesPdf && (
        <div
          data-testid="pptx-fallback-notice"
          className="flex items-center gap-2 border-b border-border/80 bg-sidebar/80 px-4 py-2 text-[12.5px] text-secondary-foreground"
        >
          <Info className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            当前环境暂未就绪内置 PPTX 原版渲染引擎，已自动回退为结构化文字与配图视图（支持复制文字与灯箱查看大图）。
          </span>
        </div>
      )}

      {/* Document Content */}
      <div className="min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-7">
        {isPpt ? (
          <div className="mx-auto max-w-4xl space-y-6">
            {pptSlides.map((slide) => {
              const active = highlightedPage === slide.slideNo;
              return (
                <section
                  key={slide.slideNo}
                  ref={(el) => {
                    if (el) slideRefs.current.set(slide.slideNo, el as HTMLDivElement);
                    else slideRefs.current.delete(slide.slideNo);
                  }}
                  data-slide-no={slide.slideNo}
                  className="space-y-2.5"
                  style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 420px' }}
                >
                  <div
                    className={cn(
                      'relative flex min-h-[240px] flex-col justify-between rounded-2xl border border-border bg-elevated p-6 sm:p-7 shadow-card transition-all',
                      active && 'pdf-page-citation-active'
                    )}
                  >
                    {/* Slide Top Bar */}
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <Badge variant="accent" className="font-mono shrink-0">
                          第 {slide.slideNo} 页
                        </Badge>
                        <h3 className="truncate text-[16px] font-semibold text-foreground">
                          {slide.title}
                        </h3>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {slide.images.length > 0 && (
                          <Badge variant="neutral" className="font-mono tabular-nums">
                            <ImageIcon className="h-3 w-3" aria-hidden="true" />
                            {slide.images.length} 图
                          </Badge>
                        )}
                        {active && (
                          <Badge className="border-cinnabar/40 bg-cinnabar text-white">
                            <BookOpen className="h-3 w-3" aria-hidden="true" />
                            引用定位命中
                          </Badge>
                        )}
                      </div>
                    </div>

                    {/* Slide Text & Markdown Tables */}
                    {slide.main.length > 0 && (
                      <div className="space-y-3">
                        {slide.main.map((unit) => (
                          <div key={unit.unit_id} className="nb-prose text-[15px] leading-[1.78]">
                            <ReactMarkdown remarkPlugins={REMARK_PLUGINS}>
                              {unit.content}
                            </ReactMarkdown>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Extracted Slide Embedded Images */}
                    {slide.images.length > 0 && (
                      <div
                        className={cn(
                          'mt-4 grid gap-3',
                          slide.images.length === 1
                            ? 'grid-cols-1 max-w-2xl mx-auto w-full'
                            : 'grid-cols-1 sm:grid-cols-2'
                        )}
                      >
                        {slide.images.map((img, idx) => (
                          <AuthorizedSlideImage
                            key={`${img.page_no}-${img.filename}`}
                            media={img}
                            indexOnSlide={idx}
                            slideTitle={slide.title}
                            onOpenLightbox={handleOpenLightbox}
                          />
                        ))}
                      </div>
                    )}

                    {/* Slide Footer */}
                    <div className="mt-5 flex items-center justify-between border-t border-border/60 pt-2.5 text-[12px] text-muted-foreground">
                      <span className="truncate">{preview.name}</span>
                      <span className="font-mono tabular-nums">
                        Slide {slide.slideNo} / {preview.page_count}
                      </span>
                    </div>
                  </div>

                  {/* Speaker Notes */}
                  {slide.notes.map((noteUnit) => (
                    <div
                      key={noteUnit.unit_id}
                      className="flex items-start gap-2.5 rounded-xl border border-border bg-sidebar px-4 py-3 text-[13.5px] leading-relaxed text-secondary-foreground"
                    >
                      <StickyNote
                        className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                        aria-hidden="true"
                      />
                      <div>
                        <span className="font-semibold text-foreground">演讲者备注：</span>
                        {noteUnit.content}
                      </div>
                    </div>
                  ))}
                </section>
              );
            })}
          </div>
        ) : (
          /* Word (.docx) & Structured Text Paper Sheet */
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
                  <div className="nb-prose text-[15.5px] leading-[1.78]">
                    <ReactMarkdown remarkPlugins={REMARK_PLUGINS}>{unit.content}</ReactMarkdown>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Image Lightbox Preview */}
      {lightboxState && (
        <LightboxModal
          entries={allLightboxEntries}
          activeIndex={lightboxState.index}
          initialSrc={lightboxState.initialSrc}
          onChangeIndex={(nextIdx) =>
            setLightboxState({ index: nextIdx, initialSrc: null })
          }
          onClose={() => setLightboxState(null)}
        />
      )}
    </div>
  );
}
