import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FlipHorizontal2,
  LayoutGrid,
  Layers,
  Loader2,
  RotateCcw,
  Search,
  Square,
  Table2,
} from 'lucide-react';
import {
  getStudioArtifact,
  listStudioArtifacts,
  promoteArtifactToNote,
} from '@/api/endpoints/studio';
import type { CardItem, CardsSchema } from '@/api/types';
import { useStudioStore } from '@/stores/useStudioStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import {
  canFetchArtifactDetail,
  resolveArtifactId,
  StudioCitationChip,
} from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { useContainerWidth } from '@/hooks/useContainerWidth';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

interface CardsWallProps {
  notebookId: string;
  tabId: string;
  artifactId?: string;
  relPath: string;
}

type CardViewMode = 'concept' | 'flashcard' | 'compare';

export function CardsWall({ notebookId, tabId, artifactId, relPath }: CardsWallProps) {
  const queryClient = useQueryClient();
  const openDocumentTab = useWorkbenchStore.getState().openDocumentTab;
  const streamState = useStudioStore(
    (s) => s.cardsStreams[tabId] || (artifactId ? s.cardsStreams[artifactId] : undefined)
  );
  const abortActiveJob = useStudioStore.getState().abortActiveJob;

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

  const cardsData: CardsSchema | null = useMemo(() => {
    if (isStreaming && streamState?.cards) return streamState.cards;
    if (detailQuery.data?.content && typeof detailQuery.data.content === 'object') {
      return detailQuery.data.content as CardsSchema;
    }
    return streamState?.cards ?? null;
  }, [isStreaming, streamState?.cards, detailQuery.data?.content]);

  const { ref: containerRef, width: containerWidth } = useContainerWidth(720);
  const useTwoColCards = containerWidth >= 660;
  const [viewMode, setViewMode] = useState<CardViewMode>('flashcard');
  const [viewModeInitialized, setViewModeInitialized] = useState(false);
  const [search, setSearch] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [flippedIds, setFlippedIds] = useState<Record<string, boolean>>({});
  const [masteredIds, setMasteredIds] = useState<Record<string, boolean>>({});
  const [focusDeckMode, setFocusDeckMode] = useState(false);
  const [focusIdx, setFocusIdx] = useState(0);

  useEffect(() => {
    if (cardsData && !viewModeInitialized) {
      setViewMode(cardsData.mode || 'concept');
      setViewModeInitialized(true);
    }
  }, [cardsData, viewModeInitialized]);

  const activeArtifactId =
    streamState?.artifactId ||
    detailQuery.data?.id ||
    (resolvedId.startsWith('draft_') ? undefined : resolvedId);

  const promoteMutation = useMutation({
    mutationFn: () => {
      if (!activeArtifactId) throw new Error('卡片尚未完成落盘');
      return promoteArtifactToNote(notebookId, activeArtifactId);
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      openDocumentTab({
        documentId: res.document_id,
        title: res.rel_path.split('/').pop() || '知识卡片笔记.md',
        zone: 'notes',
        fileExt: '.md',
        relPath: res.rel_path,
      });
      pushToast('已将知识卡片沉淀为 Obsidian 笔记', 'success', res.rel_path);
    },
    onError: (err: Error) => pushToast('转存笔记失败', 'error', err.message),
  });

  const allItems = cardsData?.items ?? [];

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const item of allItems) {
      for (const t of item.tags) set.add(t);
    }
    return Array.from(set);
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter((item) => {
      if (activeTag && !item.tags.includes(activeTag)) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.front.toLowerCase().includes(q) ||
        item.back.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [allItems, activeTag, search]);

  const masteredCount = useMemo(
    () => allItems.filter((i) => masteredIds[i.id]).length,
    [allItems, masteredIds]
  );

  // Keyboard shortcuts in focus flashcard mode
  useEffect(() => {
    if (viewMode !== 'flashcard' || !focusDeckMode || filteredItems.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
      const current = filteredItems[Math.min(focusIdx, filteredItems.length - 1)];
      if (!current) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlippedIds((prev) => ({ ...prev, [current.id]: !prev[current.id] }));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setFocusIdx((i) => Math.min(filteredItems.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setFocusIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, focusDeckMode, filteredItems, focusIdx]);

  // Derive comparison matrix columns cleanly
  const compareColumns = useMemo(() => {
    if (cardsData?.columns && cardsData.columns.length > 0) return cardsData.columns;
    const keys = new Set<string>();
    for (const item of allItems) {
      if (item.values) {
        Object.keys(item.values).forEach((k) => keys.add(k));
      }
    }
    if (keys.size > 0) return Array.from(keys);
    return ['核心问题 / 维度说明', '关键结论与数据'];
  }, [cardsData?.columns, allItems]);

  const toggleFlip = (id: string) => {
    setFlippedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleMastered = (id: string) => {
    setMasteredIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  if (!cardsData && detailQuery.isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        正在加载知识卡片...
      </div>
    );
  }

  const safeFocusIdx = Math.min(focusIdx, Math.max(0, filteredItems.length - 1));
  const focusCard: CardItem | undefined = filteredItems[safeFocusIdx];

  return (
    <div ref={containerRef} className="flex h-full flex-col bg-canvas">
      {/* Top Toolbar */}
      <div className="flex min-h-10 flex-wrap shrink-0 items-center justify-between gap-2 border-b border-border bg-elevated px-3 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="h-4 w-4 shrink-0 text-emerald-500" strokeWidth={1.6} aria-hidden="true" />
          <span className="truncate text-xs font-semibold text-foreground">
            {cardsData?.title || '知识卡片'}
          </span>
          <Badge variant="neutral" className="font-mono tabular-nums">
            {allItems.length} 项
          </Badge>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          {/* 3-View Switcher */}
          <div
            role="tablist"
            aria-label="卡片视图切换"
            className="flex items-center rounded-md border border-border bg-canvas p-0.5 text-[12px]"
          >
            {(
              [
                { id: 'concept', label: '概念卡', icon: LayoutGrid },
                { id: 'flashcard', label: '闪卡自测', icon: FlipHorizontal2 },
                { id: 'compare', label: '对比矩阵', icon: Table2 },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = viewMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setViewMode(opt.id)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors cursor-pointer',
                    active
                      ? 'bg-elevated text-accent shadow-subtle'
                      : 'text-secondary-foreground hover:text-foreground'
                  )}
                >
                  <Icon className="h-3 w-3" aria-hidden="true" />
                  {opt.label}
                </button>
              );
            })}
          </div>

          {isStreaming ? (
            <Button size="xs" variant="destructive" onClick={abortActiveJob}>
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              停止生成
            </Button>
          ) : (
            <Button
              size="xs"
              variant="secondary"
              disabled={!activeArtifactId || promoteMutation.isPending}
              onClick={() => promoteMutation.mutate()}
            >
              {promoteMutation.isPending ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
              )}
              转存 Notes
            </Button>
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
            {streamState.cards.items.length} / {streamState.expectedCount} 张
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

      {/* Filter & Study Progress Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-sidebar/50 px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative w-44">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="筛选卡片或标签..."
              className="h-7 pl-7 text-[12.5px]"
              aria-label="筛选知识卡片"
            />
          </div>
          {allTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveTag(null)}
                className={cn(
                  'rounded-full border px-2 py-0.5 text-[12px] transition-colors cursor-pointer',
                  activeTag === null
                    ? 'border-accent bg-accent-soft text-accent font-medium'
                    : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                )}
              >
                全部
              </button>
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setActiveTag((prev) => (prev === tag ? null : tag))}
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-[12px] transition-colors cursor-pointer',
                    activeTag === tag
                      ? 'border-accent bg-accent-soft text-accent font-medium'
                      : 'border-border bg-elevated text-secondary-foreground hover:bg-muted'
                  )}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}
        </div>

        {viewMode === 'flashcard' && allItems.length > 0 && (
          <div className="flex items-center gap-2.5 text-[12px]">
            <span className="text-secondary-foreground tabular-nums">
              已掌握 <strong className="text-grounding-zeroloss">{masteredCount}</strong> / {allItems.length}
            </span>
            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-border">
              <div
                className="h-full rounded-full bg-grounding-zeroloss transition-all"
                style={{ width: `${Math.round((masteredCount / Math.max(1, allItems.length)) * 100)}%` }}
              />
            </div>
            <Button
              size="xs"
              variant={focusDeckMode ? 'default' : 'outline'}
              onClick={() => {
                setFocusDeckMode((v) => !v);
                setFocusIdx(0);
              }}
            >
              {focusDeckMode ? '返回卡片墙' : '单卡自测模式'}
            </Button>
          </div>
        )}
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-5">
        {filteredItems.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center text-xs text-muted-foreground">
            {isStreaming ? '正在等待卡片流式生成...' : '没有匹配当前筛选条件的知识卡片'}
          </div>
        ) : viewMode === 'concept' ? (
          /* View 1: Concept Cards Grid */
          <div
            className={cn(
              'mx-auto grid max-w-5xl gap-4',
              useTwoColCards ? 'grid-cols-2' : 'grid-cols-1'
            )}
          >
            {filteredItems.map((card, idx) => (
              <article
                key={card.id}
                className="flex flex-col justify-between rounded-xl border border-border bg-elevated p-4 shadow-subtle transition-colors hover:border-accent/40 space-y-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-accent-soft font-mono text-[12px] font-bold text-accent tabular-nums">
                        {idx + 1}
                      </span>
                      <h3 className="text-[13px] font-semibold leading-snug text-foreground">
                        {card.title}
                      </h3>
                    </div>
                  </div>
                  {card.front && card.front !== card.title && (
                    <p className="rounded-md bg-canvas px-2.5 py-1.5 text-[12.5px] font-medium text-secondary-foreground">
                      {card.front}
                    </p>
                  )}
                  <p className="text-xs leading-relaxed text-foreground/90">{card.back}</p>
                </div>

                <div className="space-y-2 border-t border-border/70 pt-2.5">
                  {card.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {card.tags.map((t) => (
                        <Badge key={t} variant="neutral" className="text-[12px]">
                          #{t}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {card.citations.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {card.citations.map((c, ci) => (
                        <StudioCitationChip key={`${card.id}-c-${ci}`} citation={c} compact />
                      ))}
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : viewMode === 'flashcard' && focusDeckMode && focusCard ? (
          /* View 2a: Single Focus Flashcard Self-Test Mode */
          <div className="mx-auto flex max-w-2xl flex-col items-center space-y-4 py-4">
            <div className="flex w-full items-center justify-between text-xs text-muted-foreground">
              <span className="font-mono tabular-nums">
                卡片 {safeFocusIdx + 1} / {filteredItems.length}
              </span>
              <span>提示：点击卡片或按 Space 翻转，← / → 切换上一张/下一张</span>
            </div>

            <div className="flashcard-scene w-full min-h-[300px]">
              <div
                role="button"
                tabIndex={0}
                aria-pressed={Boolean(flippedIds[focusCard.id])}
                onClick={() => toggleFlip(focusCard.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') toggleFlip(focusCard.id);
                }}
                data-testid="flashcard-focus-card"
                className={cn(
                  'flashcard-inner relative w-full min-h-[300px] cursor-pointer',
                  flippedIds[focusCard.id] && 'is-flipped'
                )}
              >
                {/* Front */}
                <div className="flashcard-face flex flex-col justify-between rounded-xl border border-border bg-elevated p-6 shadow-popover">
                  <div className="flex items-center justify-between">
                    <Badge variant="accent">正面 · 自测提问</Badge>
                    {masteredIds[focusCard.id] && (
                      <Badge variant="zeroloss">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        已掌握
                      </Badge>
                    )}
                  </div>
                  <div className="my-auto py-4 text-center space-y-2.5">
                    <div className="text-xs font-medium text-muted-foreground">
                      {focusCard.title}
                    </div>
                    <div className="text-lg font-semibold leading-snug text-foreground">
                      {focusCard.front}
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[12px] text-muted-foreground">
                    <div className="flex gap-1">
                      {focusCard.tags.map((t) => (
                        <Badge key={t} variant="neutral" className="text-[12px]">
                          #{t}
                        </Badge>
                      ))}
                    </div>
                    <span className="inline-flex items-center gap-1 text-accent">
                      <FlipHorizontal2 className="h-3 w-3" aria-hidden="true" />
                      点击翻看解析
                    </span>
                  </div>
                </div>

                {/* Back */}
                <div className="flashcard-face flashcard-back flex flex-col justify-between rounded-xl border border-accent/40 bg-elevated p-6 shadow-popover">
                  <div className="flex items-center justify-between">
                    <Badge variant="zeroloss">背面 · 溯源解析</Badge>
                    <span className="text-[12px] text-muted-foreground">{focusCard.title}</span>
                  </div>
                  <div className="my-auto py-4 text-sm leading-relaxed text-foreground">
                    {focusCard.back}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                    <div className="flex flex-wrap gap-1">
                      {focusCard.citations.map((c, ci) => (
                        <StudioCitationChip key={`f-c-${ci}`} citation={c} />
                      ))}
                    </div>
                    <span className="text-[12px] text-muted-foreground">点击翻回正面</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between w-full pt-2">
              <Button
                variant="outline"
                size="sm"
                disabled={safeFocusIdx <= 0}
                onClick={() => setFocusIdx((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                上一张
              </Button>

              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => toggleFlip(focusCard.id)}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  翻转卡片
                </Button>
                <Button
                  size="sm"
                  variant={masteredIds[focusCard.id] ? 'secondary' : 'default'}
                  onClick={() => toggleMastered(focusCard.id)}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {masteredIds[focusCard.id] ? '已标记掌握' : '标记为已掌握'}
                </Button>
              </div>

              <Button
                variant="outline"
                size="sm"
                disabled={safeFocusIdx >= filteredItems.length - 1}
                onClick={() => setFocusIdx((i) => Math.min(filteredItems.length - 1, i + 1))}
              >
                下一张
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : viewMode === 'flashcard' ? (
          /* View 2b: Interactive Flip Flashcards Grid */
          <div
            className={cn(
              'mx-auto grid max-w-5xl gap-4',
              useTwoColCards ? 'grid-cols-2' : 'grid-cols-1'
            )}
          >
            {filteredItems.map((card) => {
              const flipped = Boolean(flippedIds[card.id]);
              const mastered = Boolean(masteredIds[card.id]);
              return (
                <div key={card.id} className="flashcard-scene min-h-[268px]">
                  <div
                    role="button"
                    tabIndex={0}
                    aria-pressed={flipped}
                    aria-label={`闪卡 ${card.title}，点击翻转查看答案`}
                    onClick={() => toggleFlip(card.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleFlip(card.id);
                      }
                    }}
                    data-testid={`flashcard-${card.id}`}
                    className={cn(
                      'flashcard-inner relative h-full min-h-[268px] w-full cursor-pointer',
                      flipped && 'is-flipped'
                    )}
                  >
                    {/* Front Face */}
                    <div className="flashcard-face flex flex-col justify-between overflow-hidden rounded-xl border border-border bg-elevated p-4 shadow-subtle hover:border-accent/45 transition-colors">
                      <div className="flex shrink-0 items-center justify-between gap-2">
                        <Badge variant="accent" className="shrink-0 whitespace-nowrap text-[12px]">
                          问 · 点击翻转
                        </Badge>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleMastered(card.id);
                          }}
                          className={cn(
                            'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[12px] transition-colors cursor-pointer',
                            mastered
                              ? 'bg-grounding-zeroloss-bg text-grounding-zeroloss font-medium'
                              : 'text-muted-foreground hover:bg-muted'
                          )}
                        >
                          <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                          {mastered ? '已掌握' : '标记掌握'}
                        </button>
                      </div>

                      <div className="my-2 min-h-0 flex-1 overflow-y-auto space-y-1.5">
                        <div className="text-[12px] font-medium text-muted-foreground">
                          {card.title}
                        </div>
                        <p className="text-[13px] font-semibold leading-snug text-foreground">
                          {card.front}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/70 pt-2">
                        <div className="flex flex-wrap gap-1">
                          {card.tags.map((t) => (
                            <Badge key={t} variant="neutral" className="text-[12px]">
                              #{t}
                            </Badge>
                          ))}
                        </div>
                        <FlipHorizontal2 className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                      </div>
                    </div>

                    {/* Back Face */}
                    <div className="flashcard-face flashcard-back flex flex-col justify-between overflow-hidden rounded-xl border border-accent/45 bg-elevated p-4 shadow-subtle">
                      <div className="flex shrink-0 items-center justify-between gap-2">
                        <Badge variant="zeroloss" className="shrink-0 whitespace-nowrap text-[12px]">
                          答 · 溯源解析
                        </Badge>
                        <span className="truncate text-[12px] text-muted-foreground">
                          {card.title}
                        </span>
                      </div>

                      <p className="my-2 min-h-0 flex-1 overflow-y-auto text-xs leading-relaxed text-foreground/95">
                        {card.back}
                      </p>

                      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-t border-border/70 pt-2">
                        <div className="flex flex-wrap gap-1">
                          {card.citations.map((c, ci) => (
                            <StudioCitationChip key={`${card.id}-bc-${ci}`} citation={c} compact />
                          ))}
                        </div>
                        <span className="whitespace-nowrap text-[12px] text-muted-foreground">点击翻回</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* View 3: Cross-Document Comparison Matrix */
          <div className="mx-auto max-w-5xl overflow-hidden rounded-xl border border-border bg-elevated shadow-subtle">
            <div className="overflow-x-auto">
              <table
                data-testid="cards-compare-matrix"
                className="w-full border-collapse text-xs"
              >
                <thead>
                  <tr className="border-b border-border bg-sidebar">
                    <th className="w-44 px-3.5 py-2.5 text-left font-semibold text-foreground">
                      对比维度
                    </th>
                    {compareColumns.map((col) => (
                      <th
                        key={col}
                        className="px-3.5 py-2.5 text-left font-semibold text-foreground border-l border-border"
                      >
                        {col}
                      </th>
                    ))}
                    <th className="w-48 px-3.5 py-2.5 text-left font-semibold text-foreground border-l border-border">
                      原文出处
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredItems.map((item, idx) => (
                    <tr
                      key={item.id}
                      className={cn(
                        'border-b border-border/70 last:border-b-0 align-top',
                        idx % 2 === 1 && 'bg-canvas/45'
                      )}
                    >
                      <td className="px-3.5 py-3 font-semibold text-foreground">
                        <div>{item.dimension || item.title}</div>
                        {item.tags.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {item.tags.map((t) => (
                              <span
                                key={t}
                                className="rounded bg-muted px-1.5 py-0.5 text-[12px] font-normal text-muted-foreground"
                              >
                                #{t}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      {item.values ? (
                        compareColumns.map((col) => (
                          <td
                            key={col}
                            className="border-l border-border/70 px-3.5 py-3 leading-relaxed text-secondary-foreground"
                          >
                            {item.values?.[col] || '—'}
                          </td>
                        ))
                      ) : (
                        <>
                          <td className="border-l border-border/70 px-3.5 py-3 leading-relaxed text-secondary-foreground">
                            {item.front}
                          </td>
                          <td className="border-l border-border/70 px-3.5 py-3 leading-relaxed text-foreground">
                            {item.back}
                          </td>
                        </>
                      )}

                      <td className="border-l border-border/70 px-3 py-3">
                        <div className="flex flex-wrap gap-1">
                          {item.citations.length > 0 ? (
                            item.citations.map((c, ci) => (
                              <StudioCitationChip
                                key={`${item.id}-mc-${ci}`}
                                citation={c}
                                compact
                              />
                            ))
                          ) : (
                            <span className="text-[12px] text-muted-foreground">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
