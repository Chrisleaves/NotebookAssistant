import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import {
  AlertCircle,
  ArrowDown,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  MessageSquarePlus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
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
import { fetchSettings } from '@/api/endpoints/settings';
import { fetchNotebookTree, syncNotebookEmbeddings } from '@/api/endpoints/tree';
import { ApiError, type ChatMessage, type ChatSession, type CitationObject, type CriticReport } from '@/api/types';
import { useAppStore } from '@/stores/useAppStore';
import { useI18n } from '@/i18n';
import { useChatStore, type ChatModelChoice } from '@/stores/useChatStore';
import { useScopeStore } from '@/stores/useScopeStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { AiThinkingStage } from '@/views/Workbench/RightAgentPane/AiThinkingStage';
import { BlueRobotMascot } from '@/views/Workbench/RightAgentPane/BlueRobotMascot';
import { pickTimeGreeting } from '@/views/Workbench/RightAgentPane/greetings';
import {
  ChatComposer,
  type ChatModelOptionGroup,
  type ChatSendOptions,
} from '@/views/Workbench/RightAgentPane/ChatComposer';
import { GroundedMarkdown } from '@/views/Workbench/RightAgentPane/GroundedMarkdown';
import {
  inferVendorKey,
  isConfiguredProvider,
  isLikelyEmbeddingModel,
  type VendorKey,
} from '@/components/ModelSettingsModal/providerTemplates';
import { VendorBrandLogo } from '@/components/ModelSettingsModal/VendorBrandLogo';
import { Button } from '@/components/ui/button';
import { pushToast } from '@/components/ui/toast';
import { ensureModelConfigured, triggerApiKeyAlertIfMatched } from '@/lib/modelGuard';
import { cn } from '@/lib/utils';

const NON_CHAT_MODEL_RE = /(whisper|tts|asr|stt|audio|speech|dall-?e|imagen|veo|wanx|cogview|cogvideo|rerank)/i;

function inferVendorFromMessage(
  providerId?: string | null,
  modelId?: string | null,
  providerBaseUrlById?: Map<string, string>
): VendorKey | null {
  if (providerId) {
    return inferVendorKey({
      id: providerId,
      base_url: providerBaseUrlById?.get(providerId) ?? '',
    });
  }
  const lower = (modelId || '').trim().toLowerCase();
  if (!lower || lower === 'strict_refusal') return null;
  if (lower.includes('deepseek')) return 'deepseek';
  if (lower.includes('mimo')) return 'mimo';
  if (lower.includes('qwen') || lower.includes('qwq')) return 'qwen';
  if (lower.includes('doubao')) return 'doubao';
  if (lower.includes('glm')) return 'zhipu';
  if (lower.includes('kimi') || lower.includes('moonshot')) return 'kimi';
  if (lower.includes('minimax')) return 'minimax';
  if (lower.includes('hunyuan')) return 'hunyuan';
  if (lower.includes('ernie')) return 'qianfan';
  if (lower.includes('spark') || lower.startsWith('generalv') || lower === '4.0ultra') return 'spark';
  if (lower.includes('gemini')) return 'gemini';
  if (lower.startsWith('gpt-') || /^o[1-9](-|$)/.test(lower)) return 'openai';
  return null;
}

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
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const trimmed = text.trim();
  if (!trimmed) return null;

  return (
    <div
      data-testid="reasoning-block"
      className={cn(
        'mb-3 overflow-hidden rounded-xl border transition-all duration-200',
        open
          ? 'border-accent/25 blue-cream-surface shadow-subtle'
          : 'border-accent/20 blue-cream-surface hover:border-accent/35'
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="group flex w-full items-center gap-2 px-3 py-2 text-left cursor-pointer select-none"
      >
        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-accent/10 text-accent">
          <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <span className="text-[0.82rem] font-medium text-foreground/90">
          {t('ask.reasoningTitle')}
        </span>
        <span className="rounded-full bg-accent/10 px-2 py-0.5 font-mono text-[0.72rem] text-muted-foreground tabular-nums">
          {t('ask.reasoningChars', { count: trimmed.length })}
        </span>
        <span className="ml-auto inline-flex items-center gap-1 text-[0.75rem] text-muted-foreground group-hover:text-accent transition-colors">
          <span>{open ? t('ask.collapse') : t('ask.expand')}</span>
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 transition-transform duration-200',
              open && 'rotate-180'
            )}
            aria-hidden="true"
          />
        </span>
      </button>
      {open && (
        <div className="border-t border-accent/15 px-3.5 py-2.5">
          <div className="max-h-60 overflow-y-auto border-l-2 border-accent/35 pl-3 whitespace-pre-wrap text-[0.82rem] leading-[1.72] text-secondary-foreground/90">
            {trimmed}
          </div>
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

const UserMessageBubble = React.memo(function UserMessageBubble({
  content,
}: {
  content: string;
}) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-accent px-3.5 py-2 text-[0.9rem] leading-[1.65] text-accent-foreground shadow-subtle">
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
  provider_id?: string | null;
  model_id?: string | null;
}

interface AssistantMessageBubbleProps {
  msg: AssistantMessageShape;
  streaming?: boolean;
  streamStageDetail?: string | null;
  providerBaseUrlById: Map<string, string>;
  isCopied: boolean;
  isSaving: boolean;
  onCopy: (msg: ChatMessage) => void;
  onSaveAsNote: (msg: ChatMessage) => void;
}

const AssistantMessageBubble = React.memo(function AssistantMessageBubble({
  msg,
  streaming = false,
  streamStageDetail = null,
  providerBaseUrlById,
  isCopied,
  isSaving,
  onCopy,
  onSaveAsNote,
}: AssistantMessageBubbleProps) {
  const { t } = useI18n();
  const isRefusal =
    msg.model_id === 'strict_refusal' ||
    msg.content.includes('依据不足') ||
    msg.content.includes('已拒答') ||
    msg.content.includes('未提及相关内容') ||
    msg.content.includes('无法基于资料作答');

  const displayModelName =
    msg.model_id && msg.model_id !== 'strict_refusal' ? msg.model_id : 'AI 助手';
  const vendorKey = inferVendorFromMessage(msg.provider_id, msg.model_id, providerBaseUrlById);
  const showThinkingStage = streaming && !msg.content.trim();

  return (
    <article
      data-testid="assistant-message-item"
      className={cn(
        'py-2 border-b border-border/50 last:border-b-0',
        isRefusal && 'rounded-xl bg-warning-bg/40 px-3 py-2.5 border-b-0'
      )}
    >
      {/* Frameless Prominent Model Name Header */}
      <div className="mb-2 flex items-center gap-2">
        {vendorKey ? (
          <VendorBrandLogo vendorKey={vendorKey} size="sm" className="h-6 w-6 rounded-md" />
        ) : (
          <BlueRobotMascot mode="idle" size={24} />
        )}
        <span
          data-testid="assistant-model-name"
          className="truncate text-[1.06rem] font-semibold tracking-tight text-foreground"
        >
          {displayModelName}
        </span>
        {isRefusal && (
          <span className="inline-flex items-center gap-1 rounded-full bg-warning-bg px-2 py-0.5 text-[11.5px] font-medium text-warning">
            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
            严格防幻觉拒答
          </span>
        )}
      </div>

      {/* Xiao Moling Thinking Character + Animated Loader + Thought Process Carousel */}
      {showThinkingStage && (
        <AiThinkingStage
          stageDetail={streamStageDetail}
          reasoningContent={msg.reasoning_content}
        />
      )}

      {/* Collapsible Reasoning Chain (shown once answer text starts or after completion) */}
      {!showThinkingStage && msg.reasoning_content && (
        <ReasoningBlock text={msg.reasoning_content} defaultOpen={false} />
      )}

      {/* Grounded Answer Body (inline [1] clickable citation chips preserved) */}
      {msg.content && <GroundedMarkdown content={msg.content} citations={msg.citations} />}

      {/* Subtle inline spinner while tail tokens are still arriving */}
      {streaming && msg.content.trim() && (
        <div className="mt-2 inline-flex items-center gap-1.5 text-[0.78rem] text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin text-accent" aria-hidden="true" />
          <span>{streamStageDetail || '正在输出...'}</span>
        </div>
      )}

      {/* Critic Verification Collapsible Audit Card */}
      {msg.critic_report && <CriticAuditCard report={msg.critic_report} />}

      {/* Message Footer Actions */}
      {!streaming && (
        <div className="mt-2.5 flex items-center justify-end gap-1.5">
          <Button size="xs" variant="ghost" onClick={() => onCopy(msg as ChatMessage)}>
            {isCopied ? (
              <Check className="h-3.5 w-3.5 text-grounding-zeroloss" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {isCopied ? t('common.copied') : t('ask.copy')}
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
              {t('ask.saveAsNote')}
            </Button>
          )}
        </div>
      )}
    </article>
  );
});

const MessageList = React.memo(function MessageList({
  messages,
  providerBaseUrlById,
  copiedId,
  savingId,
  onCopy,
  onSaveAsNote,
}: {
  messages: ChatMessage[];
  providerBaseUrlById: Map<string, string>;
  copiedId: string | null;
  savingId: string | null;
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
            providerBaseUrlById={providerBaseUrlById}
            isCopied={copiedId === msg.id}
            isSaving={savingId === msg.id}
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
  providerBaseUrlById,
  onCopy,
  onSaveAsNote,
  scrollContainerRef,
  userDetachedRef,
}: {
  providerBaseUrlById: Map<string, string>;
  onCopy: (msg: ChatMessage) => void;
  onSaveAsNote: (msg: ChatMessage) => void;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  userDetachedRef: React.MutableRefObject<boolean>;
}) {
  const { streamingDraft, streamStage } = useChatStore(
    useShallow((s) => ({
      streamingDraft: s.streamingDraft,
      streamStage: s.streamStage,
    }))
  );

  useEffect(() => {
    if (!streamingDraft && !streamStage) return;
    if (userDetachedRef.current) return;

    const scrollToBottomIfAttached = () => {
      if (userDetachedRef.current) return;
      const el = scrollContainerRef.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
    };

    if (typeof requestAnimationFrame !== 'function') {
      scrollToBottomIfAttached();
      return;
    }
    const rafId = requestAnimationFrame(scrollToBottomIfAttached);
    return () => cancelAnimationFrame(rafId);
  }, [
    streamingDraft,
    streamingDraft?.content,
    streamingDraft?.reasoning_content,
    streamStage,
    streamStage?.detail,
    scrollContainerRef,
    userDetachedRef,
  ]);

  if (!streamingDraft) return null;
  return (
    <AssistantMessageBubble
      msg={streamingDraft}
      streaming
      streamStageDetail={streamStage?.detail ?? null}
      providerBaseUrlById={providerBaseUrlById}
      isCopied={false}
      isSaving={false}
      onCopy={onCopy}
      onSaveAsNote={onSaveAsNote}
    />
  );
});

export function AskTab({ notebookId }: AskTabProps) {
  const { t, language } = useI18n();
  const queryClient = useQueryClient();
  const openModelSettings = useAppStore.getState().openModelSettings;
  const { selectedSourceIds, totalTokens, recommendedMode } = useScopeStore(
    useShallow((s) => ({
      selectedSourceIds: s.selectedSourceIds,
      totalTokens: s.totalTokens,
      recommendedMode: s.recommendedMode,
    }))
  );
  const { openDocumentTab } = useWorkbenchStore.getState();
  const {
    activeSessionId,
    strictVerify,
    selectedModel,
    isStreaming,
    hasStreamingDraft,
    streamError,
  } = useChatStore(
    useShallow((s) => ({
      activeSessionId: s.activeSessionId,
      strictVerify: s.strictVerify,
      selectedModel: s.selectedModel,
      isStreaming: s.isStreaming,
      hasStreamingDraft: Boolean(s.streamingDraft),
      streamError: s.streamError,
    }))
  );
  const {
    setActiveSession,
    setStrictVerify,
    setSelectedModel,
    beginStream,
    applySseEvent,
    endStream,
    abortStream,
    setStreamError,
  } = useChatStore.getState();

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [greeting, setGreeting] = useState<string>(() => pickTimeGreeting(new Date(), undefined, language));

  useEffect(() => {
    setGreeting(pickTimeGreeting(new Date(), undefined, language));
  }, [language]);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const userDetachedRef = useRef(false);
  const prevScrollTopRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  const programmaticTimerRef = useRef<number | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
      }
    };
  }, []);

  const handleMessagesScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const scrolledUp = el.scrollTop < prevScrollTopRef.current - 2;
    prevScrollTopRef.current = el.scrollTop;

    if (distanceToBottom <= 28) {
      programmaticScrollRef.current = false;
      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
        programmaticTimerRef.current = null;
      }
      userDetachedRef.current = false;
      setShowScrollToBottom(false);
      return;
    }

    if (programmaticScrollRef.current) {
      if (scrolledUp) {
        programmaticScrollRef.current = false;
        userDetachedRef.current = true;
        setShowScrollToBottom(true);
      }
      return;
    }

    userDetachedRef.current = true;
    setShowScrollToBottom(true);
  }, []);

  const handleMessagesWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollContainerRef.current;
    if (!el || el.scrollHeight <= el.clientHeight + 4) return;
    // Instantly detach auto-scroll the moment the user wheels upward during streaming
    if (e.deltaY < 0) {
      programmaticScrollRef.current = false;
      userDetachedRef.current = true;
      setShowScrollToBottom(true);
    }
  }, []);

  const handleJumpToBottom = useCallback(() => {
    userDetachedRef.current = false;
    setShowScrollToBottom(false);
    const el = scrollContainerRef.current;
    if (!el) return;

    programmaticScrollRef.current = true;
    if (programmaticTimerRef.current !== null) {
      window.clearTimeout(programmaticTimerRef.current);
    }

    if (useChatStore.getState().isStreaming || typeof el.scrollTo !== 'function') {
      el.scrollTop = el.scrollHeight;
      prevScrollTopRef.current = el.scrollTop;
      programmaticTimerRef.current = window.setTimeout(() => {
        programmaticScrollRef.current = false;
        programmaticTimerRef.current = null;
      }, 80);
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      programmaticTimerRef.current = window.setTimeout(() => {
        programmaticScrollRef.current = false;
        programmaticTimerRef.current = null;
      }, 500);
    }
  }, []);

  // Pick a fresh warm greeting whenever switching notebooks or languages
  useEffect(() => {
    setGreeting((prev) => pickTimeGreeting(new Date(), prev, language));
  }, [notebookId, language]);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: fetchSettings,
    staleTime: 30_000,
  });

  const { modelGroups, providerBaseUrlById, activeModel } = useMemo(() => {
    const providers = settingsQuery.data?.providers ?? [];
    const baseMap = new Map<string, string>();
    const groups: ChatModelOptionGroup[] = [];

    for (const p of providers) {
      baseMap.set(p.id, p.base_url);
      if (!isConfiguredProvider(p)) continue;
      const chatModels = p.models.filter(
        (m) => m.trim() && !isLikelyEmbeddingModel(m) && !NON_CHAT_MODEL_RE.test(m)
      );
      if (chatModels.length > 0) {
        groups.push({
          providerId: p.id,
          providerName: p.name || p.id,
          baseUrl: p.base_url,
          models: chatModels,
        });
      }
    }

    const isAvailable = (choice: ChatModelChoice | null | undefined): choice is ChatModelChoice =>
      Boolean(
        choice &&
          choice.provider_id &&
          choice.model &&
          groups.some((g) => g.providerId === choice.provider_id && g.models.includes(choice.model))
      );

    let resolved: ChatModelChoice | null = null;
    if (isAvailable(selectedModel)) {
      resolved = selectedModel;
    } else if (isAvailable(settingsQuery.data?.model_slots?.chat)) {
      resolved = settingsQuery.data!.model_slots.chat!;
    } else if (groups.length > 0) {
      resolved = { provider_id: groups[0].providerId, model: groups[0].models[0] };
    }

    return { modelGroups: groups, providerBaseUrlById: baseMap, activeModel: resolved };
  }, [settingsQuery.data, selectedModel]);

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

  const sessions = sessionsQuery.data?.items ?? EMPTY_SESSIONS;

  // Default to a fresh new chat on notebook entry (activeSessionId === null).
  // Only reset to null if the currently viewed historical session no longer exists
  // once sessions are settled (never during active refetch or streaming).
  useEffect(() => {
    if (
      activeSessionId &&
      sessionsQuery.isFetched &&
      !sessionsQuery.isFetching &&
      !isStreaming &&
      !sessions.some((s) => s.id === activeSessionId)
    ) {
      setActiveSession(null);
    }
  }, [
    activeSessionId,
    sessions,
    sessionsQuery.isFetched,
    sessionsQuery.isFetching,
    isStreaming,
    setActiveSession,
  ]);

  const messagesQuery = useQuery({
    queryKey: ['messages', notebookId, activeSessionId],
    queryFn: () => fetchSessionMessages(notebookId, activeSessionId!),
    enabled: Boolean(activeSessionId),
  });

  const messages = activeSessionId ? (messagesQuery.data?.items ?? EMPTY_MESSAGES) : EMPTY_MESSAGES;

  // Reset scroll detachment when switching sessions or notebooks
  useEffect(() => {
    userDetachedRef.current = false;
    setShowScrollToBottom(false);
  }, [notebookId, activeSessionId]);

  useEffect(() => {
    if (userDetachedRef.current) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const handleStartFreshChat = useCallback(() => {
    if (useChatStore.getState().isStreaming) return;
    setActiveSession(null);
    setGreeting((prev) => pickTimeGreeting(new Date(), prev, useAppStore.getState().language));
  }, [setActiveSession]);

  const deleteSessionMutation = useMutation({
    mutationFn: (sid: string) => {
      if (useChatStore.getState().isStreaming) {
        abortStream();
      }
      return deleteChatSession(notebookId, sid);
    },
    onSuccess: () => {
      setActiveSession(null);
      setGreeting((prev) => pickTimeGreeting(new Date(), prev, useAppStore.getState().language));
      void queryClient.invalidateQueries({ queryKey: ['sessions', notebookId] });
    },
    onError: (err: Error) => {
      pushToast('删除会话失败', 'error', err.message);
    },
  });

  const handleSend = useCallback(
    async (rawText: string, options?: ChatSendOptions): Promise<boolean> => {
      const text = rawText.trim();
      if (!text || useChatStore.getState().isStreaming) return false;

      const overrideChoice = activeModel
        ? { provider_id: activeModel.provider_id, model: activeModel.model }
        : null;

      // Preflight API Key check BEFORE creating a session or appending an optimistic message
      const modelReady = await ensureModelConfigured(queryClient, 'chat', overrideChoice);
      if (!modelReady) {
        return false;
      }

      // Guard against notebook switch or concurrent stream start during async preflight
      if (useChatStore.getState().isStreaming) return false;
      const currentActiveNb = useAppStore.getState().activeNotebookId;
      if (currentActiveNb && currentActiveNb !== notebookId) return false;

      const scopedIds = useScopeStore.getState().selectedSourceIds;
      const useStrict = useChatStore.getState().strictVerify;

      let sessionId = useChatStore.getState().activeSessionId;
      if (!sessionId) {
        try {
          // Pass default "新对话" so backend immediately applies smart fallback & AI first-sentence auto-titling
          const created = await createChatSession(notebookId, '新对话');
          const afterNb = useAppStore.getState().activeNotebookId;
          if (afterNb && afterNb !== notebookId) {
            return false;
          }
          sessionId = created.id;
          // Insert into sessions cache BEFORE selecting so the session-existence guard
          // and dropdown immediately recognize the newly created session without racing refetch.
          queryClient.setQueryData<{ items: ChatSession[] }>(
            ['sessions', notebookId],
            (prev) => ({
              items: [created, ...(prev?.items ?? []).filter((s) => s.id !== created.id)],
            })
          );
          setActiveSession(created.id);
        } catch (err) {
          if (!triggerApiKeyAlertIfMatched(err)) {
            pushToast('创建会话失败', 'error', (err as Error).message);
          }
          return false;
        }
      }

      if (useChatStore.getState().isStreaming) return false;

      // Optimistic append user message in cache & re-attach scroll once for the new turn
      userDetachedRef.current = false;
      setShowScrollToBottom(false);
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
      beginStream(controller, {
        provider_id: overrideChoice?.provider_id ?? null,
        model_id: overrideChoice?.model ?? null,
      });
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
            model_override: overrideChoice,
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
    [
      notebookId,
      activeModel,
      queryClient,
      setActiveSession,
      beginStream,
      applySseEvent,
      endStream,
      setStreamError,
    ]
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
          disabled={isStreaming}
          onChange={(e) => {
            if (useChatStore.getState().isStreaming) return;
            const nextId = e.target.value;
            if (!nextId) {
              handleStartFreshChat();
            } else {
              setActiveSession(nextId);
            }
          }}
          className="h-9 min-w-0 flex-1 truncate rounded-lg border border-border bg-elevated px-2.5 py-1.5 pr-7 text-[0.86rem] leading-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <option value="">{t('ask.newChat')}</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>

        <Button
          variant="ghost"
          size="icon-sm"
          title={t('ask.newChatBtn')}
          aria-label={t('ask.newChatBtn')}
          disabled={isStreaming}
          onClick={handleStartFreshChat}
        >
          <MessageSquarePlus className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
        </Button>

        {activeSessionId && (
          <Button
            variant="ghost"
            size="icon-sm"
            title={t('ask.deleteSession')}
            aria-label={t('ask.deleteSession')}
            disabled={isStreaming || deleteSessionMutation.isPending}
            onClick={() => {
              if (useChatStore.getState().isStreaming) return;
              deleteSessionMutation.mutate(activeSessionId);
            }}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-4 w-4" strokeWidth={1.65} aria-hidden="true" />
          </Button>
        )}
      </div>

      {/* Messages Feed */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollContainerRef}
          data-testid="ask-messages-feed"
          onScroll={handleMessagesScroll}
          onWheel={handleMessagesWheel}
          className={cn(
            'flex-1 overflow-y-auto px-4 py-4',
            showScrollToBottom && (messages.length > 0 || hasStreamingDraft) && 'pb-12',
            messages.length === 0 && !hasStreamingDraft && !streamError
              ? 'flex flex-col'
              : 'space-y-3.5'
          )}
        >
          {messages.length === 0 && !hasStreamingDraft && !streamError && (
            <div
              data-testid="ask-empty-welcome"
              className="flex flex-1 flex-col items-center justify-center gap-3.5 px-4 text-center select-none"
            >
              <BlueRobotMascot mode="idle" size={48} />
              <p
                data-testid="ask-time-greeting"
                className="max-w-[24ch] text-[1.02rem] font-medium leading-relaxed tracking-wide text-foreground/90"
              >
                {greeting}
              </p>
            </div>
          )}

          <MessageList
            messages={messages}
            providerBaseUrlById={providerBaseUrlById}
            copiedId={copiedId}
            savingId={savingId}
            onCopy={handleCopy}
            onSaveAsNote={handleSaveAsNote}
          />

          <StreamingDraftSection
            providerBaseUrlById={providerBaseUrlById}
            onCopy={handleCopy}
            onSaveAsNote={handleSaveAsNote}
            scrollContainerRef={scrollContainerRef}
            userDetachedRef={userDetachedRef}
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
                  前往AI设置
                </Button>
              )}
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {showScrollToBottom && (messages.length > 0 || hasStreamingDraft) && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
            <button
              type="button"
              data-testid="ask-scroll-to-bottom"
              onClick={handleJumpToBottom}
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-elevated/95 blue-cream-surface px-3 py-1.5 text-[0.78rem] font-medium text-accent shadow-card backdrop-blur-md hover:border-accent/50 transition-all cursor-pointer"
            >
              <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isStreaming ? '回到最新生成' : '回到底部'}</span>
            </button>
          </div>
        )}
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
        modelGroups={modelGroups}
        activeModel={activeModel}
        onSelectModel={setSelectedModel}
        onOpenModelSettings={() => openModelSettings('models')}
        onStrictVerifyChange={setStrictVerify}
        onSyncEmbeddings={handleSyncEmbeddings}
        onSend={handleSend}
        onAbort={abortStream}
      />
    </div>
  );
}
