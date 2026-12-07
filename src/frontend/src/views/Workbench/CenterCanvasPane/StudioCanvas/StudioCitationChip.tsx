import { Crosshair, FileText, Presentation } from 'lucide-react';
import type { StudioArtifactSummary, StudioArtifactType, StudioCitation } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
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

export function StudioCitationChip({
  citation,
  compact = false,
  className,
}: StudioCitationChipProps) {
  const { jumpToCitation } = useWorkbenchStore();
  const ext = citation.file_ext || getExtension(citation.document_name);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        jumpToCitation(citation);
      }}
      title={`${citation.document_name} · 第 ${citation.page_no} 页 (${citation.anchor_code})${
        citation.excerpt ? `\n${citation.excerpt}` : ''
      }`}
      aria-label={`跳转至出处 ${citation.document_name} 第 ${citation.page_no} 页`}
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded border border-border bg-canvas/90 px-1.5 py-0.5 text-[10.5px] text-secondary-foreground hover:border-accent/60 hover:bg-accent-soft hover:text-accent transition-colors cursor-pointer',
        className
      )}
    >
      <span className="font-mono font-semibold text-accent tabular-nums">[{citation.index}]</span>
      {!compact &&
        (ext === '.pptx' ? (
          <Presentation className="h-2.5 w-2.5 shrink-0 text-amber-500" aria-hidden="true" />
        ) : (
          <FileText
            className={cn(
              'h-2.5 w-2.5 shrink-0',
              ext === '.pdf' ? 'text-rose-500' : 'text-blue-500'
            )}
            aria-hidden="true"
          />
        ))}
      <span className={cn('truncate', compact ? 'max-w-[96px]' : 'max-w-[140px]')}>
        {citation.document_name}
      </span>
      <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
        P.{citation.page_no}
      </span>
      <Crosshair className="h-2.5 w-2.5 shrink-0 opacity-65" aria-hidden="true" />
    </button>
  );
}
