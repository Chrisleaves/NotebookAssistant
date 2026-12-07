import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  BookmarkPlus,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  Database,
  Loader2,
  MessageSquarePlus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import {
  createChatSession,
  deleteChatSession,
  fetchSessionMessages,
  listChatSessions,
  saveMessageAsNote,
  streamChatMessage,
} from '@/api/endpoints/chat';
import { fetchNotebookTree, syncNotebookEmbeddings } from '@/api/endpoints/tree';
import { ApiError, type ChatMessage, type CitationObject, type CriticReport } from '@/api/types';
import { useAppStore } from '@/stores/useAppStore';
import { useChatStore } from '@/stores/useChatStore';
import { useScopeStore } from '@/stores/useScopeStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { GroundedMarkdown } from '@/views/Workbench/RightAgentPane/GroundedMarkdown';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/controls';
import { pushToast } from '@/components/ui/toast';
import { cn, formatTokenCount } from '@/lib/utils';

interface AskTabProps {
  notebookId: string;
}

function ReasoningBlock({ text, defaultOpen = false }: { text: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  if (!text.trim()) return null;
  return (
    <div className="mb-2 rounded-md border border-border bg-canvas/80 text-[11.5px]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left font-medium text-secondary-foreground hover:text-foreground cursor-pointer"
      >
        <Brain className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.6} aria-hidden="true" />
        <span className="flex-1">推理与溯源思考过程</span>
        {open ? (
          <ChevronDown className="h-3 w-3" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3 w-3" aria-hidden="true" />
        )}
      </button>
      {open && (
        <div className="border-t border-border px-2.5 py-2 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-muted-foreground">
          {text}
        </div>
      )}
    </div>
  );
}

