import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, MessageSquare, RefreshCw, Sparkles, TrendingUp } from 'lucide-react';
import { fetchUsageSummary } from '@/api/endpoints/settings';
import type { DailyUsagePoint, ProviderConfig } from '@/api/types';
import { Button } from '@/components/ui/button';
import { cn, formatTokenCount } from '@/lib/utils';
import { useI18n } from '@/i18n';

interface UsageSummaryTabProps {
  enabled: boolean;
  activeNotebookId: string | null;
  providers: ProviderConfig[];
}

function formatShortDate(isoDate: string): string {
  if (!isoDate || isoDate.length < 10) return isoDate;
  return isoDate.slice(5, 10);
}

export function UsageSummaryTab({
  enabled,
  activeNotebookId,
  providers,
}: UsageSummaryTabProps) {
  const { t } = useI18n();
  const [usageDays, setUsageDays] = useState<7 | 30 | 90>(7);
  const [usageScope, setUsageScope] = useState<'global' | 'notebook'>('global');
  const [refreshAnimating, setRefreshAnimating] = useState(false);
  const [hoveredDay, setHoveredDay] = useState<DailyUsagePoint | null>(null);
  const refreshTimerRef = useRef<number | null>(null);

  // In HomeHub (no active notebook), always view global usage cleanly
  const effectiveScope = activeNotebookId ? usageScope : 'global';
  const usageNotebookId =
    effectiveScope === 'notebook' && activeNotebookId ? activeNotebookId : undefined;

  const usageQuery = useQuery({
    queryKey: ['usage', effectiveScope, usageNotebookId ?? 'all', usageDays],
    queryFn: () => fetchUsageSummary({ notebookId: usageNotebookId, days: usageDays }),
    enabled,
  });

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
      await Promise.all([usageQuery.refetch(), minSpin]);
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

  const dailySeries = useMemo(() => {
    if (!summary?.daily || summary.daily.length === 0) return [];
    // Show last N days smoothly (for 90d keep last 30d or full 90d scrollable)
    return summary.daily;
  }, [summary?.daily]);

  const maxDailySingleBar = useMemo(() => {
    let maxVal = 1;
    for (const pt of dailySeries) {
      if (pt.chat_tokens > maxVal) maxVal = pt.chat_tokens;
      if (pt.studio_tokens > maxVal) maxVal = pt.studio_tokens;
    }
    return maxVal;
  }, [dailySeries]);

  const hasAnyDailyUsage = useMemo(
    () => dailySeries.some((pt) => pt.chat_tokens > 0 || pt.studio_tokens > 0),
    [dailySeries]
  );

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

  const labelStep = dailySeries.length <= 10 ? 1 : dailySeries.length <= 31 ? 5 : 14;

  return (
    <div className="space-y-4" data-testid="settings-usage-panel">
      {/* Filter & Animated Refresh Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="统计时间范围"
            className="flex items-center rounded-md border border-border bg-canvas p-0.5 text-[12px]"
          >
            {([7, 30, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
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

          {activeNotebookId && (
            <div
              role="group"
              aria-label="统计范围"
              className="flex items-center rounded-md border border-border bg-canvas p-0.5 text-[12px]"
            >
              <button
                type="button"
                onClick={() => setUsageScope('global')}
                className={cn(
                  'rounded px-2.5 py-1 font-medium transition-colors cursor-pointer',
                  effectiveScope === 'global'
                    ? 'bg-elevated text-accent shadow-subtle'
                    : 'text-secondary-foreground hover:text-foreground'
                )}
              >
                {t('usage.allNotebooks')}
              </button>
              <button
                type="button"
                onClick={() => setUsageScope('notebook')}
                className={cn(
                  'rounded px-2.5 py-1 font-medium transition-colors cursor-pointer',
                  effectiveScope === 'notebook'
                    ? 'bg-elevated text-accent shadow-subtle'
                    : 'text-secondary-foreground hover:text-foreground'
                )}
              >
                {t('usage.currentNotebook')}
              </button>
            </div>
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
          {/* Top 3 Token KPI Cards (Zero USD / Cost Clutter) */}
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

          {/* Daily Grouped Bar Chart: Chat vs Studio */}
          <div
            data-testid="usage-daily-chart"
            className="rounded-xl border border-border bg-canvas/55 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-foreground">
                  {t('usage.dailyChartTitle')}
                </span>
                {hoveredDay && (
                  <span className="rounded-md border border-border bg-elevated px-2 py-0.5 font-mono text-[11.5px] text-secondary-foreground tabular-nums">
                    {hoveredDay.date} · Chat {formatTokenCount(hoveredDay.chat_tokens)} · Studio{' '}
                    {formatTokenCount(hoveredDay.studio_tokens)}
                  </span>
                )}
              </div>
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
            </div>

            {!hasAnyDailyUsage ? (
              <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                {t('usage.noRecords')}
              </div>
            ) : (
              <div className="relative pt-2">
                {/* Horizontal guide lines */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-2 bottom-6 flex flex-col justify-between"
                >
                  <div className="border-t border-dashed border-border/60" />
                  <div className="border-t border-dashed border-border/45" />
                  <div className="border-t border-border/80" />
                </div>

                {/* Grouped Vertical Bars */}
                <div className="relative z-10 flex h-[156px] items-end gap-1 pb-6">
                  {dailySeries.map((pt, idx) => {
                    const chatPct =
                      pt.chat_tokens > 0
                        ? Math.max(4, Math.round((pt.chat_tokens / maxDailySingleBar) * 100))
                        : 0;
                    const studioPct =
                      pt.studio_tokens > 0
                        ? Math.max(4, Math.round((pt.studio_tokens / maxDailySingleBar) * 100))
                        : 0;
                    const showLabel =
                      idx === 0 ||
                      idx === dailySeries.length - 1 ||
                      idx % labelStep === 0;
                    const isHovered = hoveredDay?.date === pt.date;

                    return (
                      <div
                        key={pt.date}
                        data-testid={`usage-bar-${pt.date}`}
                        onMouseEnter={() => setHoveredDay(pt)}
                        onMouseLeave={() => setHoveredDay(null)}
                        title={`${pt.date}\nChat: ${pt.chat_tokens.toLocaleString()} tokens\nStudio: ${pt.studio_tokens.toLocaleString()} tokens`}
                        className={cn(
                          'group relative flex h-full flex-1 flex-col items-center justify-end rounded-t px-[1px] transition-colors',
                          isHovered && 'bg-muted/45'
                        )}
                      >
                        <div className="flex h-full w-full max-w-[30px] items-end justify-center gap-[2px]">
                          <div
                            className="w-1/2 rounded-t-sm bg-accent transition-all duration-300 group-hover:brightness-110"
                            style={{ height: `${chatPct}%` }}
                          />
                          <div
                            className="w-1/2 rounded-t-sm bg-emerald-500 transition-all duration-300 group-hover:brightness-110"
                            style={{ height: `${studioPct}%` }}
                          />
                        </div>
                        {showLabel && (
                          <span className="absolute -bottom-5 whitespace-nowrap font-mono text-[10.5px] text-muted-foreground tabular-nums">
                            {formatShortDate(pt.date)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Per-Provider Token Distribution (Zero Cost Column) */}
          <div className="rounded-xl border border-border bg-canvas/55 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">
                {t('usage.providerBreakdown')}
              </span>
              <div className="flex items-center gap-3 text-[12px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-accent" aria-hidden="true" />
                  {t('usage.promptInput')}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-emerald-500" aria-hidden="true" />
                  {t('usage.completionOutput')}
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
                              title={`Prompt: ${row.prompt_tokens.toLocaleString()}`}
                            />
                            <div
                              className="h-full bg-emerald-500"
                              style={{ width: `${100 - promptPct}%` }}
                              title={`Completion: ${row.completion_tokens.toLocaleString()}`}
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
                        <th className="px-2.5 py-1.5 text-right font-medium">Prompt Tokens</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">Completion Tokens</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">{t('usage.totalTokens')}</th>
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
        </>
      ) : null}
    </div>
  );
}
