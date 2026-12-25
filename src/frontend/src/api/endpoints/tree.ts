import { apiRequest, buildAuthorizedUrl } from '@/api/client';
import { getBackendConfig } from '@/api/tauriBridge';
import { getMockAdapter } from '@/api/loadMockAdapter';
import type {
  CreateNoteRequest,
  EmbeddingSyncRequest,
  EmbeddingSyncResponse,
  GraphResponse,
  ImportSourcesRequest,
  ImportSourcesResponse,
  NotebookTreeResponse,
  NoteAttachmentUploadResponse,
  NoteDetailResponse,
  NoteExportPdfResponse,
  ReindexSourceRequest,
  ReindexSourceResponse,
  ResolveNodePathResponse,
  SourcePreviewResponse,
  UpdateNoteRequest,
  UpdateScopeResponse,
} from '@/api/types';

export async function fetchNotebookTree(notebookId: string): Promise<NotebookTreeResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).getTree(notebookId);
  return apiRequest<NotebookTreeResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/tree`
  );
}

export async function updateSourceScope(
  notebookId: string,
  sourceIds: string[]
): Promise<UpdateScopeResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).updateScope(notebookId, sourceIds);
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
  if (cfg.use_mock) return (await getMockAdapter()).importSources(notebookId, payload);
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
  if (cfg.use_mock) return (await getMockAdapter()).uploadSources(notebookId, files, targetDir);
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
  if (cfg.use_mock) return (await getMockAdapter()).reindexSource(notebookId, documentId, payload);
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
  documentId: string,
  options?: { unitsMode?: 'full' | 'page_summary' | 'none' }
): Promise<SourcePreviewResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).getSourcePreview(notebookId, documentId);
  const qs = options?.unitsMode ? `?units_mode=${encodeURIComponent(options.unitsMode)}` : '';
  return apiRequest<SourcePreviewResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/sources/${encodeURIComponent(documentId)}/preview${qs}`
  );
}

export async function fetchNoteDetail(
  notebookId: string,
  documentId: string
): Promise<NoteDetailResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).getNote(notebookId, documentId);
  return apiRequest<NoteDetailResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/notes/${encodeURIComponent(documentId)}`
  );
}

export async function createNote(
  notebookId: string,
  payload: CreateNoteRequest
): Promise<NoteDetailResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).createNote(notebookId, payload);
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
  if (cfg.use_mock) return (await getMockAdapter()).updateNote(notebookId, documentId, payload);
  return apiRequest<NoteDetailResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/notes/${encodeURIComponent(documentId)}`,
    {
      method: 'PUT',
      body: payload,
    }
  );
}

export async function uploadNoteAttachment(
  notebookId: string,
  documentId: string,
  file: File
): Promise<NoteAttachmentUploadResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) {
    return (await getMockAdapter()).uploadNoteAttachment(notebookId, documentId, file);
  }
  const formData = new FormData();
  formData.append('file', file);
  return apiRequest<NoteAttachmentUploadResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/notes/${encodeURIComponent(documentId)}/attachments`,
    {
      method: 'POST',
      formData,
    }
  );
}

const noteAssetUrlCache = new Map<string, string>();
const MAX_NOTE_ASSET_CACHE = 48;

export function clearNoteAssetUrlCache(): void {
  if (typeof URL !== 'undefined') {
    for (const url of noteAssetUrlCache.values()) {
      if (url.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore in non-DOM env
        }
      }
    }
  }
  noteAssetUrlCache.clear();
}

export async function fetchNoteAssetObjectUrl(
  notebookId: string,
  relPath: string
): Promise<string | null> {
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanRel) return null;
  const cacheKey = `${notebookId}::${cleanRel}`;
  const cached = noteAssetUrlCache.get(cacheKey);
  if (cached) return cached;

  const cfg = await getBackendConfig();
  if (cfg.use_mock) {
    const mockUrl = await (await getMockAdapter()).getNoteAssetUrl(notebookId, cleanRel);
    if (mockUrl) noteAssetUrlCache.set(cacheKey, mockUrl);
    return mockUrl;
  }

  const encodedPath = cleanRel
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const { url, token } = await buildAuthorizedUrl(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/notes/assets/${encodedPath}`
  );
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  if (noteAssetUrlCache.size >= MAX_NOTE_ASSET_CACHE) {
    const oldestKey = noteAssetUrlCache.keys().next().value;
    if (oldestKey) {
      const oldestVal = noteAssetUrlCache.get(oldestKey);
      if (oldestVal?.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(oldestVal);
        } catch {
          // Ignore
        }
      }
      noteAssetUrlCache.delete(oldestKey);
    }
  }
  noteAssetUrlCache.set(cacheKey, objUrl);
  return objUrl;
}

export async function exportNoteToPdf(
  notebookId: string,
  documentId: string,
  content?: string
): Promise<NoteExportPdfResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) {
    return (await getMockAdapter()).exportNotePdf(notebookId, documentId, content);
  }
  return apiRequest<NoteExportPdfResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/notes/${encodeURIComponent(documentId)}/export-pdf`,
    {
      method: 'POST',
      body: content !== undefined ? { content } : {},
    }
  );
}

export async function resolveNodePath(
  notebookId: string,
  relPath: string
): Promise<ResolveNodePathResponse> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) {
    return (await getMockAdapter()).resolveNodePath(notebookId, relPath);
  }
  return apiRequest<ResolveNodePathResponse>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/nodes/path?rel_path=${encodeURIComponent(relPath)}`
  );
}

export async function createFolder(
  notebookId: string,
  relPath: string
): Promise<{ rel_path: string }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).createFolder(notebookId, relPath);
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
  if (cfg.use_mock) return (await getMockAdapter()).renameNode(notebookId, oldRelPath, newRelPath);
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
): Promise<{ deleted?: boolean; removed_document_ids?: string[] }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return (await getMockAdapter()).deleteNode(notebookId, relPath);
  return apiRequest<{ deleted?: boolean; removed_document_ids?: string[] }>(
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
  if (cfg.use_mock) return (await getMockAdapter()).getGraph(notebookId, params);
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
  if (cfg.use_mock) return (await getMockAdapter()).syncEmbeddings(notebookId, payload);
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
