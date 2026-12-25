import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  Download,
  ExternalLink,
  Loader2,
  Palette,
  Save,
  Sparkles,
  Square,
  StickyNote,
  Wand2,
} from 'lucide-react';
import {
  exportDeckPptx,
  getStudioArtifact,
  listStudioArtifacts,
  promoteArtifactToNote,
  regenerateDeckSlide,
  saveDeck,
} from '@/api/endpoints/studio';
import { openWithDefaultApp } from '@/api/tauriBridge';
import type {
  DeckSchema,
  DeckSlide,
  DeckSlideKpi,
  DeckSlideLayout,
  DeckThemePreset,
} from '@/api/types';
import { useStudioStore } from '@/stores/useStudioStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { StudioKindIcon } from '@/components/StudioKindIcon';
import {
  canFetchArtifactDetail,
  resolveArtifactId,
  StudioCitationChip,
} from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { PptxTemplateSelector } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/PptxTemplateSelector';
import { useContainerWidth } from '@/hooks/useContainerWidth';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { pushToast } from '@/components/ui/toast';
import { ensureModelConfigured, triggerApiKeyAlertIfMatched } from '@/lib/modelGuard';
import { cn } from '@/lib/utils';

interface DeckSlideEditorProps {
  notebookId: string;
  tabId: string;
  artifactId?: string;
  relPath: string;
}

import {
  DECK_THEMES,
  type ThemeVisualStyle,
} from '@/views/Workbench/CenterCanvasPane/StudioCanvas/deckThemes';

export { DECK_THEMES, type ThemeVisualStyle };

const LAYOUT_LABELS: Record<DeckSlideLayout, string> = {
  cover: '封面 Cover',
  agenda: '目录 Agenda',
  bullets: '要点 Bullets',
  two_column: '双栏对比',
  table: '数据表格',
  kpi_cards: '指标卡片 KPI',
  summary: '总结 Summary',
};

function deriveKpis(slide: DeckSlide): DeckSlideKpi[] {
  const explicit = slide.kpi_cards?.length ? slide.kpi_cards : slide.kpis;
  if (explicit && explicit.length > 0) return explicit;
  if (slide.columns && slide.columns.length > 0) {
    return slide.columns.map((c) => ({
      label: c.heading,
      value: c.points[0] || '—',
      note: c.points.slice(1).join(' · '),
    }));
  }
  return slide.bullets.slice(0, 4).map((b, i) => {
    const parts = b.split(/[:：|]/);
    return {
      label: parts[0]?.trim() || `指标 ${i + 1}`,
      value: parts[1]?.trim() || b,
      note: parts.slice(2).join(' · ').trim(),
    };
  });
}

