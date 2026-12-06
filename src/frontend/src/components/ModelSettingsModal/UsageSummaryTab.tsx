import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, RefreshCw } from 'lucide-react';
import { fetchUsageSummary } from '@/api/endpoints/settings';
import type { ProviderConfig } from '@/api/types';
import { Button } from '@/components/ui/button';
import { cn, formatTokenCount } from '@/lib/utils';

interface UsageSummaryTabProps {
  enabled: boolean;
  activeNotebookId: string | null;
  providers: ProviderConfig[];
}

export function UsageSummaryTab({
  enabled,
  activeNotebookId,
  providers,
}: UsageSummaryTabProps) {
  const [usageDays, setUsageDays] = useState<7 | 30 | 90>(30);
  const [usageScope, setUsageScope] = useState<'global' | 'notebook'>('global');

  const usageNotebookId =
    usageScope === 'notebook' && activeNotebookId ? activeNotebookId : undefined;

  const usageQuery = useQuery({
    queryKey: ['usage', usageScope, usageNotebookId ?? 'all', usageDays],
    queryFn: () => fetchUsageSummary({ notebookId: usageNotebookId, days: usageDays }),
    enabled,
  });

  const summary = usageQuery.data;
  const grandTotal = summary
    ? summary.total_prompt_tokens + summary.total_completion_tokens
    : 0;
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

  return (
    <div className="space-y-4" data-testid="settings-usage-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="统计时间范围"
            className="flex items-center rounded-md border border-border bg-canvas p-0.5 text-[11px]"
          >
            {([7, 30, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setUsageDays(d)}
                className={cn(
                  'rounded px-2 py-0.5 font-medium transition-colors cursor-pointer',
                  usageDays === d
                    ? 'bg-elevated text-accent shadow-subtle'
                    : 'text-secondary-foreground hover:text-foreground'
                )}
              >
                近 {d} 天
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="统计范围"
            className="flex items-center rounded-md border border-border bg-canvas p-0.5 text-[11px]"
          >
            <button
              type="button"
              onClick={() => setUsageScope('global')}
              className={cn(
                'rounded px-2 py-0.5 font-medium transition-colors cursor-pointer',
                usageScope === 'global'
                  ? 'bg-elevated text-accent shadow-subtle'
                  : 'text-secondary-foreground hover:text-foreground'
              )}
            >
              全部 Notebook
            </button>
            <button
              type="button"
              disabled={!activeNotebookId}
              onClick={() => setUsageScope('notebook')}
              className={cn(
                'rounded px-2 py-0.5 font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
                usageScope === 'notebook'
                  ? 'bg-elevated text-accent shadow-subtle'
                  : 'text-secondary-foreground hover:text-foreground'
              )}
            >
              当前 Notebook
            </button>
          </div>
        </div>

        <Button
          size="xs"
          variant="outline"
          disabled={usageQuery.isFetching}
          onClick={() => void usageQuery.refetch()}
        >
          <RefreshCw
            className={cn('h-3 w-3', usageQuery.isFetching && 'animate-spin')}
            aria-hidden="true"
          />
          刷新统计
        </Button>
      </div>

      {usageQuery.isLoading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          正在汇总本地 Token 与费用日志...
        </div>
      ) : summary ? (
        <>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-border bg-canvas/60 px-3 py-2.5">
              <div className="text-[11px] text-muted-foreground">Prompt Tokens</div>
              <div className="mt-1 font-mono text-base font-bold text-foreground tabular-nums">
                {formatTokenCount(summary.total_prompt_tokens)}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-canvas/60 px-3 py-2.5">
              <div className="text-[11px] text-muted-foreground">Completion Tokens</div>
              <div className="mt-1 font-mono text-base font-bold text-foreground tabular-nums">
                {formatTokenCount(summary.total_completion_tokens)}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-canvas/60 px-3 py-2.5">
              <div className="text-[11px] text-muted-foreground">总计 Tokens</div>
              <div className="mt-1 font-mono text-base font-bold text-foreground tabular-nums">
                {formatTokenCount(grandTotal)}
              </div>
            </div>
            <div className="rounded-lg border border-accent/30 bg-accent-soft/50 px-3 py-2.5">
              <div className="text-[11px] text-accent">预估总费用</div>
              <div className="mt-1 font-mono text-base font-bold text-accent tabular-nums">
                ${summary.estimated_cost_usd.toFixed(4)}
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-border bg-canvas/50 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">
                按模型厂商消耗分布（降序）
              </span>
              <div className="flex items-center gap-3 text-[10.5px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-accent" aria-hidden="true" />
                  Prompt 输入
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-emerald-500" aria-hidden="true" />
                  Completion 输出
                </span>
              </div>
            </div>

            {sortedProviders.length === 0 ? (
              <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                所选时间范围内暂无模型调用记录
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
                        <div className="flex items-center justify-between text-[11.5px]">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-foreground">{providerLabel}</span>
                            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                              {row.provider_id}
                            </code>
                          </div>
                          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                            <span className="text-secondary-foreground">
                              {formatTokenCount(rowTotal)} tok ({sharePct}%)
                            </span>
                            <span className="font-semibold text-accent">
                              ${row.estimated_cost_usd.toFixed(4)}
                            </span>
                          </div>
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
                  <table className="w-full border-collapse text-[11.5px]">
                    <thead>
                      <tr className="border-b border-border bg-sidebar/70 text-left text-muted-foreground">
                        <th className="px-2.5 py-1.5 font-medium">厂商</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">Prompt Tokens</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">Completion Tokens</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">预估费用 (USD)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedProviders.map((row) => (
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
                          <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-accent">
                            ${row.estimated_cost_usd.toFixed(4)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <p className="text-[10.5px] text-muted-foreground">
              数据实时统计自本地 SQLite <code>token_usage_logs</code>（覆盖 Ask、Critic、Vision、报告、PPT 与卡片全部任务），费用按 <code>.app/pricing.json</code> 单价估算。
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}