function CriticAuditCard({ report }: { report: CriticReport }) {
  const hasRevisions = report.revised || report.removed_claims.length > 0;
  const [open, setOpen] = useState(hasRevisions);
  const scorePct = Math.round(Math.max(0, Math.min(1, report.grounding_score)) * 100);

  return (
    <div
      data-testid="critic-audit-card"
      className={cn(
        'mt-2.5 overflow-hidden rounded-md border text-[11px]',
        report.passed && !hasRevisions
          ? 'border-grounding-zeroloss-border bg-grounding-zeroloss-bg/80 text-grounding-zeroloss'
          : 'border-warning-border bg-warning-bg/80 text-warning'
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left cursor-pointer hover:opacity-90"
      >
        <span className="flex items-center gap-1.5 min-w-0 font-medium">
          {report.passed && !hasRevisions ? (
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">
            {report.passed && !hasRevisions
              ? '严苛核查通过'
              : report.removed_claims.length > 0
                ? `已修订 ${report.removed_claims.length} 条无依据断言`
                : '严苛核查存疑（建议复核出处）'}
          </span>
        </span>

        <span className="flex items-center gap-2 shrink-0">
          <span className="hidden sm:inline-flex items-center gap-1.5">
            <span className="h-1.5 w-12 overflow-hidden rounded-full bg-black/10 dark:bg-white/15">
              <span
                className="block h-full rounded-full bg-current"
                style={{ width: `${scorePct}%` }}
              />
            </span>
          </span>
          <span className="rounded bg-current/10 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums">
            {scorePct}%
          </span>
          {open ? (
            <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
          )}
        </span>
      </button>

      {open && (
        <div className="border-t border-current/15 bg-elevated/85 px-2.5 py-2 text-[11px] text-secondary-foreground space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px]">
            <span>
              核验结果：
              <strong className="text-foreground">{report.passed ? '通过' : '触发修订'}</strong>
            </span>
            <span>
              依据得分：
              <strong className="font-mono text-foreground tabular-nums">{scorePct}%</strong>
            </span>
            <span>
              自动修订：
              <strong className="text-foreground">{report.revised ? '是' : '否'}</strong>
            </span>
          </div>

          {report.removed_claims.length > 0 ? (
            <div className="space-y-1">
              <div className="font-medium text-warning">
                已剔除 / 修正的无依据断言（{report.removed_claims.length}）：
              </div>
              <ul className="list-disc pl-4 space-y-1 text-foreground/85">
                {report.removed_claims.map((claim, idx) => (
                  <li key={idx} className="leading-snug">
                    {claim}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-[10.5px] text-muted-foreground">
              全部事实断言均已对照勾选原文完成蕴含校验，未发现编造或越界推断。
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function CitationFooterChips({
  citations,
  onJump,
}: {
  citations: CitationObject[];
  onJump: (c: CitationObject) => void;
}) {
  if (citations.length === 0) return null;
  return (
    <div className="mt-2.5 flex flex-wrap gap-1 border-t border-border/70 pt-2">
      {citations.map((c) => (
        <button
          key={`${c.index}-${c.unit_id}`}
          type="button"
          onClick={() => onJump(c)}
          title={`${c.document_name} · P.${c.page_no} · ${c.heading_path}`}
          className="inline-flex max-w-full items-center gap-1 rounded border border-border bg-canvas px-1.5 py-0.5 text-[10.5px] text-secondary-foreground hover:border-accent/50 hover:text-accent transition-colors cursor-pointer"
        >
          <span className="font-mono font-semibold text-accent">[{c.index}]</span>
          <span className="max-w-[140px] truncate">{c.document_name}</span>
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
            P.{c.page_no}
          </span>
          <Crosshair className="h-2.5 w-2.5 shrink-0 opacity-65" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

export function AskTab({ notebookId }: AskTabProps) {
  const queryClient = useQueryClient();
  const { openModelSettings } = useAppStore();
  const { selectedSourceIds, totalTokens, recommendedMode } = useScopeStore();
  const { jumpToCitation, openDocumentTab } = useWorkbenchStore();
  const {
    activeSessionId,
    setActiveSession,
    strictVerify,
    setStrictVerify,
    isStreaming,
    streamStage,
    streamingDraft,
    streamError,
    beginStream,
    applySseEvent,
    endStream,
    abortStream,
    setStreamError,
  } = useChatStore();

  const [input, setInput] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const sessionsQuery = useQuery({
    queryKey: ['sessions', notebookId],
    queryFn: () => listChatSessions(notebookId),
  });

  const treeMetaQuery = useQuery({
    queryKey: ['tree', notebookId],
    queryFn: () => fetchNotebookTree(notebookId),
  });

  const embeddingStatus = treeMetaQuery.data?.embedding_status;

  const syncEmbeddingsMutation = useMutation({
    mutationFn: () => syncNotebookEmbeddings(notebookId, { force: false }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      void queryClient.invalidateQueries({ queryKey: ['notebook', notebookId] });
      void queryClient.invalidateQueries({ queryKey: ['usage'] });
      pushToast(
        '混合向量索引已同步',
        'success',
        `${res.model_id} · 已覆盖 ${res.embedded_units}/${res.total_units} 单元（新增 ${res.newly_embedded}）`
      );
    },
    onError: (err: Error) => pushToast('同步向量索引失败', 'error', err.message),
  });

  const sessions = sessionsQuery.data?.items ?? [];

  // Auto-select first session
  useEffect(() => {
    if (!activeSessionId && sessions.length > 0) {
      setActiveSession(sessions[0].id);
    } else if (activeSessionId && sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSession(sessions[0].id);
    }
  }, [activeSessionId, sessions, setActiveSession]);

  const messagesQuery = useQuery({
    queryKey: ['messages', notebookId, activeSessionId],
    queryFn: () => fetchSessionMessages(notebookId, activeSessionId!),
    enabled: Boolean(activeSessionId),
  });

  const messages = messagesQuery.data?.items ?? [];

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages.length, streamingDraft?.content, streamStage?.detail]);

  const createSessionMutation = useMutation({
    mutationFn: () => createChatSession(notebookId, '新对话'),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['sessions', notebookId] });
      setActiveSession(created.id);
    },
  });

  const deleteSessionMutation = useMutation({
    mutationFn: (sid: string) => deleteChatSession(notebookId, sid),
    onSuccess: () => {
      setActiveSession(null);
      void queryClient.invalidateQueries({ queryKey: ['sessions', notebookId] });
    },
  });

  const handleSend = async (overrideQuery?: string) => {
    const text = (overrideQuery ?? input).trim();
    if (!text || isStreaming) return;

    let sessionId = activeSessionId;
    if (!sessionId) {
      const created = await createChatSession(notebookId, text.slice(0, 18));
      sessionId = created.id;
      setActiveSession(created.id);
      await queryClient.invalidateQueries({ queryKey: ['sessions', notebookId] });
    }

    if (!overrideQuery) setInput('');

    // Optimistic append user message in cache
    const tempUserMsg: ChatMessage = {
      id: `temp_u_${Date.now()}`,
      session_id: sessionId,
      role: 'user',
      content: text,
      scoped_source_ids: selectedSourceIds,
      citations: [],
      created_at: new Date().toISOString(),
    };
    queryClient.setQueryData<{ items: ChatMessage[] }>(
      ['messages', notebookId, sessionId],
      (prev) => ({ items: [...(prev?.items ?? []), tempUserMsg] })
    );

    const controller = new AbortController();
    beginStream(controller);

    let hadStreamError = false;
    try {
      await streamChatMessage(
        notebookId,
        sessionId,
        {
          query: text,
          source_ids: selectedSourceIds,
          strict_verify: strictVerify,
          model_override: null,
        },
        (evt) => {
          if (evt.event === 'error') {
            hadStreamError = true;
          }
          applySseEvent(evt);
        },
        controller.signal
      );
      await queryClient.invalidateQueries({ queryKey: ['messages', notebookId, sessionId] });
      await queryClient.invalidateQueries({ queryKey: ['sessions', notebookId] });
      await queryClient.invalidateQueries({ queryKey: ['usage'] });
      if (hadStreamError) {
        // 仅在尚未输出任何正文/思考链时清空空草稿；已有部分输出则保留展示 (01-API-CONTRACT §3.4)
        const draft = useChatStore.getState().streamingDraft;
        if (!draft || (!draft.content && !draft.reasoning_content)) {
          endStream();
        }
      } else {
        endStream();
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        pushToast('已中止本次流式生成', 'info');
        endStream();
        void queryClient.invalidateQueries({ queryKey: ['messages', notebookId, sessionId] });
        return;
      }
      if (err instanceof ApiError) {
        setStreamError({
          code: err.code,
          message: err.message,
          retryable: err.retryable,
        });
      } else {
        setStreamError({
          code: 'INTERNAL_ERROR',
          message: (err as Error).message || '流式对话异常中断',
          retryable: true,
        });
      }
    }
  };

  const handleSaveAsNote = async (msg: ChatMessage) => {
    setSavingId(msg.id);
    try {
      const res = await saveMessageAsNote(notebookId, msg.id, {});
      await queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      await queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      openDocumentTab({
        documentId: res.document_id,
        title: res.rel_path.split('/').pop() || '研读笔记.md',
        zone: 'notes',
        fileExt: '.md',
        relPath: res.rel_path,
      });
      pushToast('已存为 Obsidian Markdown 笔记并附带出处脚注', 'success', res.rel_path);
    } catch (err) {
      pushToast('存为笔记失败', 'error', (err as Error).message);
    } finally {
      setSavingId(null);
    }
  };

  const handleCopy = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      pushToast('复制失败，请手动选中复制', 'warning');
    }
  };

  const renderAssistantBubble = (
    msg: {
      id: string;
      content: string;
      reasoning_content?: string | null;
      grounding_mode?: 'zero_loss' | 'tree_hybrid' | null;
      citations: CitationObject[];
      critic_report?: ChatMessage['critic_report'];
      model_id?: string | null;
    },
    streaming = false
  ) => {
    const isRefusal =
      msg.model_id === 'strict_refusal' ||
      msg.content.includes('依据不足') ||
      msg.content.includes('已拒答') ||
      msg.content.includes('未提及相关内容') ||
      msg.content.includes('无法基于资料作答');

    return (
      <div
        key={msg.id}
        className={cn(
          'rounded-lg border p-3 text-xs shadow-subtle',
          isRefusal
            ? 'border-warning-border bg-warning-bg/50'
            : 'border-border bg-elevated'
        )}
      >
        {/* Top Meta Bar */}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            {isRefusal ? (
              <Badge variant="warning">
                <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                严格防幻觉拒答
              </Badge>
            ) : msg.grounding_mode === 'tree_hybrid' ? (
              <Badge variant="hybrid">
                {embeddingStatus?.enabled ? '目录树 + 向量 RRF' : '目录树 + FTS5'}
              </Badge>
            ) : (
              <Badge variant="zeroloss">全量直注溯源</Badge>
            )}
            {msg.model_id && (
              <span className="font-mono text-[10.5px] text-muted-foreground">{msg.model_id}</span>
            )}
          </div>
          {streaming && (
            <span className="inline-flex items-center gap-1 text-[10.5px] text-accent">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              生成中
            </span>
          )}
        </div>

        {/* Live Stage Indicator */}
        {streaming && streamStage && (
          <div className="mb-2 flex items-center gap-1.5 rounded bg-accent-soft px-2 py-1 text-[11px] text-accent">
            <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
            <span className="truncate">{streamStage.detail}</span>
          </div>
        )}

        {/* Collapsible Reasoning Chain */}
        {msg.reasoning_content && (
          <ReasoningBlock text={msg.reasoning_content} defaultOpen={streaming} />
        )}

        {/* Grounded Answer Body */}
        {msg.content && <GroundedMarkdown content={msg.content} citations={msg.citations} />}

        {/* Citation Reference Chips */}
        <CitationFooterChips citations={msg.citations} onJump={jumpToCitation} />

        {/* Critic Verification Collapsible Audit Card (event: critic) */}
        {msg.critic_report && <CriticAuditCard report={msg.critic_report} />}

        {/* Message Footer Actions */}
        {!streaming && (
          <div className="mt-2.5 flex items-center justify-end gap-1 border-t border-border/60 pt-2">
            <Button
              size="xs"
              variant="ghost"
              onClick={() => void handleCopy(msg as ChatMessage)}
            >
              {copiedId === msg.id ? (
                <Check className="h-3 w-3 text-grounding-zeroloss" aria-hidden="true" />
              ) : (
                <Copy className="h-3 w-3" aria-hidden="true" />
              )}
              {copiedId === msg.id ? '已复制' : '复制'}
            </Button>
            {!isRefusal && (
              <Button
                size="xs"
                variant="outline"
                disabled={savingId === msg.id}
                onClick={() => void handleSaveAsNote(msg as ChatMessage)}
              >
                {savingId === msg.id ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
                )}
                存为笔记
              </Button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col">
      {/* Session Selector Header */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-1.5 border-b border-border px-2.5">
        <select
          aria-label="切换对话会话"
          value={activeSessionId || ''}
          onChange={(e) => setActiveSession(e.target.value)}
          className="h-7 min-w-0 flex-1 rounded border border-border bg-elevated px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>

        <Button
          variant="ghost"
          size="icon-sm"
          title="新建对话"
          aria-label="新建对话"
          onClick={() => createSessionMutation.mutate()}
        >
          <MessageSquarePlus className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
        </Button>

        {activeSessionId && sessions.length > 1 && (
          <Button
            variant="ghost"
            size="icon-sm"
            title="删除当前会话"
            aria-label="删除当前会话"
            onClick={() => deleteSessionMutation.mutate(activeSessionId)}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          </Button>
        )}
      </div>

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {messages.length === 0 && !streamingDraft && (
          <div className="rounded-lg border border-dashed border-border bg-elevated/60 p-4 text-center space-y-2.5">
            <ShieldCheck className="mx-auto h-6 w-6 text-grounding-zeroloss" strokeWidth={1.5} aria-hidden="true" />
            <div className="text-xs font-semibold text-foreground">
              严格基于左侧勾选来源回答
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              所有核心断言都会绑定原文锚点编号，点击即可在中栏精准跳页高亮；若问题超出资料范围将自动拒答。
            </p>
            <div className="flex flex-wrap justify-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={() =>
                  void handleSend('请结合勾选文档，总结高可用核心指标、切流时效和预算对比。')
                }
                className="rounded-md border border-border bg-elevated px-2.5 py-1 text-[11px] text-foreground hover:border-accent hover:text-accent transition-colors cursor-pointer"
              >
                总结核心指标与出处
              </button>
              <button
                type="button"
                onClick={() => void handleSend('明天上海的天气和比特币价格是多少？')}
                className="rounded-md border border-warning-border bg-warning-bg px-2.5 py-1 text-[11px] text-warning hover:opacity-85 transition-opacity cursor-pointer"
              >
                测试文档外严格拒答
              </button>
            </div>
          </div>
        )}

        {messages.map((msg) =>
          msg.role === 'user' ? (
            <div key={msg.id} className="flex justify-end">
              <div className="max-w-[88%] rounded-lg bg-accent px-3 py-2 text-xs leading-relaxed text-accent-foreground shadow-subtle">
                {msg.content}
              </div>
            </div>
          ) : (
            renderAssistantBubble(msg, false)
          )
        )}

        {streamingDraft && renderAssistantBubble(streamingDraft, true)}

        {streamError && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive-bg p-3 text-xs text-destructive space-y-2"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold">请求中断 ({streamError.code})</div>
                <p className="mt-0.5 text-[11.5px] opacity-90">{streamError.message}</p>
              </div>
            </div>
            {(streamError.code === 'PROVIDER_NOT_CONFIGURED' ||
              streamError.code === 'PROVIDER_AUTH_FAILED') && (
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  openModelSettings(streamError.message.includes('槽位') ? 'slots' : 'models')
                }
              >
                前往大模型设置
              </Button>
            )}
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Fixed Grounding Telemetry Bar + Prompt Composer (04-FRONTEND §2.3) */}
      <div className="shrink-0 border-t border-border bg-elevated p-2.5 space-y-2">
        {/* Transparent Grounding Status Strip */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-md border border-border bg-canvas px-2.5 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="whitespace-nowrap text-secondary-foreground tabular-nums">
              已勾选 <strong className="text-foreground">{selectedSourceIds.length}</strong> 份来源 · 约{' '}
              <strong className="font-mono text-foreground">{formatTokenCount(totalTokens)}</strong> tokens
            </span>
            <Badge
              variant={recommendedMode === 'zero_loss' ? 'zeroloss' : 'hybrid'}
              className="py-0 text-[10px] whitespace-nowrap"
            >
              {recommendedMode === 'zero_loss'
                ? '全量原文直注 (低幻觉最优)'
                : embeddingStatus?.enabled
                  ? '目录树 + 向量 RRF'
                  : '目录树 + 全文检索'}
            </Badge>
            {embeddingStatus?.enabled && (
              <button
                type="button"
                data-testid="ask-embedding-sync-chip"
                disabled={syncEmbeddingsMutation.isPending}
                onClick={() => syncEmbeddingsMutation.mutate()}
                title={`已启用云端语义向量 (${embeddingStatus.model_id})：${embeddingStatus.embedded_units}/${embeddingStatus.total_units} 单元，点击补建当前本向量索引`}
                className="inline-flex items-center gap-1 rounded border border-grounding-zeroloss-border bg-grounding-zeroloss-bg px-1.5 py-0 text-[10px] font-medium text-grounding-zeroloss hover:opacity-85 transition-opacity cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                {syncEmbeddingsMutation.isPending ? (
                  <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Database className="h-2.5 w-2.5" aria-hidden="true" />
                )}
                <span>
                  混合语义 {Math.round(embeddingStatus.coverage * 100)}%
                </span>
              </button>
            )}
          </div>

          <label className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium text-secondary-foreground cursor-pointer">
            <Switch
              checked={strictVerify}
              onCheckedChange={setStrictVerify}
              aria-label="严苛核查模式"
            />
            严苛核查
          </label>
        </div>

        {/* Input Box */}
        <div className="relative rounded-md border border-border bg-canvas focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
          <textarea
            rows={3}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              selectedSourceIds.length === 0
                ? '请先在左栏勾选至少一份来源文档（可直接提问测试严格拒答）...'
                : '基于已勾选来源提问... (Enter 发送 / Shift+Enter 换行)'
            }
            className="w-full resize-none bg-transparent px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground outline-none"
          />

          <div className="flex items-center justify-between border-t border-border/70 px-2 py-1.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => void handleSend('明天北京的天气预报和股市收盘价是多少？')}
                className="rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
                title="一键发送文档外问题验证严格防幻觉拒答"
              >
                测试拒答
              </button>
            </div>

            {isStreaming ? (
              <Button size="xs" variant="destructive" onClick={abortStream}>
                <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                停止生成
              </Button>
            ) : (
              <Button
                size="xs"
                disabled={!input.trim()}
                onClick={() => void handleSend()}
              >
                <Send className="h-3 w-3" aria-hidden="true" />
                发送
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