export function DeckSlideEditor({
  notebookId,
  tabId,
  artifactId,
  relPath,
}: DeckSlideEditorProps) {
  const queryClient = useQueryClient();
  const { setTabDirty, openDocumentTab } = useWorkbenchStore.getState();
  const streamState = useStudioStore(
    (s) => s.deckStreams[tabId] || (artifactId ? s.deckStreams[artifactId] : undefined)
  );
  const preferredPptxTemplateId = useStudioStore((s) => s.preferredPptxTemplateId);
  const { abortActiveJob, setPreferredPptxTemplateId } = useStudioStore.getState();

  const isStreaming = streamState?.status === 'streaming';
  const candidateId = streamState?.artifactId || artifactId || tabId;
  const needsArtifactLookup =
    !isStreaming &&
    Boolean(candidateId) &&
    !candidateId.startsWith('art_') &&
    !candidateId.startsWith('draft_');

  const artifactsListQuery = useQuery({
    queryKey: ['studio-artifacts', notebookId],
    queryFn: () => listStudioArtifacts(notebookId),
    enabled: needsArtifactLookup,
    staleTime: 30_000,
  });

  const resolvedId = resolveArtifactId(
    artifactsListQuery.data?.items,
    candidateId,
    streamState?.relPath || relPath
  );

  const detailQuery = useQuery({
    queryKey: ['studio-artifact', notebookId, resolvedId],
    queryFn: () => getStudioArtifact(notebookId, resolvedId),
    enabled: !isStreaming && canFetchArtifactDetail(resolvedId, artifactsListQuery.isFetched),
  });

  const { ref: containerRef, width: containerWidth } = useContainerWidth(800);
  const useSideRail = containerWidth >= 780;
  const [localDeck, setLocalDeck] = useState<DeckSchema | null>(null);
  const [dirty, setDirty] = useState(false);
  const editRevisionRef = useRef(0);
  const [selectedIndex, setSelectedIndex] = useState<number>(1);
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenInstruction, setRegenInstruction] = useState('');
  const [exportedInfo, setExportedInfo] = useState<{
    rel: string;
    abs: string;
    templateName?: string | null;
  } | null>(null);

  // Synchronize incoming stream or loaded artifact into local editable deck
  useEffect(() => {
    if (isStreaming && streamState?.deck) {
      setLocalDeck(streamState.deck);
      if (streamState.deck.slides.length > 0) {
        setSelectedIndex(streamState.deck.slides[streamState.deck.slides.length - 1].slide_index);
      }
      return;
    }
    if (!dirty && detailQuery.data?.content && typeof detailQuery.data.content === 'object') {
      const loaded = detailQuery.data.content as DeckSchema;
      setLocalDeck(loaded);
      if (loaded.slides.length > 0) {
        setSelectedIndex((prev) =>
          loaded.slides.some((s) => s.slide_index === prev) ? prev : loaded.slides[0].slide_index
        );
      }
    } else if (!dirty && streamState?.deck && !localDeck) {
      setLocalDeck(streamState.deck);
    }
  }, [isStreaming, streamState?.deck, detailQuery.data?.content, dirty, localDeck]);

  const activeArtifactId =
    streamState?.artifactId ||
    detailQuery.data?.id ||
    (resolvedId.startsWith('draft_') ? undefined : resolvedId);

  const markDeckChanged = (updater: (prev: DeckSchema) => DeckSchema) => {
    if (isStreaming) return;
    editRevisionRef.current += 1;
    setLocalDeck((prev) => (prev ? updater(prev) : prev));
    setDirty(true);
    setTabDirty(tabId, true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!activeArtifactId || !localDeck) throw new Error('当前演示文稿尚未完成落盘');
      const rev = editRevisionRef.current;
      const saved = await saveDeck(notebookId, activeArtifactId, localDeck);
      return { saved, rev };
    },
    onSuccess: ({ saved, rev }) => {
      if (editRevisionRef.current === rev) {
        setLocalDeck(saved);
        setDirty(false);
        setTabDirty(tabId, false);
      }
      void queryClient.invalidateQueries({ queryKey: ['studio-artifact', notebookId, activeArtifactId] });
      void queryClient.invalidateQueries({ queryKey: ['studio-artifacts', notebookId] });
      pushToast('PPT 结构已保存', 'success');
    },
    onError: (err: Error) => pushToast('保存 PPT 失败', 'error', err.message),
  });

  const regenMutation = useMutation({
    mutationFn: async () => {
      if (!activeArtifactId) throw new Error('演示文稿尚未完成落盘');
      if (dirty && localDeck) {
        const saveRev = editRevisionRef.current;
        await saveDeck(notebookId, activeArtifactId, localDeck);
        if (editRevisionRef.current === saveRev) {
          setDirty(false);
          setTabDirty(tabId, false);
        }
      }
      const startRev = editRevisionRef.current;
      const updatedSlide = await regenerateDeckSlide(notebookId, activeArtifactId, {
        slide_index: selectedIndex,
        instruction: regenInstruction.trim() || '精简提炼要点并保留原文引用',
      });
      return { updatedSlide, startRev };
    },
    onSuccess: ({ updatedSlide, startRev }) => {
      setLocalDeck((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          slides: prev.slides.map((s) =>
            s.slide_index === updatedSlide.slide_index ? updatedSlide : s
          ),
        };
      });
      if (editRevisionRef.current === startRev) {
        setDirty(false);
        setTabDirty(tabId, false);
      }
      setRegenOpen(false);
      setRegenInstruction('');
      void queryClient.invalidateQueries({ queryKey: ['studio-artifact', notebookId, activeArtifactId] });
      pushToast(`第 ${updatedSlide.slide_index} 页已完成 AI 重写`, 'success');
    },
    onError: (err: Error) => {
      if (!triggerApiKeyAlertIfMatched(err)) {
        pushToast('AI 重写本页失败', 'error', err.message);
      }
    },
  });

  const handleConfirmRegen = async () => {
    const ok = await ensureModelConfigured(queryClient, 'chat');
    if (!ok) {
      setRegenOpen(false);
      return;
    }
    regenMutation.mutate();
  };

  const exportMutation = useMutation({
    mutationFn: async () => {
      if (!activeArtifactId) throw new Error('演示文稿尚未完成落盘');
      if (dirty && localDeck) {
        await saveDeck(notebookId, activeArtifactId, localDeck);
        setDirty(false);
        setTabDirty(tabId, false);
      }
      return exportDeckPptx(notebookId, activeArtifactId, {
        template_id: preferredPptxTemplateId,
      });
    },
    onSuccess: async (res) => {
      setExportedInfo({
        rel: res.export_rel_path,
        abs: res.abs_path,
        templateName: res.template_name,
      });
      void queryClient.invalidateQueries({ queryKey: ['studio-artifacts', notebookId] });
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      const opened = await openWithDefaultApp(res.abs_path).catch(() => false);
      const tplLabel = res.template_name ? `（套用母版：${res.template_name}）` : '';
      pushToast(
        `原生 .pptx 已编译导出${tplLabel}`,
        'success',
        opened
          ? `已调用本机 PowerPoint / WPS 打开 ${res.export_rel_path}`
          : `已生成 ${res.export_rel_path}（在 Tauri 桌面端可直接一键打开）`
      );
    },
    onError: (err: Error) => pushToast('导出 .pptx 失败', 'error', err.message),
  });

  const promoteMutation = useMutation({
    mutationFn: () => {
      if (!activeArtifactId) throw new Error('演示文稿尚未完成落盘');
      return promoteArtifactToNote(notebookId, activeArtifactId);
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      openDocumentTab({
        documentId: res.document_id,
        title: res.rel_path.split('/').pop() || 'PPT笔记.md',
        zone: 'notes',
        fileExt: '.md',
        relPath: res.rel_path,
      });
      pushToast('已将演示文稿大纲转为 Obsidian 笔记', 'success', res.rel_path);
    },
    onError: (err: Error) => pushToast('转存笔记失败', 'error', err.message),
  });

  // Ctrl+S shortcut to save deck (guards against concurrent saves and respects focused pane)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (dirty && !isStreaming && activeArtifactId && !saveMutation.isPending) {
          e.preventDefault();
          saveMutation.mutate();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dirty, isStreaming, activeArtifactId, saveMutation]);

  const deck = localDeck;
  const activeSlide = useMemo(
    () => deck?.slides.find((s) => s.slide_index === selectedIndex) || deck?.slides[0] || null,
    [deck, selectedIndex]
  );

  if (!deck && detailQuery.isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        正在加载结构化演示文稿...
      </div>
    );
  }

  if (!deck && detailQuery.isError) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <AlertCircle className="h-6 w-6 text-warning" aria-hidden="true" />
        <div className="text-[14px] font-medium text-foreground">演示文稿加载失败</div>
        <p className="max-w-sm text-[12.5px] text-muted-foreground">
          {(detailQuery.error as Error | null)?.message || '无法读取演示文稿内容'}
        </p>
        <Button size="sm" variant="outline" onClick={() => void detailQuery.refetch()}>
          重试
        </Button>
      </div>
    );
  }

  const themeKey: DeckThemePreset =
    deck && deck.theme_preset in DECK_THEMES ? deck.theme_preset : 'clean-editorial';
  const theme = DECK_THEMES[themeKey];

  const updateActiveSlide = (patch: Partial<DeckSlide>) => {
    if (!activeSlide) return;
    markDeckChanged((prev) => ({
      ...prev,
      slides: prev.slides.map((s) =>
        s.slide_index === activeSlide.slide_index ? { ...s, ...patch } : s
      ),
    }));
  };

  return (
    <div ref={containerRef} className="flex h-full flex-col bg-canvas">
      {/* Top Toolbar */}
      <div className="flex min-h-10 flex-wrap shrink-0 items-center justify-between gap-2 border-b border-border bg-elevated px-3 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <StudioKindIcon kind="deck" size="sm" />
          <span className="truncate text-xs font-semibold text-foreground">
            {deck?.title || '演示文稿 PPT'}
          </span>
          <Badge variant="neutral" className="font-mono tabular-nums">
            {deck?.slides.length ?? 0} 页 · 16:9
          </Badge>
          {dirty && <Badge variant="warning">未保存</Badge>}
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          {/* 3 Theme Preset Switcher (always accessible) */}
          <div
            className="flex items-center gap-1 rounded-md border border-border bg-canvas px-1.5 py-0.5"
            title="切换演示文稿主题配色"
          >
            <Palette className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
            {(Object.values(DECK_THEMES) as ThemeVisualStyle[]).map((t) => (
              <button
                key={t.id}
                type="button"
                disabled={isStreaming}
                onClick={() => markDeckChanged((prev) => ({ ...prev, theme_preset: t.id }))}
                className={cn(
                  'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] whitespace-nowrap transition-colors cursor-pointer',
                  themeKey === t.id
                    ? 'bg-accent-soft font-semibold text-accent'
                    : 'text-secondary-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full border border-border-strong"
                  style={{ backgroundColor: t.swatch }}
                />
                {t.label}
              </button>
            ))}
          </div>

          {/* Custom .pptx Master Template Picker (Phase 3A) */}
          <PptxTemplateSelector
            notebookId={notebookId}
            selectedTemplateId={preferredPptxTemplateId}
            onSelectTemplateId={setPreferredPptxTemplateId}
            disabled={isStreaming}
            variant="toolbar"
          />

          {isStreaming ? (
            <Button size="xs" variant="destructive" onClick={abortActiveJob}>
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              停止生成
            </Button>
          ) : (
            <>
              <Button
                size="xs"
                variant="outline"
                disabled={!activeSlide || !activeArtifactId}
                onClick={() => setRegenOpen(true)}
              >
                <Wand2 className="h-3 w-3" aria-hidden="true" />
                AI 重写本页
              </Button>
              <Button
                size="xs"
                variant={dirty ? 'default' : 'outline'}
                disabled={!dirty || !activeArtifactId || saveMutation.isPending}
                onClick={() => saveMutation.mutate()}
              >
                {saveMutation.isPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : dirty ? (
                  <Save className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <Check className="h-3 w-3" aria-hidden="true" />
                )}
                {dirty ? '保存' : '已保存'}
              </Button>
              <Button
                size="xs"
                variant="secondary"
                disabled={!activeArtifactId || promoteMutation.isPending}
                onClick={() => promoteMutation.mutate()}
              >
                <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
                转存 Notes
              </Button>
              <Button
                size="xs"
                disabled={!activeArtifactId || exportMutation.isPending}
                onClick={() => exportMutation.mutate()}
              >
                {exportMutation.isPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3 w-3" aria-hidden="true" />
                )}
                导出原生 .pptx
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Streaming Banner */}
      {isStreaming && streamState && (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-accent-soft/75 px-4 py-1.5 text-xs text-accent">
          <div className="flex items-center gap-2 min-w-0">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
            <span className="truncate font-medium">{streamState.stageDetail}</span>
          </div>
          <span className="shrink-0 font-mono text-[12px] tabular-nums">
            {streamState.deck.slides.length} / {streamState.expectedSlides} 页
          </span>
        </div>
      )}

      {/* Error / Aborted Banner */}
      {streamState?.status === 'error' && streamState.error && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b border-destructive/30 bg-destructive-bg/70 px-4 py-1.5 text-xs text-destructive"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate font-medium">{streamState.error}</span>
        </div>
      )}

      {/* Export Success Strip */}
      {exportedInfo && (
        <div className="flex items-center justify-between gap-2 border-b border-grounding-zeroloss-border bg-grounding-zeroloss-bg px-4 py-1.5 text-[12.5px] text-grounding-zeroloss">
          <span className="truncate">
            原生 PPTX 已就绪：<code className="font-mono">{exportedInfo.rel}</code>
            {exportedInfo.templateName && (
              <span className="ml-2 font-medium">· 母版：{exportedInfo.templateName}</span>
            )}
          </span>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void openWithDefaultApp(exportedInfo.abs)}
            className="text-grounding-zeroloss hover:bg-grounding-zeroloss/10"
          >
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            使用默认软件打开
          </Button>
        </div>
      )}

      {/* Main Split: Responsive Thumbnail Rail (side on wide, top strip on compact) + 16:9 Live Slide Stage */}
      <div className={cn('flex min-h-0 flex-1 overflow-hidden', !useSideRail && 'flex-col')}>
        {/* Thumbnail Rail */}
        <aside
          aria-label="幻灯片缩略图导航"
          className={cn(
            'shrink-0 border-border bg-sidebar/70 p-2',
            useSideRail
              ? 'w-40 overflow-y-auto border-r space-y-2'
              : 'flex flex-row items-stretch gap-2 overflow-x-auto border-b'
          )}
        >
          {(deck?.slides ?? []).map((slide) => {
            const isSel = slide.slide_index === activeSlide?.slide_index;
            return (
              <button
                key={slide.slide_index}
                type="button"
                onClick={() => setSelectedIndex(slide.slide_index)}
                className={cn(
                  'group flex flex-col gap-1 rounded-md border p-1.5 text-left transition-all cursor-pointer',
                  useSideRail ? 'w-full' : 'w-28 shrink-0',
                  isSel
                    ? 'border-accent bg-accent-soft/60 ring-1 ring-accent/40'
                    : 'border-border bg-elevated hover:border-border-strong'
                )}
              >
                <div
                  className={cn(
                    'relative flex aspect-[16/9] w-full flex-col justify-between overflow-hidden rounded border p-2',
                    slide.layout === 'cover' ? theme.coverBg : theme.canvasBg,
                    theme.cardBorder
                  )}
                >
                  <div className={cn('h-0.5 w-6 rounded-full', theme.accentBar)} />
                  <div className="line-clamp-2 text-[9px] font-semibold leading-tight">
                    {slide.title || '未命名页'}
                  </div>
                  <div className="flex items-center justify-between text-[7.5px] opacity-65">
                    <span>{slide.layout}</span>
                    <span className="font-mono tabular-nums">#{slide.slide_index}</span>
                  </div>
                </div>
                <div className="flex items-center justify-between px-0.5 text-[12px]">
                  <span className="font-mono font-semibold text-muted-foreground tabular-nums">
                    P.{slide.slide_index}
                  </span>
                  <span className="truncate text-secondary-foreground">
                    {LAYOUT_LABELS[slide.layout] || slide.layout}
                  </span>
                </div>
              </button>
            );
          })}

          {isStreaming && (
            <div className="flex aspect-[16/9] w-full items-center justify-center rounded-md border border-dashed border-accent/50 bg-accent-soft/30 text-[12px] text-accent">
              <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden="true" />
              等待下一页...
            </div>
          )}
        </aside>

        {/* Center Stage: 16:9 Editable Slide + Speaker Notes */}
        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4 sm:p-5 space-y-4">
          {!activeSlide ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
              <Sparkles className="h-6 w-6 text-accent opacity-70" aria-hidden="true" />
              <span>正在生成首张幻灯片，请稍候...</span>
            </div>
          ) : (
            <div className="mx-auto w-full max-w-4xl space-y-4">
              {/* Slide Metadata Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <Badge variant="accent" className="shrink-0 font-mono tabular-nums">
                    Slide {activeSlide.slide_index} / {deck?.slides.length ?? 0}
                  </Badge>
                  <Badge variant="neutral" className="shrink-0">{LAYOUT_LABELS[activeSlide.layout]}</Badge>
                  <span className="hidden xl:inline truncate">点击画面内文字即可直接编辑微调（Ctrl+S 保存）</span>
                </div>
                <span className="shrink-0 font-mono text-[12px]">主题：{theme.label}</span>
              </div>

              {/* 16:9 Slide Card */}
              <div
                data-testid="deck-active-slide"
                data-layout={activeSlide.layout}
                className={cn(
                  'relative flex aspect-[16/9] min-h-[296px] w-full flex-col justify-between overflow-hidden rounded-xl border shadow-popover transition-colors',
                  activeSlide.layout === 'cover' ? theme.coverBg : theme.canvasBg,
                  theme.cardBorder
                )}
              >
                {/* Top Swiss Accent Hairline */}
                <div className={cn('h-1.5 w-full shrink-0', theme.accentBar)} />

                {/* Layout Body */}
                <div className="flex min-h-0 flex-1 flex-col px-5 py-4 sm:px-8 sm:py-6 overflow-y-auto">
                  {activeSlide.layout === 'cover' ? (
                    <div className="my-auto flex flex-col items-start justify-center space-y-3">
                      <div className={cn('h-1 w-14 rounded-full', theme.accentBar)} />
                      <input
                        type="text"
                        readOnly={isStreaming}
                        value={activeSlide.title}
                        onChange={(e) => updateActiveSlide({ title: e.target.value })}
                        aria-label="幻灯片标题"
                        className={cn(
                          'w-full bg-transparent font-bold tracking-tight outline-none focus:ring-1 focus:ring-accent/50 rounded px-1 -mx-1',
                          containerWidth >= 560 ? 'text-3xl' : 'text-[1.4rem]',
                          theme.titleColor
                        )}
                      />
                      <textarea
                        rows={2}
                        readOnly={isStreaming}
                        value={activeSlide.subtitle || ''}
                        onChange={(e) => updateActiveSlide({ subtitle: e.target.value })}
                        aria-label="幻灯片副标题"
                        placeholder="输入副标题或受众说明..."
                        className={cn(
                          'w-full resize-none bg-transparent text-base leading-relaxed outline-none focus:ring-1 focus:ring-accent/50 rounded px-1 -mx-1',
                          theme.subtitleColor
                        )}
                      />
                    </div>
                  ) : (
                    <>
                      {/* Standard Slide Header */}
                      <div className="mb-4 space-y-1">
                        <input
                          type="text"
                          readOnly={isStreaming}
                          value={activeSlide.title}
                          onChange={(e) => updateActiveSlide({ title: e.target.value })}
                          aria-label="幻灯片标题"
                          className={cn(
                            'w-full bg-transparent text-xl font-bold tracking-tight outline-none focus:ring-1 focus:ring-accent/50 rounded px-1 -mx-1',
                            theme.titleColor
                          )}
                        />
                        {(activeSlide.subtitle || !isStreaming) && (
                          <input
                            type="text"
                            readOnly={isStreaming}
                            value={activeSlide.subtitle || ''}
                            onChange={(e) => updateActiveSlide({ subtitle: e.target.value })}
                            aria-label="幻灯片副标题"
                            placeholder="点击添加副标题说明..."
                            className={cn(
                              'w-full bg-transparent text-xs outline-none focus:ring-1 focus:ring-accent/50 rounded px-1 -mx-1',
                              theme.subtitleColor
                            )}
                          />
                        )}
                      </div>

                      {/* Layout: agenda */}
                      {activeSlide.layout === 'agenda' && (
                        <div className="grid flex-1 grid-cols-1 gap-2.5 sm:grid-cols-2 content-center">
                          {activeSlide.bullets.map((item, idx) => (
                            <div
                              key={idx}
                              className={cn(
                                'flex items-start gap-3 rounded-lg border p-3',
                                theme.cardBg,
                                theme.cardBorder
                              )}
                            >
                              <span
                                className={cn(
                                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-xs font-bold text-white tabular-nums',
                                  theme.accentBar
                                )}
                              >
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                              <textarea
                                rows={2}
                                readOnly={isStreaming}
                                value={item}
                                onChange={(e) => {
                                  const next = [...activeSlide.bullets];
                                  next[idx] = e.target.value;
                                  updateActiveSlide({ bullets: next });
                                }}
                                aria-label={`目录项 ${idx + 1}`}
                                className={cn(
                                  'w-full resize-none bg-transparent text-xs font-medium leading-relaxed outline-none',
                                  theme.bodyColor
                                )}
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Layout: bullets | summary */}
                      {(activeSlide.layout === 'bullets' || activeSlide.layout === 'summary') && (
                        <div
                          className={cn(
                            'flex-1 space-y-2.5',
                            activeSlide.layout === 'summary' &&
                              `rounded-xl border p-4 ${theme.cardBg} ${theme.cardBorder}`
                          )}
                        >
                          {activeSlide.bullets.map((bullet, idx) => (
                            <div key={idx} className="flex items-start gap-2.5">
                              <span
                                className={cn(
                                  'mt-1.5 h-2 w-2 shrink-0 rounded-full',
                                  theme.accentBar
                                )}
                              />
                              <textarea
                                rows={2}
                                readOnly={isStreaming}
                                value={bullet}
                                onChange={(e) => {
                                  const next = [...activeSlide.bullets];
                                  next[idx] = e.target.value;
                                  updateActiveSlide({ bullets: next });
                                }}
                                aria-label={`要点 ${idx + 1}`}
                                className={cn(
                                  'w-full resize-none bg-transparent text-[13px] leading-relaxed outline-none focus:ring-1 focus:ring-accent/40 rounded px-1 -mx-1',
                                  theme.bodyColor
                                )}
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Layout: two_column */}
                      {activeSlide.layout === 'two_column' && (
                        <div className="grid flex-1 grid-cols-1 gap-4 sm:grid-cols-2">
                          {(activeSlide.columns ?? []).map((col, colIdx) => (
                            <div
                              key={colIdx}
                              className={cn(
                                'flex flex-col rounded-lg border p-3.5 space-y-2',
                                theme.cardBg,
                                theme.cardBorder
                              )}
                            >
                              <input
                                type="text"
                                readOnly={isStreaming}
                                value={col.heading}
                                onChange={(e) => {
                                  const cols = (activeSlide.columns ?? []).map((c, i) =>
                                    i === colIdx ? { ...c, heading: e.target.value } : c
                                  );
                                  updateActiveSlide({ columns: cols });
                                }}
                                aria-label={`第 ${colIdx + 1} 栏标题`}
                                className={cn(
                                  'bg-transparent text-xs font-bold outline-none border-b pb-1.5',
                                  theme.accentText,
                                  theme.cardBorder
                                )}
                              />
                              <div className="space-y-1.5">
                                {col.points.map((pt, pIdx) => (
                                  <div key={pIdx} className="flex items-start gap-1.5">
                                    <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', theme.accentBar)} />
                                    <textarea
                                      rows={2}
                                      readOnly={isStreaming}
                                      value={pt}
                                      onChange={(e) => {
                                        const cols = (activeSlide.columns ?? []).map((c, i) =>
                                          i === colIdx
                                            ? {
                                                ...c,
                                                points: c.points.map((p, j) =>
                                                  j === pIdx ? e.target.value : p
                                                ),
                                              }
                                            : c
                                        );
                                        updateActiveSlide({ columns: cols });
                                      }}
                                      aria-label={`第 ${colIdx + 1} 栏要点 ${pIdx + 1}`}
                                      className={cn(
                                        'w-full resize-none bg-transparent text-[12.5px] leading-snug outline-none',
                                        theme.bodyColor
                                      )}
                                    />
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Layout: table */}
                      {activeSlide.layout === 'table' && activeSlide.table && (
                        <div className="flex-1 overflow-auto">
                          <table className={cn('w-full border-collapse text-xs', theme.cardBorder)}>
                            <thead>
                              <tr>
                                {activeSlide.table.headers.map((h, hIdx) => (
                                  <th
                                    key={hIdx}
                                    className={cn(
                                      'border px-2.5 py-2 text-left font-semibold',
                                      theme.cardBorder,
                                      theme.tableHeaderBg
                                    )}
                                  >
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {activeSlide.table.rows.map((row, rIdx) => (
                                <tr key={rIdx}>
                                  {row.map((cell, cIdx) => (
                                    <td
                                      key={cIdx}
                                      className={cn('border px-2.5 py-1.5', theme.cardBorder)}
                                    >
                                      <input
                                        type="text"
                                        readOnly={isStreaming}
                                        value={cell}
                                        onChange={(e) => {
                                          if (!activeSlide.table) return;
                                          const rows = activeSlide.table.rows.map((r, ri) =>
                                            ri === rIdx
                                              ? r.map((v, ci) => (ci === cIdx ? e.target.value : v))
                                              : r
                                          );
                                          updateActiveSlide({
                                            table: { ...activeSlide.table, rows },
                                          });
                                        }}
                                        aria-label={`表格第 ${rIdx + 1} 行第 ${cIdx + 1} 列`}
                                        className={cn(
                                          'w-full bg-transparent text-xs outline-none tabular-nums',
                                          cIdx === 0 ? 'font-semibold' : '',
                                          theme.bodyColor
                                        )}
                                      />
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* Layout: kpi_cards */}
                      {activeSlide.layout === 'kpi_cards' && (
                        <div className="grid flex-1 grid-cols-2 gap-3.5 content-center">
                          {deriveKpis(activeSlide).map((kpi, kIdx) => (
                            <div
                              key={kIdx}
                              className={cn(
                                'flex flex-col justify-between rounded-xl border p-4 space-y-1.5',
                                theme.cardBg,
                                theme.cardBorder
                              )}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className={cn('text-[12px] font-medium', theme.subtitleColor)}>
                                  {kpi.label}
                                </span>
                                {kpi.trend && (
                                  <span
                                    className={cn(
                                      'rounded px-1.5 py-0.5 font-mono text-[12px] font-semibold',
                                      theme.tableHeaderBg
                                    )}
                                  >
                                    {kpi.trend}
                                  </span>
                                )}
                              </div>
                              <div
                                className={cn(
                                  'font-mono text-2xl font-bold tracking-tight tabular-nums',
                                  theme.accentText
                                )}
                              >
                                {kpi.value}
                              </div>
                              {(kpi.detail || kpi.note) && (
                                <div className={cn('text-[12px]', theme.bodyColor)}>
                                  {kpi.detail || kpi.note}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Slide Footer: Citations + Page Number */}
                <div
                  className={cn(
                    'flex shrink-0 items-center justify-between gap-2 border-t px-5 py-2 sm:px-8 text-[12px]',
                    theme.cardBorder,
                    theme.isDarkSlide ? 'bg-black/20' : 'bg-black/[0.02]'
                  )}
                >
                  <div className="flex flex-wrap items-center gap-1 min-w-0">
                    {activeSlide.citations.length > 0 ? (
                      activeSlide.citations.map((c, idx) => (
                        <StudioCitationChip
                          key={`${c.index}-${idx}`}
                          citation={c}
                          compact
                          className={
                            theme.isDarkSlide
                              ? 'border-[#334155] bg-[#1E293B] text-[#CBD5E1] hover:border-[#38BDF8]'
                              : undefined
                          }
                        />
                      ))
                    ) : (
                      <span className="opacity-55">NotebookAssistant · Studio PPT</span>
                    )}
                  </div>
                  <span className="shrink-0 font-mono opacity-65 tabular-nums">
                    {activeSlide.slide_index} / {deck?.slides.length ?? 0}
                  </span>
                </div>
              </div>

              {/* Speaker Notes Editor */}
              <div className="rounded-lg border border-border bg-elevated p-3.5 space-y-1.5 shadow-subtle">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[12px] font-semibold text-secondary-foreground">
                    <StickyNote className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                    第 {activeSlide.slide_index} 页演讲者备注（导出 .pptx 时自动写入备注栏）
                  </span>
                  <span className="text-[12px] text-muted-foreground tabular-nums">
                    {activeSlide.speaker_notes.length} 字
                  </span>
                </div>
                <textarea
                  rows={3}
                  readOnly={isStreaming}
                  value={activeSlide.speaker_notes}
                  onChange={(e) => updateActiveSlide({ speaker_notes: e.target.value })}
                  aria-label="演讲者备注"
                  placeholder="输入本页口播要点与数据出处说明..."
                  className="w-full resize-none rounded-md border border-border bg-canvas px-2.5 py-2 text-xs leading-relaxed text-foreground outline-none focus:border-accent focus:ring-1 focus:ring-accent"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* AI Regenerate Single Slide Dialog */}
      <Dialog open={regenOpen} onOpenChange={setRegenOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wand2 className="h-4 w-4 text-accent" aria-hidden="true" />
              AI 重写第 {selectedIndex} 页
            </DialogTitle>
            <DialogDescription>
              仅局部重构当前幻灯片文案与要点结构，严格保留勾选来源的原文锚点约束。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label className="block text-xs font-medium text-secondary-foreground">
              改写指令
            </label>
            <Input
              autoFocus
              value={regenInstruction}
              onChange={(e) => setRegenInstruction(e.target.value)}
              placeholder="例如：精简为三条核心结论并突出 54.4% 成本优势"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRegenOpen(false)}>
              取消
            </Button>
            <Button disabled={regenMutation.isPending} onClick={() => void handleConfirmRegen()}>
              {regenMutation.isPending && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              )}
              立即重写本页
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
