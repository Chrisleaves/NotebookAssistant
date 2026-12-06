import { apiRequest } from '@/api/client';
import { getBackendConfig } from '@/api/tauriBridge';
import { mockAdapter } from '@/api/mockAdapter';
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
  if (cfg.use_mock) return mockAdapter.listNotebooks(params);
  const query = new URLSearchParams();
  if (params?.q) query.set('q', params.q);
  if (params?.tag) query.set('tag', params.tag);
  query.set('archived', String(Boolean(params?.archived)));
  return apiRequest<{ items: NotebookSummary[] }>(`/api/v1/notebooks?${query.toString()}`);
}

export async function createNotebook(payload: CreateNotebookRequest): Promise<NotebookSummary> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.createNotebook(payload);
  return apiRequest<NotebookSummary>('/api/v1/notebooks', { method: 'POST', body: payload });
}

export async function getNotebook(notebookId: string): Promise<NotebookDetail> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.getNotebook(notebookId);
  return apiRequest<NotebookDetail>(`/api/v1/notebooks/${encodeURIComponent(notebookId)}`);
}

export async function updateNotebook(
  notebookId: string,
  payload: UpdateNotebookRequest
): Promise<NotebookSummary> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.updateNotebook(notebookId, payload);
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
  if (cfg.use_mock) return mockAdapter.deleteNotebook(notebookId);
  return apiRequest<{ deleted?: boolean }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}?delete_files=${String(deleteFiles)}`,
    { method: 'DELETE' }
  );
}

export async function globalSearch(
  keyword: string,
  limit = 30
): Promise<{ items: GlobalSearchItem[] }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.globalSearch(keyword, limit);
  const query = new URLSearchParams({ q: keyword, limit: String(limit) });
  return apiRequest<{ items: GlobalSearchItem[] }>(`/api/v1/search/global?${query.toString()}`);
}
