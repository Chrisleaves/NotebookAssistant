import { apiRequest } from '@/api/client';
import { getBackendConfig } from '@/api/tauriBridge';
import { mockAdapter } from '@/api/mockAdapter';
import type {
  CreateNoteRequest,
  EmbeddingSyncRequest,
  EmbeddingSyncResponse,
  GraphResponse,
  ImportSourcesRequest,
  ImportSourcesResponse,
  NotebookTreeResponse,
  NoteDetailResponse,
  ReindexSourceRequest,
  ReindexSourceResponse,
  SourcePreviewResponse,
  UpdateNoteRequest,
  UpdateScopeResponse,
} from '@/api/types';

export async function fetchNotebookTree(notebookId: string): Promise<NotebookTreeResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.getTree(notebookId);
  return apiRequest<NotebookTreeResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/tree`
  );
}

export async function updateSourceScope(
  notebookId: string,
  sourceIds: string[]
): Promise<UpdateScopeResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.updateScope(notebookId, sourceIds);
  return apiRequest<UpdateScopeResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/scope`,
    {
      method: 'PATCH',
      body: { source_ids: sourceIds },
    }
  );
}

export async function importSourcesNative(
  notebookId: string,
  payload: ImportSourcesRequest
): Promise<ImportSourcesResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.importSources(notebookId, payload);
  return apiRequest<ImportSourcesResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/sources/import`,
    {
      method: 'POST',
      body: {
        target_dir: 'sources',
        copy_into_notebook: true,
        ...payload,
      },
    }
  );
}

export async function uploadSourcesBrowser(
  notebookId: string,
  files: File[],
  targetDir = 'sources'
): Promise<ImportSourcesResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.uploadSources(notebookId, files, targetDir);
  const formData = new FormData();
  formData.append('target_dir', targetDir);
  for (const file of files) {
    formData.append('files', file);
  }
  return apiRequest<ImportSourcesResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/sources/upload`,
    {
      method: 'POST',
      formData,
    }
  );
}

export async function reindexSource(
  notebookId: string,
  documentId: string,
  payload: ReindexSourceRequest
): Promise<ReindexSourceResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.reindexSource(notebookId, documentId, payload);
  return apiRequest<ReindexSourceResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/sources/${encodeURIComponent(documentId)}/reindex`,
    {
      method: 'POST',
      body: payload,
    }
  );
}

export async function fetchSourcePreview(
  notebookId: string,
  documentId: string
): Promise<SourcePreviewResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.getSourcePreview(notebookId, documentId);
  return apiRequest<SourcePreviewResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/sources/${encodeURIComponent(documentId)}/preview`
  );
}

export async function fetchNoteDetail(
  notebookId: string,
  documentId: string
): Promise<NoteDetailResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.getNote(notebookId, documentId);
  return apiRequest<NoteDetailResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/notes/${encodeURIComponent(documentId)}`
  );
}

export async function createNote(
  notebookId: string,
  payload: CreateNoteRequest
): Promise<NoteDetailResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.createNote(notebookId, payload);
  return apiRequest<NoteDetailResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/notes`,
    {
      method: 'POST',
      body: payload,
    }
  );
}

export async function saveNoteContent(
  notebookId: string,
  documentId: string,
  payload: UpdateNoteRequest
): Promise<NoteDetailResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.updateNote(notebookId, documentId, payload);
  return apiRequest<NoteDetailResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/notes/${encodeURIComponent(documentId)}`,
    {
      method: 'PUT',
      body: payload,
    }
  );
}

export async function createFolder(
  notebookId: string,
  relPath: string
): Promise<{ rel_path: string }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.createFolder(notebookId, relPath);
  return apiRequest<{ rel_path: string }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/folders`,
    {
      method: 'POST',
      body: { rel_path: relPath },
    }
  );
}

export async function renameTreeNode(
  notebookId: string,
  oldRelPath: string,
  newRelPath: string
): Promise<{ rel_path: string }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.renameNode(notebookId, oldRelPath, newRelPath);
  return apiRequest<{ rel_path: string }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/nodes/rename`,
    {
      method: 'PATCH',
      body: { old_rel_path: oldRelPath, new_rel_path: newRelPath },
    }
  );
}

export async function deleteTreeNode(
  notebookId: string,
  relPath: string,
  permanent = false
): Promise<{ deleted?: boolean }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.deleteNode(notebookId, relPath);
  return apiRequest<{ deleted?: boolean }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/nodes`,
    {
      method: 'DELETE',
      body: { rel_path: relPath, permanent },
    }
  );
}

export async function fetchNotebookGraph(
  notebookId: string,
  params?: {
    include_sources?: boolean;
    include_studio?: boolean;
    include_unresolved?: boolean;
  }
): Promise<GraphResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.getGraph(notebookId, params);
  const qs = new URLSearchParams();
  if (params?.include_sources !== undefined) qs.set('include_sources', String(params.include_sources));
  if (params?.include_studio !== undefined) qs.set('include_studio', String(params.include_studio));
  if (params?.include_unresolved !== undefined) {
    qs.set('include_unresolved', String(params.include_unresolved));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiRequest<GraphResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/graph${suffix}`
  );
}

export async function syncNotebookEmbeddings(
  notebookId: string,
  payload: EmbeddingSyncRequest = {}
): Promise<EmbeddingSyncResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.syncEmbeddings(notebookId, payload);
  return apiRequest<EmbeddingSyncResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/embeddings/sync`,
    {
      method: 'POST',
      body: {
        source_ids: payload.source_ids ?? null,
        force: Boolean(payload.force),
      },
    }
  );
}
