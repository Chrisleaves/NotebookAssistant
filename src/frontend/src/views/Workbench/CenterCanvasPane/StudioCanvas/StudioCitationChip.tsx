import { memo } from 'react';
import { BookOpen } from 'lucide-react';
import type { StudioArtifactSummary, StudioArtifactType, StudioCitation } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { FileTypeBadgeIcon } from '@/components/FileTypeBadgeIcon';
import { cn, getExtension } from '@/lib/utils';

export function inferStudioTypeFromPath(relPath: string, fileExt?: string): StudioArtifactType | null {
  const lower = relPath.toLowerCase();
  const ext = (fileExt || getExtension(relPath)).toLowerCase();
  if (lower.endsWith('.deck.json')) return 'deck';
  if (lower.endsWith('.mindmap.json')) return 'mindmap';
  if (lower.endsWith('.cards.json')) return 'cards';
  if (ext === '.md' && (lower.includes('/reports/') || lower.startsWith('studio/reports/'))) {
    return 'report';
  }
  return null;
}

export function getStudioTypeDisplayLabel(
  studioType?: StudioArtifactType | null,
  cardsMode?: string | null
): string {
  if (studioType === 'report') return '深度研读报告';
  if (studioType === 'deck') return '演示文稿 PPT';
  if (studioType === 'mindmap') return '层级思维导图';
  if (studioType === 'cards') {
    if (cardsMode === 'quiz') return '问答自测';
    if (cardsMode === 'concept' || cardsMode === 'flashcard') return '概念知识卡';
    return '概念知识卡';
  }
  return 'Studio 产物';
}

export function formatStudioTabTitle(
  rawTitleOrFilename: string,
  studioType?: StudioArtifactType | null,
  cardsMode?: string | null
): string {
  const cleaned = rawTitleOrFilename
    .replace(/\.(deck|cards|mindmap)\.json$/i, '')
    .replace(/\.(json|md)$/i, '')
    .trim();
  const base = cleaned || '未命名产物';
  const typeLabel = getStudioTypeDisplayLabel(studioType, cardsMode);
  if (base.endsWith(typeLabel) || base.includes(` · ${typeLabel}`)) {
    return base;
  }
  return `${base} · ${typeLabel}`;
}

export function resolveArtifactId(
  artifacts: StudioArtifactSummary[] | undefined,
  candidateId: string,
  relPath?: string
): string {
  if (!artifacts || artifacts.length === 0) return candidateId;
  const byId = artifacts.find((a) => a.id === candidateId);
  if (byId) return byId.id;
  if (relPath) {
    const byRel = artifacts.find((a) => a.rel_path === relPath || a.export_rel_path === relPath);
    if (byRel) return byRel.id;
  }
  return candidateId;
}

export function canFetchArtifactDetail(resolvedId: string, listFetched: boolean): boolean {
  if (!resolvedId || resolvedId.startsWith('draft_')) return false;
  if (resolvedId.startsWith('art_')) return true;
  // Wait for artifacts list resolution before hitting /studio/artifacts/{id} with a tree doc_* id
  return listFetched && !resolvedId.startsWith('doc_') && !resolvedId.startsWith('fs_');
}

interface StudioCitationChipProps {
  citation: StudioCitation;
  compact?: boolean;
  className?: string;
}

export const StudioCitationChip = memo(function StudioCitationChip({
  citation,
  compact = false,
  className,
}: StudioCitationChipProps) {
  const jumpToCitation = useWorkbenchStore.getState().jumpToCitation;
  const ext = citation.file_ext || getExtension(citation.document_name);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        jumpToCitation(citation);
      }}
      title={`${citation.document_name} · 第 ${citation.page_no} 页${
        citation.excerpt ? `\n${citation.excerpt}` : ''
      }`}
      aria-label={`跳转至出处 ${citation.document_name} 第 ${citation.page_no} 页`}
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-canvas/90 px-2 py-0.5 text-[12px] text-secondary-foreground hover:border-accent/60 hover:bg-accent-soft hover:text-accent transition-colors cursor-pointer',
        className
      )}
    >
      <span className="font-mono font-semibold text-accent tabular-nums">[{citation.index}]</span>
      {!compact && (
        <FileTypeBadgeIcon
          ext={ext}
          name={citation.document_name}
          className="h-[1.15rem] w-[1.15rem]"
        />
      )}
      <span className={cn('truncate', compact ? 'max-w-[100px]' : 'max-w-[150px]')}>
        {citation.document_name}
      </span>
      <span className="shrink-0 font-mono text-[12px] text-muted-foreground tabular-nums">
        第 {citation.page_no} 页
      </span>
      <BookOpen className="h-3 w-3 shrink-0 opacity-65" aria-hidden="true" />
    </button>
  );
});
