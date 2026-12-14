import { apiRequest } from '@/api/client';
import { getBackendConfig } from '@/api/tauriBridge';
import { getMockAdapter } from '@/api/loadMockAdapter';
import type {
  CreateNotebookRequest,
  GlobalSearchItem,
  NotebookDetail,
  NotebookSummary,
  UpdateNotebookRequest,
} from '@/api/types';

export async function listNotebooks(params?: {
  q?: string;
  tag?: string;
  archived?: boolean;
}): Promise<{ items: NotebookSummary[] }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).listNotebooks(params);
  const query = new URLSearchParams();
  if (params?.q) query.set('q', params.q);
  if (params?.tag) query.set('tag', params.tag);
  query.set('archived', String(Boolean(params?.archived)));
  return apiRequest<{ items: NotebookSummary[] }>(`/api/v1/notebooks?${query.toString()}`);
}

export async function createNotebook(payload: CreateNotebookRequest): Promise<NotebookSummary> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).createNotebook(payload);
  return apiRequest<NotebookSummary>('/api/v1/notebooks', { method: 'POST', body: payload });
}

export async function getNotebook(notebookId: string): Promise<NotebookDetail> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).getNotebook(notebookId);
  return apiRequest<NotebookDetail>(`/api/v1/notebooks/${encodeURIComponent(notebookId)}`);
}

export async function updateNotebook(
  notebookId: string,
  payload: UpdateNotebookRequest
): Promise<NotebookSummary> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).updateNotebook(notebookId, payload);
  return apiRequest<NotebookSummary>(`/api/v1/notebooks/${encodeURIComponent(notebookId)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export async function deleteNotebook(
  notebookId: string,
  deleteFiles = false
): Promise<{ deleted?: boolean }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).deleteNotebook(notebookId);
  return apiRequest<{ deleted?: boolean }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}?delete_files=${String(deleteFiles)}`,
    { method: 'DELETE' }
  );
}

export async function globalSearch(
  keyword: string,
  limit = 30,
  signal?: AbortSignal
): Promise<{ items: GlobalSearchItem[] }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).globalSearch(keyword, limit);
  const query = new URLSearchParams({ q: keyword, limit: String(limit) });
  return apiRequest<{ items: GlobalSearchItem[] }>(`/api/v1/search/global?${query.toString()}`, {
    signal,
  });
}
