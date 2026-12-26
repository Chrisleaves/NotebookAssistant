import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BookOpen,
  Loader2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { fetchUsageSummary } from '@/api/endpoints/settings';
import type {
  DailyUsagePoint,
  NotebookSummary,
  ProviderConfig,
  UsageByNotebook,
} from '@/api/types';
import { Button } from '@/components/ui/button';
import { cn, formatTokenCount } from '@/lib/utils';
import { useI18n } from '@/i18n';

export type UsageViewTab = 'overview' | 'notebooks';
type DetailChartMode = 'type' | 'notebook';

interface UsageSummaryTabProps {
  enabled: boolean;
  activeNotebookId: string | null;
  viewTab?: UsageViewTab;
  providers: ProviderConfig[];
  notebooks?: NotebookSummary[];
}

interface TooltipRow {
  key: string;
  label: string;
  color: string;
  tokens: number;
}

interface HoveredTooltipState {
  date: string;
  activeKey?: string;
  dayTotal: number;
  rows: TooltipRow[];
  x: number;
  y: number;
}

const NOTEBOOK_PALETTE = [
  '#3b7699',
  '#10b981',
  '#6366f1',
  '#f59e0b',
  '#ec4899',
  '#14b8a6',
  '#8b5cf6',
  '#f97316',
];

function formatShortDate(isoDate: string): string {
  if (!isoDate || isoDate.length < 10) return isoDate;
  return isoDate.slice(5, 10);
}

