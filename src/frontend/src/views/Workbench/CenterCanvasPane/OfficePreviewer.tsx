import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Crosshair, FileText, Loader2, Presentation, StickyNote } from 'lucide-react';
import { fetchSourcePreview } from '@/api/endpoints/tree';
import type { SourceUnit } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

interface OfficePreviewerProps {
  notebookId: string;
  documentId: string;
  fileExt: string;
}

export function OfficePreviewer({ notebookId, documentId, fileExt }: OfficePreviewerProps) {
  const { targetCitation } = useWorkbenchStore();
  const [highlightedUnitId, setHighlightedUnitId] = useState<string | null>(null);
  const unitRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const previewQuery = useQuery({
    queryKey: ['preview', notebookId, documentId],
    queryFn: () => fetchSourcePreview(notebookId, documentId),
  });

  useEffect(() => {
    if (!targetCitation || targetCitation.document_id !== documentId) return;
    const units = previewQuery.data?.units ?? [];
    const matched =
      units.find((u) => u.unit_id === targetCitation.unit_id) ||
      units.find((u) => u.anchor_code === targetCitation.anchor_code) ||
      units.find((u) => u.page_no === targetCitation.page_no);

    if (!matched) return;
    setHighlightedUnitId(matched.unit_id);
    const el = unitRefs.current.get(matched.unit_id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const timer = window.setTimeout(() => {
      setHighlightedUnitId(null);
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [targetCitation, documentId, previewQuery.data?.units]);

  if (previewQuery.isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        正在加载结构化文档预览...
      </div>
    );
  }

  const preview = previewQuery.data;
  if (!preview) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
        暂无可预览内容
      </div>
    );
  }

  const isPpt = fileExt === '.pptx';

  // Group PPT units by slide number (page_no)
  const slidesMap = new Map<number, { main: SourceUnit[]; notes: SourceUnit[] }>();
  if (isPpt) {
    for (const unit of preview.units) {
      const bucket = slidesMap.get(unit.page_no) || { main: [], notes: [] };
      if (unit.unit_type === 'slide_notes') bucket.notes.push(unit);
      else bucket.main.push(unit);
      slidesMap.set(unit.page_no, bucket);
    }
  }

  return (
    <div className="flex h-full flex-col bg-canvas">
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-elevated px-3.5 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          {isPpt ? (
            <Presentation className="h-4 w-4 shrink-0 text-amber-500" strokeWidth={1.6} aria-hidden="true" />
          ) : (
            <FileText className="h-4 w-4 shrink-0 text-blue-500" strokeWidth={1.6} aria-hidden="true" />
          )}
          <span className="truncate font-medium text-foreground">{preview.name}</span>
          <Badge variant="neutral" className="font-mono tabular-nums">
            {isPpt ? `${preview.page_count} 页幻灯片` : `约 ${preview.page_count} 页`}
          </Badge>
        </div>
        <span className="text-[11px] text-muted-foreground">
          支持点击右栏引用气泡精准定位与高亮
        </span>
      </div>

      {/* Document Content */}
      <div className="flex-1 overflow-y-auto p-6">
        {isPpt ? (
          <div className="mx-auto max-w-3xl space-y-5">
            {Array.from(slidesMap.entries())
              .sort(([a], [b]) => a - b)
              .map(([slideNo, group]) => (
                <div key={slideNo} className="space-y-2">
                  {group.main.map((unit) => {
                    const active = highlightedUnitId === unit.unit_id;
                    return (
                      <div
                        key={unit.unit_id}
                        ref={(el) => {
                          if (el) unitRefs.current.set(unit.unit_id, el);
                          else unitRefs.current.delete(unit.unit_id);
                        }}
                        data-unit-id={unit.unit_id}
                        className={cn(
                          'relative flex aspect-[16/9] flex-col justify-between rounded-lg border border-border bg-elevated p-7 shadow-subtle transition-all',
                          active && 'unit-highlight-active animate-citation-pulse'
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold text-accent">
                            {unit.anchor_code}
                          </span>
                          <Badge variant="neutral" className="font-mono">
                            Slide {slideNo}
                          </Badge>
                        </div>

                        <div className="my-auto py-3">
                          <h3 className="mb-3 text-base font-semibold text-foreground">
                            {unit.heading_path}
                          </h3>
                          <div className="whitespace-pre-wrap text-sm leading-relaxed text-secondary-foreground">
                            {unit.content}
                          </div>
                        </div>

                        <div className="flex items-center justify-between border-t border-border/60 pt-2 text-[10.5px] text-muted-foreground">
                          <span>{preview.name}</span>
                          {active && (
                            <span className="inline-flex items-center gap-1 font-medium text-warning">
                              <Crosshair className="h-3 w-3" aria-hidden="true" />
                              引用溯源定位命中
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {group.notes.map((noteUnit) => {
                    const active = highlightedUnitId === noteUnit.unit_id;
                    return (
                      <div
                        key={noteUnit.unit_id}
                        ref={(el) => {
                          if (el) unitRefs.current.set(noteUnit.unit_id, el);
                          else unitRefs.current.delete(noteUnit.unit_id);
                        }}
                        className={cn(
                          'flex items-start gap-2 rounded-md border border-border bg-sidebar px-3.5 py-2.5 text-xs text-secondary-foreground',
                          active && 'unit-highlight-active'
                        )}
                      >
                        <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
                        <div>
                          <span className="font-medium text-foreground">演讲者备注：</span>
                          {noteUnit.content}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
          </div>
        ) : (
          /* Word (.docx) & Structured Text Paper Sheet */
          <div className="mx-auto max-w-3xl rounded-lg border border-border bg-elevated px-8 py-7 shadow-subtle space-y-5">
            {preview.units.map((unit) => {
              const active = highlightedUnitId === unit.unit_id;
              return (
                <div
                  key={unit.unit_id}
                  ref={(el) => {
                    if (el) unitRefs.current.set(unit.unit_id, el);
                    else unitRefs.current.delete(unit.unit_id);
                  }}
                  data-unit-id={unit.unit_id}
                  className={cn(
                    'rounded-md border border-transparent p-3 -mx-3 transition-colors',
                    active && 'unit-highlight-active animate-citation-pulse'
                  )}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-foreground">{unit.heading_path}</h3>
                    <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      {unit.anchor_code} · P.{unit.page_no}
                    </span>
                  </div>
                  <div className="nb-prose text-xs">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{unit.content}</ReactMarkdown>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
