import { apiRequest } from '@/api/client';
import { streamSse } from '@/api/sse';
import { getBackendConfig } from '@/api/tauriBridge';
import { getMockAdapter } from '@/api/loadMockAdapter';
import type {
  ChatMessage,
  ChatSession,
  ChatSseEvent,
  ChatStreamRequest,
  SaveMessageAsNoteRequest,
  SaveMessageAsNoteResponse,
} from '@/api/types';

export async function listChatSessions(notebookId: string): Promise<{ items: ChatSession[] }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).listSessions(notebookId);
  return apiRequest<{ items: ChatSession[] }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/sessions`
  );
}

export async function createChatSession(notebookId: string, title?: string): Promise<ChatSession> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).createSession(notebookId, title);
  return apiRequest<ChatSession>(`/api/v1/notebooks/${encodeURIComponent(notebookId)}/sessions`, {
    method: 'POST',
    body: title ? { title } : {},
  });
}

export async function deleteChatSession(
  notebookId: string,
  sessionId: string
): Promise<{ deleted?: boolean }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).deleteSession(notebookId, sessionId);
  return apiRequest<{ deleted?: boolean }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' }
  );
}

export async function fetchSessionMessages(
  notebookId: string,
  sessionId: string
): Promise<{ items: ChatMessage[] }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).getSessionMessages(notebookId, sessionId);
  return apiRequest<{ items: ChatMessage[] }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/sessions/${encodeURIComponent(sessionId)}/messages`
  );
}

export async function saveMessageAsNote(
  notebookId: string,
  messageId: string,
  payload: SaveMessageAsNoteRequest = {}
): Promise<SaveMessageAsNoteResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).saveMessageAsNote(notebookId, messageId, payload);
  return apiRequest<SaveMessageAsNoteResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/messages/${encodeURIComponent(messageId)}/save-as-note`,
    {
      method: 'POST',
      body: payload,
    }
  );
}

export async function streamChatMessage(
  notebookId: string,
  sessionId: string,
  payload: ChatStreamRequest,
  onEvent: (event: ChatSseEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) {
    return (await getMockAdapter()).streamChat(notebookId, sessionId, payload, onEvent, signal);
  }
  const url = `${cfg.base_url.replace(/\/$/, '')}/api/v1/notebooks/${encodeURIComponent(
    notebookId
  )}/sessions/${encodeURIComponent(sessionId)}/chat/stream`;

  return streamSse({
    url,
    method: 'POST',
    token: cfg.token,
    body: payload,
    signal,
    onEvent: (frame) => {
      onEvent({
        event: frame.event,
        data: frame.data,
      } as ChatSseEvent);
    },
  });
}
