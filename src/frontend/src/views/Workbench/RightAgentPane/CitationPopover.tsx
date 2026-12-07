import React, { useState } from 'react';
import { BookOpen, FileText, Presentation } from 'lucide-react';
import type { CitationObject } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface CitationPopoverProps {
  citation: CitationObject;
}

export const CitationPopover = React.memo(function CitationPopover({
  citation,
}: CitationPopoverProps) {
  const jumpToCitation = useWorkbenchStore((s) => s.jumpToCitation);
  const [open, setOpen] = useState(false);

  const handleJump = () => {
    jumpToCitation(citation);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            handleJump();
          }}
          onMouseEnter={() => setOpen(true)}
          onMouseLeave={() => setOpen(false)}
          aria-label={`引用 [${citation.index}] ${citation.document_name} 第 ${citation.page_no} 页，点击跳转至该页`}
          className="citation-badge-btn tabular-nums"
        >
          [{citation.index}]
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        className="w-80 p-3.5 space-y-2.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {citation.file_ext === '.pptx' ? (
              <Presentation className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            ) : (
              <FileText
                className={`h-4 w-4 shrink-0 ${
                  citation.file_ext === '.pdf' ? 'text-cinnabar' : 'text-accent'
                }`}
                aria-hidden="true"
              />
            )}
            <span className="truncate text-[13.5px] font-semibold text-foreground">
              {citation.document_name}
            </span>
          </div>
          <Badge variant="accent" className="font-mono shrink-0">
            第 {citation.page_no} 页
          </Badge>
        </div>

        {citation.heading_path && (
          <div className="truncate text-[12.5px] font-medium text-secondary-foreground">
            {citation.heading_path}
          </div>
        )}

        {citation.excerpt && (
          <blockquote className="rounded-lg border-l-2 border-accent bg-canvas px-3 py-2 text-[13px] leading-relaxed text-foreground/90">
            {citation.excerpt}
          </blockquote>
        )}

        <div className="flex items-center justify-between pt-0.5">
          <span className="text-[12px] text-muted-foreground">
            点击跳转至第 {citation.page_no} 页
          </span>
          <Button size="xs" onClick={handleJump}>
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            定位该页
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
});
