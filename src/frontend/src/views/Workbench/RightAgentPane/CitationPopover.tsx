import { useState } from 'react';
import { Crosshair, FileText, Presentation } from 'lucide-react';
import type { CitationObject } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface CitationPopoverProps {
  citation: CitationObject;
}

export function CitationPopover({ citation }: CitationPopoverProps) {
  const { jumpToCitation } = useWorkbenchStore();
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
          aria-label={`引用 [${citation.index}] ${citation.document_name} 第 ${citation.page_no} 页，点击跳转并高亮原文`}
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
        className="w-80 p-3 space-y-2"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {citation.file_ext === '.pptx' ? (
              <Presentation className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
            ) : (
              <FileText
                className={`h-3.5 w-3.5 shrink-0 ${
                  citation.file_ext === '.pdf' ? 'text-rose-500' : 'text-blue-500'
                }`}
                aria-hidden="true"
              />
            )}
            <span className="truncate text-xs font-semibold text-foreground">
              {citation.document_name}
            </span>
          </div>
          <Badge variant="accent" className="font-mono text-[10px]">
            {citation.anchor_code} · P.{citation.page_no}
          </Badge>
        </div>

        {citation.heading_path && (
          <div className="truncate text-[11px] font-medium text-secondary-foreground">
            {citation.heading_path}
          </div>
        )}

        <blockquote className="rounded border-l-2 border-accent bg-canvas px-2.5 py-1.5 text-[11.5px] leading-relaxed text-foreground/90">
          {citation.excerpt}
        </blockquote>

        <div className="flex items-center justify-between pt-0.5">
          <span className="text-[10.5px] text-muted-foreground">
            {citation.bbox ? '支持 PDF 精确坐标框高亮' : '支持原文锚点滚动高亮'}
          </span>
          <Button size="xs" onClick={handleJump}>
            <Crosshair className="h-3 w-3" aria-hidden="true" />
            定位原文
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
