import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import {
  AlertCircle,
  BookmarkPlus,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  MessageSquarePlus,
  ShieldAlert,
  ShieldCheck,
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
import { ApiError, type ChatMessage, type ChatSession, type CitationObject, type CriticReport } from '@/api/types';
import { useAppStore } from '@/stores/useAppStore';
import { useChatStore } from '@/stores/useChatStore';
import { useScopeStore } from '@/stores/useScopeStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { ChatComposer, type ChatSendOptions } from '@/views/Workbench/RightAgentPane/ChatComposer';
import { GroundedMarkdown } from '@/views/Workbench/RightAgentPane/GroundedMarkdown';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { pushToast } from '@/components/ui/toast';
import { ensureModelConfigured, triggerApiKeyAlertIfMatched } from '@/lib/modelGuard';
import { cn } from '@/lib/utils';

interface AskTabProps {
  notebookId: string;
}

export function dedupeCitationsByPage(citations: CitationObject[]): CitationObject[] {
  const seen = new Set<string>();
  const out: CitationObject[] = [];
  for (const c of citations) {
    const key = `${c.document_id}::${c.page_no}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

const ReasoningBlock = React.memo(function ReasoningBlock({
  text,
  defaultOpen = false,
}: {
  text: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (!text.trim()) return null;
  return (
    <div className="mb-3 rounded-xl border border-border bg-canvas/85 text-[13px]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-secondary-foreground hover:text-foreground cursor-pointer"
      >
        <Brain className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.65} aria-hidden="true" />
        <span className="flex-1">推理与溯源思考过程</span>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>
      {open && (
        <div className="border-t border-border px-3 py-2.5 whitespace-pre-wrap font-mono text-[12.5px] leading-relaxed text-muted-foreground">
          {text}
        </div>
      )}
    </div>
  );
});

const CriticAuditCard = React.memo(function CriticAuditCard({
  report,
}: {
  report: CriticReport;
}) {
  const hasRevisions = report.revised || report.removed_claims.length > 0;
  const [open, setOpen] = useState(hasRevisions);
  const scorePct = Math.round(Math.max(0, Math.min(1, report.grounding_score)) * 100);

  return (
    <div
      data-testid="critic-audit-card"
      className={cn(
        'mt-3 overflow-hidden rounded-xl border text-[12.5px]',
        report.passed && !hasRevisions
          ? 'border-grounding-zeroloss-border bg-grounding-zeroloss-bg/85 text-grounding-zeroloss'
          : 'border-warning-border bg-warning-bg/85 text-warning'
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left cursor-pointer hover:opacity-90"
      >
        <span className="flex items-center gap-1.5 min-w-0 font-medium">
          {report.passed && !hasRevisions ? (
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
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
          <span className="rounded bg-current/10 px-1.5 py-0.5 font-mono text-[12px] font-semibold tabular-nums">
            {scorePct}%
          </span>
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
        </span>
      </button>

      {open && (
        <div className="border-t border-current/15 bg-elevated/90 px-3 py-2.5 text-[12.5px] text-secondary-foreground space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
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
            <p className="text-[12px] text-muted-foreground">
              全部事实断言均已对照勾选原文完成蕴含校验，未发现编造或越界推断。
            </p>
          )}
        </div>
      )}
    </div>
  );
});

const CitationFooterChips = React.memo(function CitationFooterChips({
  citations,
  onJump,
}: {
  citations: CitationObject[];
  onJump: (c: CitationObject) => void;
}) {
  const uniqueCitations = useMemo(() => dedupeCitationsByPage(citations), [citations]);
  if (uniqueCitations.length === 0) return null;

  return (
    <div
      data-testid="citation-footer-chips"
      className="mt-3 flex flex-wrap gap-1.5 border-t border-border/75 pt-2.5"
    >
      {uniqueCitations.map((c) => (
        <button
          key={`${c.document_id}-${c.page_no}`}
          type="button"
          onClick={() => onJump(c)}
          title={`${c.document_name} · 第 ${c.page_no} 页${c.heading_path ? ` · ${c.heading_path}` : ''}`}
          className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-canvas px-2.5 py-1 text-[12px] text-secondary-foreground hover:border-accent/55 hover:bg-accent-soft/60 hover:text-accent transition-colors cursor-pointer"
        >
          <span className="font-mono font-semibold text-accent tabular-nums">[{c.index}]</span>
          <span className="max-w-[165px] truncate">{c.document_name}</span>
          <span className="shrink-0 text-muted-foreground">·</span>
          <span className="shrink-0 font-mono text-[12px] text-foreground/80 tabular-nums">
            第 {c.page_no} 页
          </span>
          <BookOpen className="h-3 w-3 shrink-0 opacity-65" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
});

const UserMessageBubble = React.memo(function UserMessageBubble({
  content,
}: {
  content: string;
}) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-accent px-4 py-2.5 text-[15px] leading-[1.7] text-accent-foreground shadow-subtle">
        {content}
      </div>
    </div>
  );
});

interface AssistantMessageShape {
  id: string;
  content: string;
  reasoning_content?: string | null;
  grounding_mode?: 'zero_loss' | 'tree_hybrid' | null;
  citations: CitationObject[];
  critic_report?: ChatMessage['critic_report'];
  model_id?: string | null;
}

interface AssistantMessageBubbleProps {
  msg: AssistantMessageShape;
  streaming?: boolean;
  streamStageDetail?: string | null;
  embeddingEnabled: boolean;
  isCopied: boolean;
  isSaving: boolean;
  onJump: (c: CitationObject) => void;
  onCopy: (msg: ChatMessage) => void;
  onSaveAsNote: (msg: ChatMessage) => void;
}

const AssistantMessageBubble = React.memo(function AssistantMessageBubble({
  msg,
  streaming = false,
  streamStageDetail = null,
  embeddingEnabled,
  isCopied,
  isSaving,
  onJump,
  onCopy,
  onSaveAsNote,
}: AssistantMessageBubbleProps) {
  const isRefusal =
    msg.model_id === 'strict_refusal' ||
    msg.content.includes('依据不足') ||
    msg.content.includes('已拒答') ||
    msg.content.includes('未提及相关内容') ||
    msg.content.includes('无法基于资料作答');

  return (
    <div
      className={cn(
        'rounded-2xl border p-4 shadow-subtle',
        isRefusal ? 'border-warning-border bg-warning-bg/55' : 'border-border bg-elevated'
      )}
    >
      {/* Top Meta Bar */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {isRefusal ? (
            <Badge variant="warning">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              严格防幻觉拒答
            </Badge>
          ) : msg.grounding_mode === 'tree_hybrid' ? (
            <Badge variant="hybrid">
              {embeddingEnabled ? '目录树 + 向量 RRF' : '目录树 + FTS5'}
            </Badge>
          ) : (
            <Badge variant="zeroloss">全量直注溯源</Badge>
          )}
          {msg.model_id && (
            <span className="font-mono text-[12px] text-muted-foreground">{msg.model_id}</span>
          )}
        </div>
        {streaming && (
          <span className="inline-flex items-center gap-1.5 text-[12px] text-accent">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            生成中
          </span>
        )}
      </div>

      {/* Live Stage Indicator */}
      {streaming && streamStageDetail && (
        <div className="mb-2.5 flex items-center gap-2 rounded-lg bg-accent-soft px-3 py-1.5 text-[12.5px] text-accent">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          <span className="truncate">{streamStageDetail}</span>
        </div>
      )}

      {/* Collapsible Reasoning Chain */}
      {msg.reasoning_content && (
        <ReasoningBlock text={msg.reasoning_content} defaultOpen={streaming} />
      )}

      {/* Grounded Answer Body */}
      {msg.content && <GroundedMarkdown content={msg.content} citations={msg.citations} />}

      {/* Deduplicated Page-Level Citation Reference Chips */}
      <CitationFooterChips citations={msg.citations} onJump={onJump} />

      {/* Critic Verification Collapsible Audit Card */}
      {msg.critic_report && <CriticAuditCard report={msg.critic_report} />}

      {/* Message Footer Actions */}
      {!streaming && (
        <div className="mt-3 flex items-center justify-end gap-1.5 border-t border-border/65 pt-2.5">
          <Button size="xs" variant="ghost" onClick={() => onCopy(msg as ChatMessage)}>
            {isCopied ? (
              <Check className="h-3.5 w-3.5 text-grounding-zeroloss" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {isCopied ? '已复制' : '复制'}
          </Button>
          {!isRefusal && (
            <Button
              size="xs"
              variant="outline"
              disabled={isSaving}
              onClick={() => onSaveAsNote(msg as ChatMessage)}
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              存为笔记
            </Button>
          )}
        </div>
      )}
    </div>
  );
});

const MessageList = React.memo(function MessageList({
  messages,
  embeddingEnabled,
  copiedId,
  savingId,
  onJump,
  onCopy,
  onSaveAsNote,
}: {
  messages: ChatMessage[];
  embeddingEnabled: boolean;
  copiedId: string | null;
  savingId: string | null;
  onJump: (c: CitationObject) => void;
  onCopy: (msg: ChatMessage) => void;
  onSaveAsNote: (msg: ChatMessage) => void;
}) {
  return (
    <>
      {messages.map((msg) =>
        msg.role === 'user' ? (
          <UserMessageBubble key={msg.id} content={msg.content} />
        ) : (
          <AssistantMessageBubble
            key={msg.id}
            msg={msg}
            embeddingEnabled={embeddingEnabled}
            isCopied={copiedId === msg.id}
            isSaving={savingId === msg.id}
            onJump={onJump}
            onCopy={onCopy}
            onSaveAsNote={onSaveAsNote}
          />
        )
      )}
    </>
  );
});

const EMPTY_SESSIONS: ChatSession[] = [];
const EMPTY_MESSAGES: ChatMessage[] = [];

const StreamingDraftSection = React.memo(function StreamingDraftSection({
  embeddingEnabled,
  onJump,
  onCopy,
  onSaveAsNote,
  bottomRef,
}: {
  embeddingEnabled: boolean;
  onJump: (c: CitationObject) => void;
  onCopy: (msg: ChatMessage) => void;
  onSaveAsNote: (msg: ChatMessage) => void;
  bottomRef: React.RefObject<HTMLDivElement | null>;
}) {
  const { streamingDraft, streamStage } = useChatStore(
    useShallow((s) => ({
      streamingDraft: s.streamingDraft,
      streamStage: s.streamStage,
    }))
  );

  useEffect(() => {
    if (!streamingDraft && !streamStage) return;
    if (typeof requestAnimationFrame !== 'function') {
      bottomRef.current?.scrollIntoView?.({ behavior: 'auto' });
      return;
    }
    const rafId = requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView?.({ behavior: 'auto' });
    });
    return () => cancelAnimationFrame(rafId);
  }, [
    streamingDraft,
    streamingDraft?.content,
    streamingDraft?.reasoning_content,
    streamStage,
    streamStage?.detail,
    bottomRef,
  ]);

  if (!streamingDraft) return null;
  return (
    <AssistantMessageBubble
      msg={streamingDraft}
      streaming
      streamStageDetail={streamStage?.detail ?? null}
      embeddingEnabled={embeddingEnabled}
      isCopied={false}
      isSaving={false}
      onJump={onJump}
      onCopy={onCopy}
      onSaveAsNote={onSaveAsNote}
    />
  );
});

export function AskTab({ notebookId }: AskTabProps) {
  const queryClient = useQueryClient();
  const openModelSettings = useAppStore.getState().openModelSettings;
  const { selectedSourceIds, totalTokens, recommendedMode } = useScopeStore(
    useShallow((s) => ({
      selectedSourceIds: s.selectedSourceIds,
      totalTokens: s.totalTokens,
      recommendedMode: s.recommendedMode,
    }))
  );
  const { jumpToCitation, openDocumentTab } = useWorkbenchStore.getState();
  const { activeSessionId, strictVerify, isStreaming, hasStreamingDraft, streamError } = useChatStore(
    useShallow((s) => ({
      activeSessionId: s.activeSessionId,
      strictVerify: s.strictVerify,
      isStreaming: s.isStreaming,
      hasStreamingDraft: Boolean(s.streamingDraft),
      streamError: s.streamError,
    }))
  );
  const {
    setActiveSession,
    setStrictVerify,
    beginStream,
    applySseEvent,
    endStream,
    abortStream,
    setStreamError,
  } = useChatStore.getState();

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
  const embeddingEnabled = Boolean(embeddingStatus?.enabled);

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

  const sessions = sessionsQuery.data?.items ?? EMPTY_SESSIONS;

  // Auto-select first session
  useEffect(() => {
    if (!activeSessionId && sessions.length > 0) {
      setActiveSession(sessions[0].id);
    } else if (
      activeSessionId &&
      sessions.length > 0 &&
      !sessions.some((s) => s.id === activeSessionId)
    ) {
      setActiveSession(sessions[0].id);
    }
  }, [activeSessionId, sessions, setActiveSession]);

  const messagesQuery = useQuery({
    queryKey: ['messages', notebookId, activeSessionId],
    queryFn: () => fetchSessionMessages(notebookId, activeSessionId!),
    enabled: Boolean(activeSessionId),
  });

  const messages = messagesQuery.data?.items ?? EMPTY_MESSAGES;

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages.length]);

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

  const handleSend = useCallback(
    async (rawText: string, options?: ChatSendOptions): Promise<boolean> => {
      const text = rawText.trim();
      if (!text || useChatStore.getState().isStreaming) return false;

      // Preflight API Key check BEFORE creating a session or appending an optimistic message
      const modelReady = await ensureModelConfigured(queryClient, 'chat');
      if (!modelReady) {
        return false;
      }

      // Guard against concurrent stream start during async preflight
      if (useChatStore.getState().isStreaming) return false;

      const scopedIds = useScopeStore.getState().selectedSourceIds;
      const useStrict = useChatStore.getState().strictVerify;

      let sessionId = useChatStore.getState().activeSessionId;
      if (!sessionId) {
        try {
          const created = await createChatSession(notebookId, text.slice(0, 18));
          sessionId = created.id;
          setActiveSession(created.id);
          await queryClient.invalidateQueries({ queryKey: ['sessions', notebookId] });
        } catch (err) {
          if (!triggerApiKeyAlertIfMatched(err)) {
            pushToast('创建会话失败', 'error', (err as Error).message);
          }
          return false;
        }
      }

      if (useChatStore.getState().isStreaming) return false;

      // Optimistic append user message in cache
      const tempUserMsg: ChatMessage = {
        id: `temp_u_${Date.now()}`,
        session_id: sessionId,
        role: 'user',
        content: text,
        scoped_source_ids: scopedIds,
        citations: [],
        created_at: new Date().toISOString(),
      };
      queryClient.setQueryData<{ items: ChatMessage[] }>(
        ['messages', notebookId, sessionId],
        (prev) => ({ items: [...(prev?.items ?? []), tempUserMsg] })
      );

      const controller = new AbortController();
      beginStream(controller);
      // Clear composer draft synchronously the moment the message is accepted and streaming begins
      options?.onAccepted?.();

      let hadStreamError = false;
      let pendingToken = '';
      let pendingReasoning = '';
      let rafId: number | null = null;

      const flushPendingDeltas = () => {
        if (rafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (pendingToken || pendingReasoning) {
          const tokenBatch = pendingToken;
          const reasoningBatch = pendingReasoning;
          pendingToken = '';
          pendingReasoning = '';
          useChatStore.getState().appendStreamDeltas(tokenBatch, reasoningBatch);
        }
      };

      const scheduleFlush = () => {
        if (typeof requestAnimationFrame !== 'function') {
          flushPendingDeltas();
          return;
        }
        if (rafId !== null) return;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          flushPendingDeltas();
        });
      };

      try {
        await streamChatMessage(
          notebookId,
          sessionId,
          {
            query: text,
            source_ids: scopedIds,
            strict_verify: useStrict,
            model_override: null,
          },
          (evt) => {
            if (evt.event === 'token') {
              pendingToken += evt.data.delta;
              scheduleFlush();
              return;
            }
            if (evt.event === 'reasoning') {
              pendingReasoning += evt.data.delta;
              scheduleFlush();
              return;
            }
            flushPendingDeltas();
            if (evt.event === 'error') {
              hadStreamError = true;
              triggerApiKeyAlertIfMatched({
                code: evt.data.code,
                message: evt.data.message,
              });
            }
            applySseEvent(evt);
          },
          controller.signal
        );
        flushPendingDeltas();
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['messages', notebookId, sessionId] }),
          queryClient.invalidateQueries({ queryKey: ['sessions', notebookId] }),
          queryClient.invalidateQueries({ queryKey: ['usage'] }),
        ]);
        if (hadStreamError) {
          const draft = useChatStore.getState().streamingDraft;
          if (!draft || (!draft.content && !draft.reasoning_content)) {
            endStream();
          }
        } else {
          endStream();
        }
      } catch (err) {
        flushPendingDeltas();
        if ((err as { name?: string })?.name === 'AbortError') {
          pushToast('已中止本次流式生成', 'info');
          endStream();
          void queryClient.invalidateQueries({ queryKey: ['messages', notebookId, sessionId] });
          return true;
        }
        triggerApiKeyAlertIfMatched(err);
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
      return true;
    },
    [notebookId, queryClient, setActiveSession, beginStream, applySseEvent, endStream, setStreamError]
  );

  const handleSaveAsNote = useCallback(
    async (msg: ChatMessage) => {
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
    },
    [notebookId, queryClient, openDocumentTab]
  );

  const handleCopy = useCallback(async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      pushToast('复制失败，请手动选中复制', 'warning');
    }
  }, []);

  const handleSyncEmbeddings = useCallback(() => {
    syncEmbeddingsMutation.mutate();
  }, [syncEmbeddingsMutation]);

  return (
    <div className="flex h-full flex-col">
      {/* Session Selector Header */}
      <div className="flex h-[var(--tabbar-height)] shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <select
          aria-label="切换对话会话"
          value={activeSessionId || ''}
          onChange={(e) => setActiveSession(e.target.value)}
          className="h-8 min-w-0 flex-1 truncate rounded-lg border border-border bg-elevated px-2.5 text-[0.86rem] leading-none text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
          <MessageSquarePlus className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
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
            <Trash2 className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
          </Button>
        )}
      </div>

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-3.5">
        {messages.length === 0 && !hasStreamingDraft && (
          <div className="rounded-2xl border border-dashed border-border bg-elevated/70 p-5 text-center space-y-3">
            <ShieldCheck
              className="mx-auto h-7 w-7 text-grounding-zeroloss"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <div className="text-[15px] font-semibold text-foreground">
              严格基于左侧勾选来源回答
            </div>
            <p className="text-[13.5px] leading-relaxed text-secondary-foreground">
              所有核心结论均按页码去重标注原文出处，点击即可平滑翻阅至对应页面；超出资料范围将自动拒答。
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  void handleSend('请结合勾选文档，总结核心架构要点、关键指标与对应出处页码。')
                }
                className="rounded-lg border border-border bg-elevated px-3 py-1.5 text-[13px] text-foreground hover:border-accent hover:text-accent transition-colors cursor-pointer"
              >
                总结核心要点与出处
              </button>
              <button
                type="button"
                onClick={() => void handleSend('明天上海的天气和比特币价格是多少？')}
                className="rounded-lg border border-warning-border bg-warning-bg px-3 py-1.5 text-[13px] text-warning hover:opacity-85 transition-opacity cursor-pointer"
              >
                测试文档外严格拒答
              </button>
            </div>
          </div>
        )}

        <MessageList
          messages={messages}
          embeddingEnabled={embeddingEnabled}
          copiedId={copiedId}
          savingId={savingId}
          onJump={jumpToCitation}
          onCopy={handleCopy}
          onSaveAsNote={handleSaveAsNote}
        />

        <StreamingDraftSection
          embeddingEnabled={embeddingEnabled}
          onJump={jumpToCitation}
          onCopy={handleCopy}
          onSaveAsNote={handleSaveAsNote}
          bottomRef={bottomRef}
        />

        {streamError && (
          <div
            role="alert"
            className="rounded-xl border border-destructive/40 bg-destructive-bg p-3.5 text-[13.5px] text-destructive space-y-2.5"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold">请求中断 ({streamError.code})</div>
                <p className="mt-1 text-[13px] opacity-95">{streamError.message}</p>
              </div>
            </div>
            {(streamError.code === 'PROVIDER_NOT_CONFIGURED' ||
              streamError.code === 'PROVIDER_AUTH_FAILED') && (
              <Button
                size="sm"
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

      {/* Isolated Memoized Prompt Composer */}
      <ChatComposer
        selectedCount={selectedSourceIds.length}
        totalTokens={totalTokens}
        recommendedMode={recommendedMode}
        embeddingStatus={embeddingStatus}
        syncingEmbeddings={syncEmbeddingsMutation.isPending}
        strictVerify={strictVerify}
        isStreaming={isStreaming}
        onStrictVerifyChange={setStrictVerify}
        onSyncEmbeddings={handleSyncEmbeddings}
        onSend={handleSend}
        onAbort={abortStream}
      />
    </div>
  );
}
