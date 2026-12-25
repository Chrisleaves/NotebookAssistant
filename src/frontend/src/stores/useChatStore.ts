import { create } from 'zustand';
import type {
  ChatSseEvent,
  ChatStreamStage,
  CitationObject,
  CriticReport,
  GroundingMode,
} from '@/api/types';

export interface StreamingDraft {
  id: string;
  content: string;
  reasoning_content: string;
  grounding_mode: GroundingMode | null;
  provider_id: string | null;
  model_id: string | null;
  citations: CitationObject[];
  critic_report: CriticReport | null;
}

export interface ChatModelChoice {
  provider_id: string;
  model: string;
}

interface ChatState {
  activeSessionId: string | null;
  strictVerify: boolean;
  selectedModel: ChatModelChoice | null;
  isStreaming: boolean;
  streamStage: { stage: ChatStreamStage; detail: string } | null;
  streamingDraft: StreamingDraft | null;
  streamError: { code: string; message: string; retryable: boolean } | null;
  abortController: AbortController | null;

  setActiveSession: (sessionId: string | null) => void;
  setStrictVerify: (enabled: boolean) => void;
  setSelectedModel: (choice: ChatModelChoice | null) => void;
  beginStream: (
    controller: AbortController,
    initialMeta?: { provider_id?: string | null; model_id?: string | null }
  ) => void;
  appendStreamDeltas: (tokenDelta: string, reasoningDelta: string) => void;
  applySseEvent: (evt: ChatSseEvent) => void;
  endStream: (controller?: AbortController) => void;
  abortStream: () => void;
  setStreamError: (err: { code: string; message: string; retryable: boolean } | null) => void;
  resetForNotebook: () => void;
}

export const useChatStore = create<ChatState>((set, get) => ({
  activeSessionId: null,
  strictVerify: false,
  selectedModel: null,
  isStreaming: false,
  streamStage: null,
  streamingDraft: null,
  streamError: null,
  abortController: null,

  setActiveSession: (sessionId) =>
    set((s) => ({
      activeSessionId: sessionId,
      streamError: null,
      streamingDraft: s.isStreaming ? s.streamingDraft : null,
    })),
  setStrictVerify: (strictVerify) => set({ strictVerify }),
  setSelectedModel: (selectedModel) => set({ selectedModel }),

  beginStream: (controller, initialMeta) =>
    set({
      isStreaming: true,
      abortController: controller,
      streamError: null,
      streamStage: { stage: 'retrieving', detail: '正在准备低幻觉溯源上下文...' },
      streamingDraft: {
        id: `draft_${Date.now()}`,
        content: '',
        reasoning_content: '',
        grounding_mode: null,
        provider_id: initialMeta?.provider_id ?? null,
        model_id: initialMeta?.model_id ?? null,
        citations: [],
        critic_report: null,
      },
    }),

  appendStreamDeltas: (tokenDelta, reasoningDelta) =>
    set((s) => {
      if (!tokenDelta && !reasoningDelta) return s;
      const draft: StreamingDraft = s.streamingDraft ?? {
        id: `draft_${Date.now()}`,
        content: '',
        reasoning_content: '',
        grounding_mode: null,
        provider_id: null,
        model_id: null,
        citations: [],
        critic_report: null,
      };
      return {
        streamingDraft: {
          ...draft,
          content: tokenDelta ? draft.content + tokenDelta : draft.content,
          reasoning_content: reasoningDelta
            ? draft.reasoning_content + reasoningDelta
            : draft.reasoning_content,
        },
      };
    }),

  applySseEvent: (evt) =>
    set((s) => {
      const draft: StreamingDraft = s.streamingDraft ?? {
        id: `draft_${Date.now()}`,
        content: '',
        reasoning_content: '',
        grounding_mode: null,
        provider_id: null,
        model_id: null,
        citations: [],
        critic_report: null,
      };

      switch (evt.event) {
        case 'meta':
          return {
            streamingDraft: {
              ...draft,
              id: evt.data.message_id,
              grounding_mode: evt.data.grounding_mode,
              provider_id: evt.data.provider_id,
              model_id: evt.data.model,
            },
          };
        case 'status':
          return {
            streamStage: { stage: evt.data.stage, detail: evt.data.detail },
          };
        case 'reasoning':
          return {
            streamingDraft: {
              ...draft,
              reasoning_content: draft.reasoning_content + evt.data.delta,
            },
          };
        case 'token':
          return {
            streamingDraft: {
              ...draft,
              content: draft.content + evt.data.delta,
            },
          };
        case 'citations':
          return {
            streamingDraft: {
              ...draft,
              citations: evt.data.items,
            },
          };
        case 'critic':
          return {
            streamingDraft: {
              ...draft,
              critic_report: evt.data,
            },
          };
        case 'error':
          return {
            streamError: evt.data,
            isStreaming: false,
            streamStage: null,
            abortController: null,
          };
        case 'done':
          return {
            isStreaming: false,
            streamStage: null,
            abortController: null,
          };
        default:
          return s;
      }
    }),

  endStream: (controller) =>
    set((s) => {
      // Ignore stale cleanup if user aborted the old stream and immediately started a newer one
      if (controller && s.abortController && s.abortController !== controller) {
        return s;
      }
      return {
        isStreaming: false,
        streamStage: null,
        streamingDraft: null,
        abortController: null,
      };
    }),

  abortStream: () => {
    const ctrl = get().abortController;
    ctrl?.abort();
    set({
      isStreaming: false,
      streamStage: null,
      abortController: null,
    });
  },

  setStreamError: (streamError) =>
    set((s) =>
      streamError
        ? {
            streamError,
            isStreaming: false,
            streamStage: null,
            abortController: null,
            streamingDraft:
              s.streamingDraft && (s.streamingDraft.content || s.streamingDraft.reasoning_content)
                ? s.streamingDraft
                : null,
          }
        : { streamError: null }
    ),

  resetForNotebook: () => {
    const ctrl = get().abortController;
    ctrl?.abort();
    set({
      activeSessionId: null,
      isStreaming: false,
      streamStage: null,
      streamingDraft: null,
      streamError: null,
      abortController: null,
    });
  },
}));