export function UsageSummaryTab({
  enabled,
  activeNotebookId,
  viewTab = 'overview',
  providers,
  notebooks = [],
}: UsageSummaryTabProps) {
  const { t } = useI18n();
  const isNotebookDetailsTab = !activeNotebookId && viewTab === 'notebooks';

  const [usageDays, setUsageDays] = useState<7 | 30 | 90>(7);
  const [selectedNotebookId, setSelectedNotebookId] = useState<string>('');
  const [detailChartMode, setDetailChartMode] = useState<DetailChartMode>('notebook');
  const [refreshAnimating, setRefreshAnimating] = useState(false);
  const [chartAnimSeed, setChartAnimSeed] = useState(0);
  const [tooltip, setTooltip] = useState<HoveredTooltipState | null>(null);

  const refreshTimerRef = useRef<number | null>(null);
  const chartScrollRef = useRef<HTMLDivElement | null>(null);

  // Workbench: strictly locked to current notebook; HomeHub Overview: global; HomeHub Details: optional notebook filter
  const queryNotebookId = activeNotebookId
    ? activeNotebookId
    : isNotebookDetailsTab && selectedNotebookId
      ? selectedNotebookId
      : undefined;

  const usageQuery = useQuery({
    queryKey: ['usage', queryNotebookId ?? 'all', usageDays],
    queryFn: () => fetchUsageSummary({ notebookId: queryNotebookId, days: usageDays }),
    enabled,
  });

  // Keep a global reference list of notebooks so dropdown stays populated when filtered
  const allUsageNotebooksQuery = useQuery({
    queryKey: ['usage', 'all', usageDays],
    queryFn: () => fetchUsageSummary({ days: usageDays }),
    enabled: enabled && isNotebookDetailsTab && Boolean(selectedNotebookId),
  });

  // Replay growth animation cleanly when opening modal, changing range/tab/filter, or refreshing
  useEffect(() => {
    if (!enabled) return;
    setChartAnimSeed((prev) => prev + 1);
    setTooltip(null);
  }, [enabled, usageDays, viewTab, selectedNotebookId, detailChartMode, activeNotebookId]);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
    };
  }, []);

  const handleManualRefresh = async () => {
    if (refreshAnimating) return;
    setRefreshAnimating(true);
    const minSpin = new Promise<void>((resolve) => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
      refreshTimerRef.current = window.setTimeout(() => {
        refreshTimerRef.current = null;
        resolve();
      }, 520);
    });
    try {
      await Promise.all([
        usageQuery.refetch(),
        isNotebookDetailsTab && selectedNotebookId
          ? allUsageNotebooksQuery.refetch()
          : Promise.resolve(),
        minSpin,
      ]);
      setChartAnimSeed((prev) => prev + 1);
    } finally {
      setRefreshAnimating(false);
    }
  };

  const isRefreshing = usageQuery.isFetching || refreshAnimating;
  const summary = usageQuery.data;
  const grandTotal = summary
    ? summary.total_prompt_tokens + summary.total_completion_tokens
    : 0;
  const chatTokens = summary?.chat_tokens ?? grandTotal;
  const studioTokens = summary?.studio_tokens ?? 0;
  const requestCount = summary?.request_count ?? 0;

  const dailySeries = useMemo(() => {
    if (!summary?.daily || summary.daily.length === 0) return [];
    return summary.daily;
  }, [summary?.daily]);

  const isScrollableRange = dailySeries.length > 10;
  const dayColWidthPx = 46;

  // Notebook list & color mapping for HomeHub "笔记本用量明细"
  const notebookOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const nb of notebooks) {
      map.set(nb.id, nb.title);
    }
    const sourceByNb =
      (selectedNotebookId ? allUsageNotebooksQuery.data?.by_notebook : summary?.by_notebook) ?? [];
    for (const row of sourceByNb) {
      if (!map.has(row.notebook_id)) {
        map.set(row.notebook_id, row.notebook_title);
      }
    }
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [notebooks, selectedNotebookId, allUsageNotebooksQuery.data?.by_notebook, summary?.by_notebook]);

  const byNotebookRows: UsageByNotebook[] = useMemo(() => {
    const rows = summary?.by_notebook ?? [];
    return [...rows].sort((a, b) => b.total_tokens - a.total_tokens);
  }, [summary?.by_notebook]);

  const notebookMetaById = useMemo(() => {
    const map = new Map<string, { title: string; color: string }>();
    const orderedIds: string[] = [];
    for (const row of byNotebookRows) {
      orderedIds.push(row.notebook_id);
    }
    for (const opt of notebookOptions) {
      if (!orderedIds.includes(opt.id)) orderedIds.push(opt.id);
    }
    orderedIds.forEach((id, idx) => {
      const title =
        byNotebookRows.find((r) => r.notebook_id === id)?.notebook_title ||
        notebookOptions.find((o) => o.id === id)?.title ||
        id;
      map.set(id, {
        title,
        color: NOTEBOOK_PALETTE[idx % NOTEBOOK_PALETTE.length],
      });
    });
    return map;
  }, [byNotebookRows, notebookOptions]);

  const useStackedNotebookChart =
    isNotebookDetailsTab && detailChartMode === 'notebook' && !selectedNotebookId;

  const maxDailyValue = useMemo(() => {
    let maxVal = 1;
    for (const pt of dailySeries) {
      if (useStackedNotebookChart) {
        const stacked = Object.values(pt.by_notebook ?? {}).reduce((s, v) => s + v, 0);
        const dayVal = stacked > 0 ? stacked : pt.total_tokens;
        if (dayVal > maxVal) maxVal = dayVal;
      } else {
        if (pt.chat_tokens > maxVal) maxVal = pt.chat_tokens;
        if (pt.studio_tokens > maxVal) maxVal = pt.studio_tokens;
      }
    }
    return maxVal;
  }, [dailySeries, useStackedNotebookChart]);

  const hasAnyDailyUsage = useMemo(
    () =>
      dailySeries.some(
        (pt) => pt.chat_tokens > 0 || pt.studio_tokens > 0 || pt.total_tokens > 0
      ),
    [dailySeries]
  );

  // Auto-scroll to rightmost (latest dates) whenever 30d/90d series updates
  useEffect(() => {
    if (!enabled || !isScrollableRange || dailySeries.length === 0) return;
    const raf = window.requestAnimationFrame(() => {
      const el = chartScrollRef.current;
      if (!el) return;
      el.scrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [enabled, dailySeries.length, usageDays, isScrollableRange, viewTab, selectedNotebookId, detailChartMode]);

  const sortedProviders = summary
    ? [...summary.by_provider].sort(
        (a, b) =>
          b.prompt_tokens + b.completion_tokens - (a.prompt_tokens + a.completion_tokens)
      )
    : [];
  const maxProviderTokens = Math.max(
    1,
    ...sortedProviders.map((p) => p.prompt_tokens + p.completion_tokens)
  );
  const maxNotebookTokens = Math.max(1, ...byNotebookRows.map((r) => r.total_tokens));

  const legendNotebooks = useMemo(() => {
    return byNotebookRows
      .filter((r) => r.total_tokens > 0)
      .slice(0, 6)
      .map((r) => ({
        id: r.notebook_id,
        title: r.notebook_title,
        color: notebookMetaById.get(r.notebook_id)?.color || NOTEBOOK_PALETTE[0],
      }));
  }, [byNotebookRows, notebookMetaById]);

  const hasCustomFilters = isNotebookDetailsTab && (selectedNotebookId !== '' || usageDays !== 7);

  // Compute cursor-adjacent floating card coordinates (never clips viewport, never causes layout shift)
  const floatingTooltipStyle = useMemo(() => {
    if (!tooltip) return undefined;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const cardW = 246;
    const cardH = Math.min(220, 56 + tooltip.rows.length * 24);
    const preferRight = tooltip.x + 18 + cardW <= vw - 14;
    const left = preferRight
      ? tooltip.x + 18
      : Math.max(14, tooltip.x - cardW - 18);
    const top = Math.min(Math.max(14, tooltip.y - 26), Math.max(14, vh - cardH - 14));
    return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
  }, [tooltip]);

  const renderDailyBarChart = () => {
    const chartTitle = isNotebookDetailsTab
      ? selectedNotebookId
        ? `${notebookMetaById.get(selectedNotebookId)?.title ?? ''} · ${t('usage.dailyChartTitle')}`
        : t('usage.notebookChartTitle')
      : t('usage.dailyChartTitle');

    return (
      <div
        data-testid="usage-daily-chart"
        className="rounded-xl border border-border bg-canvas/55 p-4 space-y-3"
      >
        {/* Fixed single-row header — zero dynamic hover pill so layout never shifts or flickers */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-foreground">{chartTitle}</span>

          <div className="flex flex-wrap items-center gap-2.5">
            {isNotebookDetailsTab && !selectedNotebookId && (
              <div
                role="group"
                aria-label="图表维度"
                className="inline-flex items-center rounded-md border border-border bg-elevated p-0.5 text-[11.5px]"
              >
                <button
                  type="button"
                  data-testid="usage-detail-mode-type"
                  onClick={() => setDetailChartMode('type')}
                  className={cn(
                    'rounded px-2 py-0.5 font-medium transition-colors cursor-pointer',
                    detailChartMode === 'type'
                      ? 'bg-accent text-accent-foreground shadow-subtle'
                      : 'text-secondary-foreground hover:text-foreground'
                  )}
                >
                  {t('usage.viewByType')}
                </button>
                <button
                  type="button"
                  data-testid="usage-detail-mode-notebook"
                  onClick={() => setDetailChartMode('notebook')}
                  className={cn(
                    'rounded px-2 py-0.5 font-medium transition-colors cursor-pointer',
                    detailChartMode === 'notebook'
                      ? 'bg-accent text-accent-foreground shadow-subtle'
                      : 'text-secondary-foreground hover:text-foreground'
                  )}
                >
                  {t('usage.viewByNotebook')}
                </button>
              </div>
            )}

            {useStackedNotebookChart ? (
              <div className="flex flex-wrap items-center gap-2.5 text-[11.5px] text-muted-foreground">
                {legendNotebooks.map((nb) => (
                  <span key={nb.id} className="inline-flex items-center gap-1">
                    <span
                      className="h-2.5 w-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: nb.color }}
                      aria-hidden="true"
                    />
                    <span className="max-w-[96px] truncate">{nb.title}</span>
                  </span>
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-3 text-[12px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-accent" aria-hidden="true" />
                  Chat
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" aria-hidden="true" />
                  Studio
                </span>
              </div>
            )}
          </div>
        </div>

        {!hasAnyDailyUsage ? (
          <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
            {t('usage.noRecords')}
          </div>
        ) : (
          /* Scrollable chart track with sleek draggable horizontal scrollbar directly below dates */
          <div
            ref={chartScrollRef}
            data-testid="usage-chart-scroll"
            onMouseLeave={() => setTooltip(null)}
            className={cn(
              'relative',
              isScrollableRange
                ? 'overflow-x-auto na-chart-scrollbar pb-2.5'
                : 'overflow-x-visible'
            )}
          >
            <div
              key={`${chartAnimSeed}-${usageDays}-${useStackedNotebookChart ? 'nb' : 'type'}`}
              className="relative pt-2"
              style={
                isScrollableRange
                  ? { width: `${Math.max(dailySeries.length * dayColWidthPx, 640)}px` }
                  : undefined
              }
            >
              {/* Horizontal guide lines */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-2 bottom-6 flex flex-col justify-between"
              >
                <div className="border-t border-dashed border-border/60" />
                <div className="border-t border-dashed border-border/45" />
                <div className="border-t border-border/80" />
              </div>

              {/* Vertical Bars */}
              <div className="relative z-10 flex h-[162px] items-end pb-6">
                {dailySeries.map((pt: DailyUsagePoint, idx: number) => {
                  const isColumnHovered = tooltip?.date === pt.date;
                  const staggerMs = Math.min((idx % 14) * 16, 200);

                  const nbSegments = useStackedNotebookChart
                    ? Object.entries(pt.by_notebook ?? {})
                        .filter(([, v]) => v > 0)
                        .sort((a, b) => b[1] - a[1])
                        .map(([nbId, tokens]) => ({
                          id: nbId,
                          title: notebookMetaById.get(nbId)?.title || nbId,
                          color: notebookMetaById.get(nbId)?.color || NOTEBOOK_PALETTE[0],
                          tokens,
                        }))
                    : [];
                  const stackedTotal = nbSegments.reduce((s, seg) => s + seg.tokens, 0);

                  const chatPct =
                    pt.chat_tokens > 0
                      ? Math.max(5, Math.round((pt.chat_tokens / maxDailyValue) * 100))
                      : 0;
                  const studioPct =
                    pt.studio_tokens > 0
                      ? Math.max(5, Math.round((pt.studio_tokens / maxDailyValue) * 100))
                      : 0;
                  const stackedTotalPct =
                    stackedTotal > 0
                      ? Math.max(5, Math.round((stackedTotal / maxDailyValue) * 100))
                      : 0;

                  const buildColumnRows = (): TooltipRow[] => {
                    if (useStackedNotebookChart) {
                      return nbSegments.map((seg) => ({
                        key: seg.id,
                        label: seg.title,
                        color: seg.color,
                        tokens: seg.tokens,
                      }));
                    }
                    return [
                      {
                        key: 'chat',
                        label: 'Chat 对话',
                        color: 'hsl(var(--accent-primary))',
                        tokens: pt.chat_tokens,
                      },
                      {
                        key: 'studio',
                        label: 'Studio 产物',
                        color: '#10b981',
                        tokens: pt.studio_tokens,
                      },
                    ];
                  };

                  const dayTotalValue = useStackedNotebookChart ? stackedTotal : pt.total_tokens;

                  const updateTooltip = (
                    e: React.MouseEvent,
                    activeKey?: string
                  ) => {
                    if (dayTotalValue <= 0) {
                      setTooltip(null);
                      return;
                    }
                    setTooltip({
                      date: pt.date,
                      activeKey,
                      dayTotal: dayTotalValue,
                      rows: buildColumnRows(),
                      x: e.clientX,
                      y: e.clientY,
                    });
                  };

                  return (
                    <div
                      key={pt.date}
                      data-testid={`usage-bar-${pt.date}`}
                      onMouseEnter={(e) => updateTooltip(e)}
                      onMouseMove={(e) => {
                        if (dayTotalValue <= 0) {
                          setTooltip(null);
                          return;
                        }
                        setTooltip((prev) =>
                          prev && prev.date === pt.date
                            ? { ...prev, x: e.clientX, y: e.clientY }
                            : {
                                date: pt.date,
                                dayTotal: dayTotalValue,
                                rows: buildColumnRows(),
                                x: e.clientX,
                                y: e.clientY,
                              }
                        );
                      }}
                      style={isScrollableRange ? { width: `${dayColWidthPx}px` } : undefined}
                      className={cn(
                        'group relative flex h-full flex-col items-center justify-end px-1 transition-colors',
                        isScrollableRange ? 'shrink-0' : 'flex-1'
                      )}
                    >
                      {/* Subtle vertical dashed guide line matching reference tooltip style */}
                      {isColumnHovered && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 border-l border-dashed border-border-strong/75"
                        />
                      )}

                      {/* Bar Shapes */}
                      {useStackedNotebookChart ? (
                        <div className="relative z-10 flex h-full w-full max-w-[22px] flex-col justify-end">
                          {stackedTotal > 0 && (
                            <div
                              className="na-bar-grow flex w-full flex-col-reverse overflow-hidden rounded-t-sm"
                              style={{
                                height: `${stackedTotalPct}%`,
                                animationDelay: `${staggerMs}ms`,
                              }}
                            >
                              {nbSegments.map((seg) => (
                                <div
                                  key={seg.id}
                                  data-testid={`usage-nb-seg-${pt.date}-${seg.id}`}
                                  onMouseEnter={(e) => {
                                    e.stopPropagation();
                                    updateTooltip(e, seg.id);
                                  }}
                                  onMouseMove={(e) => {
                                    e.stopPropagation();
                                    updateTooltip(e, seg.id);
                                  }}
                                  style={{
                                    height: `${Math.max(8, Math.round((seg.tokens / stackedTotal) * 100))}%`,
                                    backgroundColor: seg.color,
                                  }}
                                  className="w-full transition-all duration-150 hover:brightness-110"
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="relative z-10 flex h-full w-full max-w-[28px] items-end justify-center gap-[3px]">
                          <div
                            data-testid={`usage-bar-chat-${pt.date}`}
                            onMouseEnter={(e) => {
                              e.stopPropagation();
                              updateTooltip(e, 'chat');
                            }}
                            onMouseMove={(e) => {
                              e.stopPropagation();
                              updateTooltip(e, 'chat');
                            }}
                            className={cn(
                              'na-bar-grow w-1/2 min-w-[7px] rounded-t-sm bg-accent transition-all duration-150',
                              isColumnHovered && tooltip?.activeKey === 'chat'
                                ? 'brightness-110 ring-2 ring-accent/35'
                                : 'hover:brightness-110'
                            )}
                            style={{
                              height: `${chatPct}%`,
                              animationDelay: `${staggerMs}ms`,
                            }}
                          />
                          <div
                            data-testid={`usage-bar-studio-${pt.date}`}
                            onMouseEnter={(e) => {
                              e.stopPropagation();
                              updateTooltip(e, 'studio');
                            }}
                            onMouseMove={(e) => {
                              e.stopPropagation();
                              updateTooltip(e, 'studio');
                            }}
                            className={cn(
                              'na-bar-grow w-1/2 min-w-[7px] rounded-t-sm bg-emerald-500 transition-all duration-150',
                              isColumnHovered && tooltip?.activeKey === 'studio'
                                ? 'brightness-110 ring-2 ring-emerald-500/35'
                                : 'hover:brightness-110'
                            )}
                            style={{
                              height: `${studioPct}%`,
                              animationDelay: `${staggerMs + 45}ms`,
                            }}
                          />
                        </div>
                      )}

                      <span className="absolute -bottom-5 whitespace-nowrap font-mono text-[10.5px] text-muted-foreground tabular-nums">
                        {formatShortDate(pt.date)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4" data-testid="settings-usage-panel">
      {/* Cursor-Adjacent Floating Tooltip Card (portaled to body so Dialog transform never offsets fixed coords) */}
      {tooltip &&
        floatingTooltipStyle &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-testid="usage-bar-tooltip"
            style={floatingTooltipStyle}
            className="pointer-events-none fixed z-[90] w-[246px] rounded-xl border border-border/90 bg-elevated px-3.5 py-2.5 shadow-modal"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border/60 pb-1.5">
              <span className="font-mono text-[12.5px] font-semibold text-foreground tabular-nums">
                {tooltip.date}
              </span>
              <span className="font-mono text-[12.5px] font-bold text-foreground tabular-nums">
                {formatTokenCount(tooltip.dayTotal)}
              </span>
            </div>
            <div className="mt-2 space-y-1.5">
              {tooltip.rows.map((row) => {
                const highlighted = tooltip.activeKey === row.key;
                return (
                  <div
                    key={row.key}
                    className={cn(
                      'flex items-center justify-between gap-2 text-[12px] tabular-nums',
                      highlighted ? 'font-semibold text-foreground' : 'text-secondary-foreground'
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                        style={{ backgroundColor: row.color }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{row.label}</span>
                    </div>
                    <span className="shrink-0 font-mono">
                      {formatTokenCount(row.tokens)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>,
          document.body
        )}

      {/* Top Filter & Animated Refresh Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Time Range Selector */}
          <div
            role="group"
            aria-label={t('usage.timeRangeLabel')}
            className="flex items-center rounded-md border border-border bg-canvas p-0.5 text-[12px]"
          >
            {([7, 30, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                data-testid={`usage-days-${d}`}
                onClick={() => setUsageDays(d)}
                className={cn(
                  'rounded px-2.5 py-1 font-medium transition-colors cursor-pointer',
                  usageDays === d
                    ? 'bg-elevated text-accent shadow-subtle'
                    : 'text-secondary-foreground hover:text-foreground'
                )}
              >
                {t('usage.days', { days: d })}
              </button>
            ))}
          </div>

          {/* HomeHub Notebook Details Tab: Notebook Selector Dropdown */}
          {isNotebookDetailsTab && (
            <div className="inline-flex items-center gap-1.5 rounded-md border border-border bg-canvas px-2.5 py-1 text-[12px]">
              <BookOpen className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
              <span className="text-muted-foreground shrink-0">{t('usage.notebookLabel')}</span>
              <span className="h-3 w-px bg-border" aria-hidden="true" />
              <select
                aria-label={t('usage.notebookLabel')}
                data-testid="usage-notebook-select"
                value={selectedNotebookId}
                onChange={(e) => setSelectedNotebookId(e.target.value)}
                className="max-w-[190px] bg-transparent pr-1 font-medium text-foreground outline-none cursor-pointer"
              >
                <option value="">{t('usage.allNotebooks')}</option>
                {notebookOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          {hasCustomFilters && (
            <button
              type="button"
              data-testid="usage-clear-filter-btn"
              onClick={() => {
                setSelectedNotebookId('');
                setUsageDays(7);
              }}
              className="inline-flex items-center gap-1 text-[12px] text-secondary-foreground underline-offset-4 hover:text-foreground hover:underline cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              {t('usage.clearFilter')}
            </button>
          )}
        </div>

        <Button
          size="xs"
          variant="outline"
          data-testid="usage-refresh-btn"
          disabled={isRefreshing}
          onClick={() => void handleManualRefresh()}
          className="min-w-[88px] transition-all"
        >
          <RefreshCw
            className={cn(
              'h-3.5 w-3.5 transition-transform duration-300',
              isRefreshing && 'animate-spin text-accent'
            )}
            aria-hidden="true"
          />
          <span>{isRefreshing ? t('usage.refreshing') : t('usage.refreshStats')}</span>
        </Button>
      </div>

      {usageQuery.isLoading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t('usage.loading')}
        </div>
      ) : usageQuery.isError && !summary ? (
        <div className="flex flex-col items-center justify-center gap-2.5 rounded-lg border border-border bg-canvas/50 py-10 text-center">
          <div className="text-[13.5px] font-medium text-foreground">{t('common.loadFailed')}</div>
          <p className="max-w-sm text-[12px] text-muted-foreground">
            {(usageQuery.error as Error | null)?.message || '无法获取用量统计'}
          </p>
          <Button size="xs" variant="outline" onClick={() => void handleManualRefresh()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : summary ? (
        <>
          {/* Top KPI Cards: 2 clean cards in Notebook Details (removed redundant Chat/Studio bar card); 3 cards in Overview */}
          {isNotebookDetailsTab ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="rounded-xl border border-border bg-canvas/70 px-4 py-3">
                <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  <TrendingUp className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                  <span>{t('usage.totalTokens')}</span>
                </div>
                <div
                  data-testid="usage-total-tokens"
                  className="mt-1.5 font-mono text-xl font-bold text-foreground tabular-nums"
                >
                  {formatTokenCount(grandTotal)}
                </div>
                <div className="mt-1 flex items-center gap-3 font-mono text-[11.5px] text-muted-foreground tabular-nums">
                  <span>
                    {t('usage.inputTokens')} {formatTokenCount(summary.total_prompt_tokens)}
                  </span>
                  <span>
                    {t('usage.outputTokens')} {formatTokenCount(summary.total_completion_tokens)}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-canvas/70 px-4 py-3">
                <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  <Activity className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                  <span>{t('usage.requestCount')}</span>
                </div>
                <div
                  data-testid="usage-request-count"
                  className="mt-1.5 font-mono text-xl font-bold text-foreground tabular-nums"
                >
                  {requestCount.toLocaleString()}
                  {t('usage.requestUnit') && (
                    <span className="ml-1 text-xs font-normal text-muted-foreground">
                      {t('usage.requestUnit')}
                    </span>
                  )}
                </div>
                <div className="mt-1 font-mono text-[11.5px] text-muted-foreground tabular-nums">
                  {selectedNotebookId
                    ? notebookMetaById.get(selectedNotebookId)?.title ?? ''
                    : `${byNotebookRows.filter((r) => r.total_tokens > 0).length} / ${byNotebookRows.length} ${t('usage.notebookLabel')}`}
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="rounded-xl border border-border bg-canvas/70 px-3.5 py-3">
                <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  <TrendingUp className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                  <span>{t('usage.totalTokens')}</span>
                </div>
                <div
                  data-testid="usage-total-tokens"
                  className="mt-1.5 font-mono text-xl font-bold text-foreground tabular-nums"
                >
                  {formatTokenCount(grandTotal)}
                </div>
                <div className="mt-1 flex items-center gap-2.5 font-mono text-[11.5px] text-muted-foreground tabular-nums">
                  <span>输入 {formatTokenCount(summary.total_prompt_tokens)}</span>
                  <span>输出 {formatTokenCount(summary.total_completion_tokens)}</span>
                </div>
              </div>

              <div className="rounded-xl border border-accent/25 bg-accent-soft/35 px-3.5 py-3">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-accent">
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('usage.chatTokens')}</span>
                </div>
                <div
                  data-testid="usage-chat-tokens"
                  className="mt-1.5 font-mono text-xl font-bold text-foreground tabular-nums"
                >
                  {formatTokenCount(chatTokens)}
                </div>
                <div className="mt-1 font-mono text-[11.5px] text-muted-foreground tabular-nums">
                  占比 {grandTotal > 0 ? Math.round((chatTokens / grandTotal) * 100) : 0}%
                </div>
              </div>

              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3.5 py-3">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-emerald-700 dark:text-emerald-400">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('usage.studioTokens')}</span>
                </div>
                <div
                  data-testid="usage-studio-tokens"
                  className="mt-1.5 font-mono text-xl font-bold text-foreground tabular-nums"
                >
                  {formatTokenCount(studioTokens)}
                </div>
                <div className="mt-1 font-mono text-[11.5px] text-muted-foreground tabular-nums">
                  占比 {grandTotal > 0 ? Math.round((studioTokens / grandTotal) * 100) : 0}%
                </div>
              </div>
            </div>
          )}

          {/* Daily Interactive Bar Chart */}
          {renderDailyBarChart()}

          {/* Bottom Breakdown: By Notebook (HomeHub Notebook Details tab) OR By Provider (Overview / Workbench) */}
          {isNotebookDetailsTab ? (
            <div
              data-testid="usage-notebook-breakdown"
              className="rounded-xl border border-border bg-canvas/55 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  {t('usage.notebookBreakdown')}
                </span>
                <div className="flex items-center gap-3 text-[12px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-accent" aria-hidden="true" />
                    {t('usage.inputTokens')}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-emerald-500" aria-hidden="true" />
                    {t('usage.outputTokens')}
                  </span>
                </div>
              </div>

              {byNotebookRows.length === 0 ? (
                <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                  {t('usage.noRecords')}
                </div>
              ) : (
                <>
                  <div className="space-y-2.5">
                    {byNotebookRows.map((row) => {
                      const barWidthPct =
                        row.total_tokens > 0
                          ? Math.max(4, Math.round((row.total_tokens / maxNotebookTokens) * 100))
                          : 0;
                      const promptPct =
                        row.total_tokens > 0
                          ? Math.round((row.prompt_tokens / row.total_tokens) * 100)
                          : 0;
                      const sharePct =
                        grandTotal > 0 ? Math.round((row.total_tokens / grandTotal) * 100) : 0;
                      const dotColor =
                        notebookMetaById.get(row.notebook_id)?.color || NOTEBOOK_PALETTE[0];

                      return (
                        <button
                          key={row.notebook_id}
                          type="button"
                          onClick={() =>
                            setSelectedNotebookId((prev) =>
                              prev === row.notebook_id ? '' : row.notebook_id
                            )
                          }
                          className="block w-full space-y-1 rounded-lg p-1.5 text-left transition-colors hover:bg-muted/60 cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-[12.5px]">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="h-2.5 w-2.5 rounded-sm shrink-0"
                                style={{ backgroundColor: dotColor }}
                                aria-hidden="true"
                              />
                              <span className="truncate font-semibold text-foreground">
                                {row.notebook_title}
                              </span>
                              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                                {row.request_count} {t('usage.requestUnit')}
                              </span>
                            </div>
                            <span className="shrink-0 font-mono text-[12px] text-secondary-foreground tabular-nums">
                              {formatTokenCount(row.total_tokens)} tok ({sharePct}%)
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                            {barWidthPct > 0 && (
                              <div
                                className="flex h-full overflow-hidden rounded-full transition-all duration-300"
                                style={{ width: `${barWidthPct}%` }}
                              >
                                <div
                                  className="h-full bg-accent"
                                  style={{ width: `${promptPct}%` }}
                                />
                                <div
                                  className="h-full bg-emerald-500"
                                  style={{ width: `${100 - promptPct}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="overflow-x-auto rounded-md border border-border bg-elevated">
                    <table className="w-full border-collapse text-[12.5px]">
                      <thead>
                        <tr className="border-b border-border bg-sidebar/70 text-left text-muted-foreground">
                          <th className="px-2.5 py-1.5 font-medium">{t('usage.colNotebook')}</th>
                          <th className="px-2.5 py-1.5 text-right font-medium">
                            {t('usage.colRequests')}
                          </th>
                          <th className="px-2.5 py-1.5 text-right font-medium">
                            {t('usage.inputTokens')}
                          </th>
                          <th className="px-2.5 py-1.5 text-right font-medium">
                            {t('usage.outputTokens')}
                          </th>
                          <th className="px-2.5 py-1.5 text-right font-medium">
                            {t('usage.totalTokens')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {byNotebookRows.map((row) => (
                          <tr
                            key={`nb-tbl-${row.notebook_id}`}
                            className="border-b border-border/60 last:border-b-0 tabular-nums"
                          >
                            <td className="px-2.5 py-1.5 font-medium text-foreground">
                              {row.notebook_title}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono text-secondary-foreground">
                              {row.request_count.toLocaleString()}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono text-secondary-foreground">
                              {row.prompt_tokens.toLocaleString()}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono text-secondary-foreground">
                              {row.completion_tokens.toLocaleString()}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-foreground">
                              {row.total_tokens.toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-canvas/55 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  {t('usage.providerBreakdown')}
                </span>
                <div className="flex items-center gap-3 text-[12px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-accent" aria-hidden="true" />
                    {t('usage.inputTokens')}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-emerald-500" aria-hidden="true" />
                    {t('usage.outputTokens')}
                  </span>
                </div>
              </div>

              {sortedProviders.length === 0 ? (
                <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                  {t('usage.noRecords')}
                </div>
              ) : (
                <>
                  <div className="space-y-2.5">
                    {sortedProviders.map((row) => {
                      const rowTotal = row.prompt_tokens + row.completion_tokens;
                      const barWidthPct = Math.max(
                        4,
                        Math.round((rowTotal / maxProviderTokens) * 100)
                      );
                      const promptPct =
                        rowTotal > 0 ? Math.round((row.prompt_tokens / rowTotal) * 100) : 0;
                      const sharePct =
                        grandTotal > 0 ? Math.round((rowTotal / grandTotal) * 100) : 0;
                      const providerLabel =
                        providers.find((p) => p.id === row.provider_id)?.name || row.provider_id;

                      return (
                        <div key={row.provider_id} className="space-y-1">
                          <div className="flex items-center justify-between text-[12.5px]">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-foreground">{providerLabel}</span>
                              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[12px] text-muted-foreground">
                                {row.provider_id}
                              </code>
                            </div>
                            <span className="font-mono text-[12px] text-secondary-foreground tabular-nums">
                              {formatTokenCount(rowTotal)} tok ({sharePct}%)
                            </span>
                          </div>
                          <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className="flex h-full overflow-hidden rounded-full"
                              style={{ width: `${barWidthPct}%` }}
                            >
                              <div
                                className="h-full bg-accent"
                                style={{ width: `${promptPct}%` }}
                                title={`${t('usage.inputTokens')}: ${row.prompt_tokens.toLocaleString()}`}
                              />
                              <div
                                className="h-full bg-emerald-500"
                                style={{ width: `${100 - promptPct}%` }}
                                title={`${t('usage.outputTokens')}: ${row.completion_tokens.toLocaleString()}`}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="overflow-x-auto rounded-md border border-border bg-elevated">
                    <table className="w-full border-collapse text-[12.5px]">
                      <thead>
                        <tr className="border-b border-border bg-sidebar/70 text-left text-muted-foreground">
                          <th className="px-2.5 py-1.5 font-medium">{t('usage.colVendor')}</th>
                          <th className="px-2.5 py-1.5 text-right font-medium">
                            {t('usage.inputTokens')}
                          </th>
                          <th className="px-2.5 py-1.5 text-right font-medium">
                            {t('usage.outputTokens')}
                          </th>
                          <th className="px-2.5 py-1.5 text-right font-medium">
                            {t('usage.totalTokens')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {sortedProviders.map((row) => {
                          const rowTotal = row.prompt_tokens + row.completion_tokens;
                          return (
                            <tr
                              key={`tbl-${row.provider_id}`}
                              className="border-b border-border/60 last:border-b-0 tabular-nums"
                            >
                              <td className="px-2.5 py-1.5 font-medium text-foreground">
                                {providers.find((p) => p.id === row.provider_id)?.name ||
                                  row.provider_id}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono text-secondary-foreground">
                                {row.prompt_tokens.toLocaleString()}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono text-secondary-foreground">
                                {row.completion_tokens.toLocaleString()}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-foreground">
                                {rowTotal.toLocaleString()}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
