import { apiRequest } from '@/api/client';
import { getBackendConfig } from '@/api/tauriBridge';
import { mockAdapter } from '@/api/mockAdapter';
import type { StudioArtifactSummary, StudioArtifactType } from '@/api/types';

export async function listStudioArtifacts(
  notebookId: string,
  type?: StudioArtifactType
): Promise<{ items: StudioArtifactSummary[] }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) return mockAdapter.listStudioArtifacts(notebookId, type);
  const qs = type ? `?type=${encodeURIComponent(type)}` : '';
  return apiRequest<{ items: StudioArtifactSummary[] }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/artifacts${qs}`
  );
}

export async function promoteArtifactToNote(
  notebookId: string,
  artifactId: string
): Promise<{ document_id: string; rel_path: string }> {
  const cfg = await getBackendConfig();
  if (cfg.use_mock) {
    const note = await mockAdapter.createNote(notebookId, {
      rel_path: `notes/Studio产物-${artifactId.slice(-4)}.md`,
      content: `# Studio 产物转存笔记\n\n已将产物 \`${artifactId}\` 转为标准 Obsidian 笔记。`,
    });
    return { document_id: note.document_id, rel_path: note.rel_path };
  }
  return apiRequest<{ document_id: string; rel_path: string }>(
    `/api/v1/notebooks/${encodeURIComponent(notebookId)}/studio/artifacts/${encodeURIComponent(artifactId)}/promote-to-note`,
    { method: 'POST' }
  );
}
