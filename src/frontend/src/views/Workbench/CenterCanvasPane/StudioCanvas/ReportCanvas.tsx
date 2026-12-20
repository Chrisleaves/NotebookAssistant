import { useDeferredValue, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  ListTree,
  Loader2,
  Play,
  Plus,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import {
  exportReport,
  getStudioArtifact,
  listStudioArtifacts,
  promoteArtifactToNote,
  streamReportGenerate,
} from '@/api/endpoints/studio';
import { openWithDefaultApp } from '@/api/tauriBridge';
import type {
  CitationObject,
  CriticReport,
  ReportOutlineSection,
  TreeFileNode,
} from '@/api/types';
import { useStudioStore } from '@/stores/useStudioStore';
import { toFullCitation, useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { GroundedMarkdown } from '@/views/Workbench/RightAgentPane/GroundedMarkdown';
import {
  canFetchArtifactDetail,
  resolveArtifactId,
  StudioCitationChip,
} from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { useContainerWidth } from '@/hooks/useContainerWidth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/controls';
import { pushToast } from '@/components/ui/toast';
import { ensureModelConfigured, triggerApiKeyAlertIfMatched } from '@/lib/modelGuard';
import { cn } from '@/lib/utils';

interface ReportCanvasProps {
  notebookId: string;
  tabId: string;
  artifactId?: string;
  relPath: string;
  availableSources?: TreeFileNode[];
}

export function ReportCanvas({
  notebookId,
  tabId,
  artifactId,
  relPath,
  availableSources = [],
}: ReportCanvasProps) {
  const queryClient = useQueryClient();
  const { openDocumentTab, replaceTabIdentity } = useWorkbenchStore.getState();
  const draft = useStudioStore((s) => s.reportDrafts[tabId] || (artifactId ? s.reportDrafts[artifactId] : undefined));
  const {
    updateReportOutline,
    startReportStream,
    appendReportToken,
    setReportStage,
    setReportCitations,
    setReportCritic,
    finishReportStream,
    failReportStream,
    returnReportToOutline,
    abortActiveJob,
  } = useStudioStore.getState();

  const { ref: containerRef, width: containerWidth } = useContainerWidth(760);
  const [tocToggle, setTocToggle] = useState<boolean | null>(null);
  const showToc = tocToggle ?? containerWidth >= 700;
  const [criticOpen, setCriticOpen] = useState(false);
  const [exportedPath, setExportedPath] = useState<{ rel: string; abs: string } | null>(null);

  const candidateId = draft?.artifactId || artifactId || tabId;
  const isPersistedDraft = !draft || draft.phase === 'ready';
  const needsArtifactLookup =
    isPersistedDraft &&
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
    draft?.relPath || relPath
  );

  const detailQuery = useQuery({
    queryKey: ['studio-artifact', notebookId, resolvedId],
    queryFn: () => getStudioArtifact(notebookId, resolvedId),
    enabled: isPersistedDraft && canFetchArtifactDetail(resolvedId, artifactsListQuery.isFetched),
  });

  const sourceNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of availableSources) {
      map.set(s.id, s.name);
    }
    return map;
  }, [availableSources]);

  const activeArtifactId = draft?.artifactId || detailQuery.data?.id || (resolvedId.startsWith('draft_') ? undefined : resolvedId);

  const exportMutation = useMutation({
    mutationFn: (format: 'docx' | 'pdf') => {
      if (!activeArtifactId) throw new Error('报告尚未完成落盘，请稍后再导出');
      return exportReport(notebookId, activeArtifactId, format);
    },
    onSuccess: async (res, format) => {
      const extLabel = format === 'pdf' ? '.pdf' : '.docx';
      setExportedPath({ rel: res.export_rel_path, abs: res.abs_path });
      void queryClient.invalidateQueries({ queryKey: ['studio-artifacts', notebookId] });
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      const opened = await openWithDefaultApp(res.abs_path).catch(() => false);
      pushToast(
        `报告已成功导出为 ${extLabel}`,
        'success',
        opened ? `已调用默认软件打开 ${res.export_rel_path}` : `已保存至 ${res.export_rel_path}`
      );
    },
    onError: (err: Error) => pushToast('导出报告失败', 'error', err.message),
  });

  const promoteMutation = useMutation({
    mutationFn: () => {
      if (!activeArtifactId) throw new Error('报告尚未完成落盘');
      return promoteArtifactToNote(notebookId, activeArtifactId);
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      openDocumentTab({
        documentId: res.document_id,
        title: res.rel_path.split('/').pop() || '研读报告笔记.md',
        zone: 'notes',
        fileExt: '.md',
        relPath: res.rel_path,
      });
      pushToast('已将报告转存为 Obsidian 笔记', 'success', res.rel_path);
    },
    onError: (err: Error) => pushToast('转存笔记失败', 'error', err.message),
  });

  // Trigger Stage 2 streaming generation from reviewed outline
  const handleConfirmGenerate = async () => {
    if (!draft) return;
    const validSections = draft.sections.filter((s) => s.heading.trim());
    if (validSections.length === 0) {
      pushToast('请至少保留一个有效章节标题', 'warning');
      return;
    }

    const modelReady = await ensureModelConfigured(queryClient, 'chat');
    if (!modelReady) return;

    const controller = new AbortController();
    startReportStream(draft.tabId, controller);

    let pendingToken = '';
    let rafId: number | null = null;

    const flushPendingTokens = () => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (pendingToken) {
        const batch = pendingToken;
        pendingToken = '';
        appendReportToken(draft.tabId, batch);
      }
    };

    const scheduleTokenFlush = () => {
      if (typeof requestAnimationFrame !== 'function') {
        flushPendingTokens();
        return;
      }
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        flushPendingTokens();
      });
    };

    try {
      await streamReportGenerate(
        notebookId,
        {
          title: draft.title.trim() || '深度研读报告',
          source_ids: draft.sourceIds,
          sections: validSections,
          strict_verify: draft.strictVerify,
        },
        (evt) => {
          if (evt.event === 'token') {
            pendingToken += evt.data.delta;
            scheduleTokenFlush();
            return;
          }
          flushPendingTokens();
          if (evt.event === 'status') {
            setReportStage(draft.tabId, evt.data.detail, evt.data.progress);
          } else if (evt.event === 'citations') {
            setReportCitations(draft.tabId, evt.data.items);
          } else if (evt.event === 'critic') {
            setReportCritic(draft.tabId, evt.data);
          } else if (evt.event === 'error') {
            failReportStream(draft.tabId, evt.data.message);
            if (!triggerApiKeyAlertIfMatched({ code: evt.data.code, message: evt.data.message })) {
              pushToast('报告生成中断', 'error', evt.data.message);
            }
          } else if (evt.event === 'done') {
            finishReportStream(draft.tabId, evt.data.artifact_id, evt.data.rel_path);
            replaceTabIdentity(draft.tabId, {
              id: evt.data.artifact_id,
              documentId: evt.data.artifact_id,
              artifactId: evt.data.artifact_id,
              title: evt.data.rel_path.split('/').pop() || `${draft.title}.md`,
              relPath: evt.data.rel_path,
              zone: 'studio',
              fileExt: '.md',
              studioType: 'report',
            });
            void queryClient.invalidateQueries({ queryKey: ['studio-artifacts', notebookId] });
            void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
            void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
            void queryClient.invalidateQueries({ queryKey: ['usage'] });
            pushToast('深度研读报告生成完成', 'success', evt.data.rel_path);
          }
        },
        controller.signal
      );
      flushPendingTokens();
    } catch (err) {
      flushPendingTokens();
      if ((err as { name?: string })?.name === 'AbortError') {
        failReportStream(draft.tabId, '已手动中止报告撰写');
        pushToast('已中止深度报告生成', 'info');
      } else {
        const msg = (err as Error).message || '报告生成失败';
        failReportStream(draft.tabId, msg);
        if (!triggerApiKeyAlertIfMatched(err)) {
          pushToast('报告生成失败', 'error', msg);
        }
      }
    }
  };

  // Derive stage-2 values unconditionally BEFORE any early return so React Hooks
  // execute in the exact same order across Stage 1 (outline) -> Stage 2 (streaming) transitions.
  const isStreaming = draft?.phase === 'streaming';
  const rawMarkdownContent =
    draft && (draft.streamedContent || isStreaming)
      ? draft.streamedContent
      : typeof detailQuery.data?.content === 'string'
        ? detailQuery.data.content
        : '';
  const deferredMarkdownContent = useDeferredValue(rawMarkdownContent);
  const markdownContent = isStreaming ? deferredMarkdownContent : rawMarkdownContent;

  const allCitations: CitationObject[] = useMemo(() => {
    const raw =
      draft && draft.citations.length > 0
        ? draft.citations
        : detailQuery.data?.citations ?? [];
    return raw.map((item) => toFullCitation(item));
  }, [draft, detailQuery.data?.citations]);

  const citations: CitationObject[] = useMemo(() => {
    const seen = new Set<string>();
    const out: CitationObject[] = [];
    for (const full of allCitations) {
      const key = `${full.document_id}::${full.page_no}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(full);
    }
    return out;
  }, [allCitations]);

  const criticReport: CriticReport | null =
    draft?.criticReport ?? detailQuery.data?.critic_report ?? null;

  const title = draft?.title || detailQuery.data?.title || relPath.split('/').pop() || '深度研读报告';

  const headings = useMemo(() => {
    const out: Array<{ level: number; text: string }> = [];
    for (const line of markdownContent.split('\n')) {
      const m = /^(#{1,3})\s+(.+)$/.exec(line.trim());
      if (m) out.push({ level: m[1].length, text: m[2].replace(/\*\*/g, '').trim() });
    }
    return out;
  }, [markdownContent]);

  // --- Stage 1: Outline Review & Edit View ---
  if (draft && draft.phase === 'outline') {
    const updateSection = (idx: number, patch: Partial<ReportOutlineSection>) => {
      const next = draft.sections.map((sec, i) => (i === idx ? { ...sec, ...patch } : sec));
      updateReportOutline(draft.tabId, { sections: next });
    };

    const moveSection = (idx: number, dir: -1 | 1) => {
      const target = idx + dir;
      if (target < 0 || target >= draft.sections.length) return;
      const next = [...draft.sections];
      [next[idx], next[target]] = [next[target], next[idx]];
      updateReportOutline(draft.tabId, { sections: next });
    };

    const removeSection = (idx: number) => {
      updateReportOutline(draft.tabId, {
        sections: draft.sections.filter((_, i) => i !== idx),
      });
    };

    const addSection = () => {
      const nextIdx = draft.sections.length + 1;
      updateReportOutline(draft.tabId, {
        sections: [
          ...draft.sections,
          {
            id: `sec_${Date.now()}`,
            heading: `${nextIdx}、补充专题分析`,
            brief: '补充分析当前勾选来源中的关键证据与对比要点。',
            mapped_source_ids: draft.sourceIds.slice(0, 2),
          },
        ],
      });
    };

    return (
      <div ref={containerRef} className="flex h-full flex-col bg-canvas">
        <div className="flex min-h-10 flex-wrap shrink-0 items-center justify-between gap-2 border-b border-border bg-elevated px-3.5 py-1.5">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="h-4 w-4 shrink-0 text-blue-500" strokeWidth={1.6} aria-hidden="true" />
            <span className="truncate text-xs font-semibold text-foreground">
              深度报告 · 阶段一大纲审阅
            </span>
            <Badge variant="accent">Step 1 / 2</Badge>
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[12px] text-secondary-foreground cursor-pointer">
              <Switch
                checked={draft.strictVerify}
                onCheckedChange={(v) => updateReportOutline(draft.tabId, { strictVerify: v })}
                aria-label="报告严苛核查"
              />
              严苛核查
            </label>
            <Button size="xs" onClick={() => void handleConfirmGenerate()}>
              <Play className="h-3 w-3" aria-hidden="true" />
              确认大纲并开始撰写
            </Button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-3xl space-y-5">
            {draft.error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive-bg p-3 text-xs text-destructive"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{draft.error}</span>
              </div>
            )}

            <div className="rounded-lg border border-border bg-elevated p-4 space-y-2.5 shadow-subtle">
              <label className="block text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">
                报告标题
              </label>
              <Input
                value={draft.title}
                onChange={(e) => updateReportOutline(draft.tabId, { title: e.target.value })}
                className="text-sm font-semibold"
                aria-label="报告标题"
              />
              <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[12px] text-muted-foreground">
                <span>依据来源 ({draft.sourceIds.length})：</span>
                {draft.sourceIds.map((sid) => (
                  <Badge key={sid} variant="neutral" className="font-mono text-[12px]">
                    {sourceNameMap.get(sid) || sid}
                  </Badge>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-foreground">
                  章节大纲与证据映射 ({draft.sections.length} 节)
                </h3>
                <Button size="xs" variant="outline" onClick={addSection}>
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  新增章节
                </Button>
              </div>

              {draft.sections.map((sec, idx) => (
                <div
                  key={sec.id}
                  className="rounded-lg border border-border bg-elevated p-3.5 space-y-2.5 shadow-subtle"
                >
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-accent-soft font-mono text-[12px] font-semibold text-accent tabular-nums">
                      {idx + 1}
                    </span>
                    <Input
                      value={sec.heading}
                      onChange={(e) => updateSection(idx, { heading: e.target.value })}
                      aria-label={`第 ${idx + 1} 节标题`}
                      className="h-7 flex-1 text-xs font-semibold"
                    />
                    <div className="flex items-center gap-0.5 shrink-0">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={idx === 0}
                        onClick={() => moveSection(idx, -1)}
                        aria-label="上移章节"
                      >
                        <ArrowUp className="h-3 w-3" aria-hidden="true" />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={idx === draft.sections.length - 1}
                        onClick={() => moveSection(idx, 1)}
                        aria-label="下移章节"
                      >
                        <ArrowDown className="h-3 w-3" aria-hidden="true" />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={draft.sections.length <= 1}
                        onClick={() => removeSection(idx)}
                        aria-label="删除章节"
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    value={sec.brief}
                    onChange={(e) => updateSection(idx, { brief: e.target.value })}
                    aria-label={`第 ${idx + 1} 节写作要点`}
                    className="w-full resize-none rounded-md border border-border bg-canvas px-2.5 py-1.5 text-xs text-secondary-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />

                  {sec.mapped_source_ids.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 text-[12px] text-muted-foreground">
                      <span>拟引用来源：</span>
                      {sec.mapped_source_ids.map((sid) => (
                        <span
                          key={sid}
                          className="rounded border border-border bg-canvas px-1.5 py-0.5 font-mono text-[12px]"
                        >
                          {sourceNameMap.get(sid) || sid}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // --- Stage 2: Streaming & Persisted Grounded Reader ---
  if (!draft && detailQuery.isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        正在加载深度研读报告...
      </div>
    );
  }

  return (
    <div ref={containerRef} className="flex h-full flex-col bg-canvas">
      {/* Toolbar */}
      <div className="flex min-h-10 flex-wrap shrink-0 items-center justify-between gap-2 border-b border-border bg-elevated px-3 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => setTocToggle(!showToc)}
            title={showToc ? '收起报告大纲' : '展开报告大纲'}
            aria-label={showToc ? '收起报告大纲' : '展开报告大纲'}
            className={cn(showToc && 'bg-accent-soft text-accent')}
          >
            <ListTree className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <FileText className="h-4 w-4 shrink-0 text-blue-500" strokeWidth={1.6} aria-hidden="true" />
          <span className="truncate text-xs font-semibold text-foreground">{title}</span>
          {isStreaming ? (
            <Badge variant="accent">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              流式撰写中
            </Badge>
          ) : (
            <Badge variant="zeroloss" className="tabular-nums">
              {citations.length} 处原文溯源
            </Badge>
          )}
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          {isStreaming ? (
            <Button size="xs" variant="destructive" onClick={abortActiveJob}>
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              停止撰写
            </Button>
          ) : (
            <>
              <Button
                size="xs"
                variant="outline"
                disabled={!activeArtifactId || exportMutation.isPending}
                onClick={() => exportMutation.mutate('docx')}
              >
                {exportMutation.isPending && exportMutation.variables === 'docx' ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3 w-3" aria-hidden="true" />
                )}
                导出 .docx
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={!activeArtifactId || exportMutation.isPending}
                onClick={() => exportMutation.mutate('pdf')}
              >
                {exportMutation.isPending && exportMutation.variables === 'pdf' ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3 w-3" aria-hidden="true" />
                )}
                导出 .pdf
              </Button>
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
            </>
          )}
        </div>
      </div>

      {/* Live Stream Progress Banner */}
      {isStreaming && draft && (
        <div className="flex items-center justify-between gap-3 border-b border-border bg-accent-soft/70 px-4 py-2 text-xs text-accent">
          <div className="flex items-center gap-2 min-w-0">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
            <span className="truncate font-medium">{draft.stageDetail}</span>
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            <div className="h-1.5 w-28 overflow-hidden rounded-full bg-border">
              <div
                className="h-full rounded-full bg-accent transition-all duration-300"
                style={{ width: `${Math.round(draft.progress * 100)}%` }}
              />
            </div>
            <span className="font-mono text-[12px] tabular-nums">
              {Math.round(draft.progress * 100)}%
            </span>
          </div>
        </div>
      )}

      {/* Error / Aborted Banner in Stage 2 */}
      {draft?.phase === 'error' && draft.error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-destructive/30 bg-destructive-bg/70 px-4 py-2 text-xs text-destructive"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate font-medium">{draft.error}</span>
          </div>
          <Button
            size="xs"
            variant="outline"
            onClick={() => returnReportToOutline(draft.tabId)}
          >
            返回大纲重试
          </Button>
        </div>
      )}

      {/* Exported Banner */}
      {exportedPath && (
        <div className="flex items-center justify-between gap-2 border-b border-grounding-zeroloss-border bg-grounding-zeroloss-bg px-4 py-1.5 text-[12.5px] text-grounding-zeroloss">
          <span className="truncate">
            已导出文档：<code className="font-mono">{exportedPath.rel}</code>
          </span>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void openWithDefaultApp(exportedPath.abs)}
            className="text-grounding-zeroloss hover:bg-grounding-zeroloss/10"
          >
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            默认软件打开
          </Button>
        </div>
      )}

      {/* Body: Optional TOC + Paper Reader */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {showToc && headings.length > 0 && (
          <aside className="flex w-44 shrink-0 flex-col border-r border-border bg-sidebar/70 p-3 overflow-y-auto">
            <div className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">
              报告目录
            </div>
            <nav className="space-y-1">
              {headings.map((h, i) => (
                <div
                  key={`${h.text}-${i}`}
                  style={{ paddingLeft: `${(h.level - 1) * 10}px` }}
                  className={cn(
                    'truncate rounded px-1.5 py-1 text-[12.5px] text-secondary-foreground',
                    h.level === 1 && 'font-semibold text-foreground'
                  )}
                  title={h.text}
                >
                  {h.text}
                </div>
              ))}
            </nav>
          </aside>
        )}

        <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <article className="mx-auto max-w-3xl rounded-xl border border-border bg-elevated px-5 py-5 sm:px-8 sm:py-7 shadow-subtle space-y-5">
            {criticReport && (
              <div
                className={cn(
                  'rounded-lg border text-xs',
                  criticReport.passed
                    ? 'border-grounding-zeroloss-border bg-grounding-zeroloss-bg/70 text-grounding-zeroloss'
                    : 'border-warning-border bg-warning-bg/70 text-warning'
                )}
              >
                <button
                  type="button"
                  onClick={() => setCriticOpen((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left font-medium cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {criticReport.passed
                      ? `严苛核查通过 · 依据覆盖率 ${Math.round(criticReport.grounding_score * 100)}%`
                      : criticReport.removed_claims.length > 0
                        ? `严苛核查已修订 ${criticReport.removed_claims.length} 条无依据断言 · 覆盖率 ${Math.round(criticReport.grounding_score * 100)}%`
                        : `严苛核查存疑（建议复核出处） · 覆盖率 ${Math.round(criticReport.grounding_score * 100)}%`}
                  </span>
                  {criticOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
                {criticOpen && (
                  <div className="border-t border-current/15 px-3 py-2 text-[12.5px]">
                    {criticReport.removed_claims.length > 0 ? (
                      <ul className="list-disc pl-4 space-y-1">
                        {criticReport.removed_claims.map((claim, idx) => (
                          <li key={idx}>{claim}</li>
                        ))}
                      </ul>
                    ) : (
                      <span>全部报告论断均已通过原文蕴含校验，未发现越界推测。</span>
                    )}
                  </div>
                )}
              </div>
            )}

            {markdownContent ? (
              <GroundedMarkdown content={markdownContent} citations={allCitations} />
            ) : (
              <div className="py-12 text-center text-xs text-muted-foreground">
                正在等待报告流式输出...
              </div>
            )}

            {/* References Footer */}
            {citations.length > 0 && (
              <section className="border-t border-border pt-4 space-y-2.5">
                <div className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">
                  参考出处与原文定位（点击直达 PDF / Office 原文）
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {citations.map((c) => (
                    <StudioCitationChip key={`${c.index}-${c.anchor_code}`} citation={c} />
                  ))}
                </div>
              </section>
            )}
          </article>
        </div>
      </div>
    </div>
  );
}
