import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen } from 'lucide-react';
import type { CitationObject } from '@/api/types';
import { useI18n } from '@/i18n';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { FileTypeBadgeIcon } from '@/components/FileTypeBadgeIcon';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface CitationPopoverProps {
  citation: CitationObject;
}

const IMAGE_PAGE_SUFFIX_RE = /\s*[（(]图像页[)）]\s*$/u;
const GENERIC_PAGE_ONLY_RE = /^(?:第\s*\d+\s*页|slide\s*\d+|page\s*\d+)$/iu;
const IMAGE_PLACEHOLDER_EXCERPT_RE = /图像型页面|已随附第\s*\d+\s*页原图/u;

export const CitationPopover = React.memo(function CitationPopover({
  citation,
}: CitationPopoverProps) {
  const { t } = useI18n();
  const jumpToCitation = useWorkbenchStore((s) => s.jumpToCitation);
  const [open, setOpen] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const handleOpenHover = useCallback(() => {
    cancelClose();
    setOpen(true);
  }, [cancelClose]);

  const handleScheduleClose = useCallback(() => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
    }, 150);
  }, [cancelClose]);

  useEffect(() => cancelClose, [cancelClose]);

  const handleJump = () => {
    cancelClose();
    jumpToCitation(citation);
    setOpen(false);
  };

  const rawHeading = (citation.heading_path || '').replace(IMAGE_PAGE_SUFFIX_RE, '').trim();
  const displayHeading =
    rawHeading && !GENERIC_PAGE_ONLY_RE.test(rawHeading) ? rawHeading : '';
  const rawExcerpt = (citation.excerpt || '').trim();
  const displayExcerpt =
    rawExcerpt && !IMAGE_PLACEHOLDER_EXCERPT_RE.test(rawExcerpt) ? rawExcerpt : '';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            handleJump();
          }}
          onMouseEnter={handleOpenHover}
          onMouseLeave={handleScheduleClose}
          aria-label={`引用 [${citation.index}] ${citation.document_name} 第 ${citation.page_no} 页，点击跳转至该页`}
          className="citation-badge-btn tabular-nums"
        >
          [{citation.index}]
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        onMouseEnter={handleOpenHover}
        onMouseLeave={handleScheduleClose}
        className="w-80 p-3.5 space-y-2.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FileTypeBadgeIcon
              ext={citation.file_ext}
              name={citation.document_name}
              className="h-[1.25rem] w-[1.25rem] shrink-0"
            />
            <span className="truncate text-[13.5px] font-semibold text-foreground">
              {citation.document_name}
            </span>
          </div>
          <Badge variant="accent" className="font-mono shrink-0">
            {t('pdf.pageNo', { page: citation.page_no })}
          </Badge>
        </div>

        {displayHeading && (
          <div className="truncate text-[12.5px] font-medium text-secondary-foreground">
            {displayHeading}
          </div>
        )}

        {displayExcerpt && (
          <blockquote className="rounded-lg border-l-2 border-accent bg-canvas px-3 py-2 text-[13px] leading-relaxed text-foreground/90">
            {displayExcerpt}
          </blockquote>
        )}

        <div className="flex items-center justify-between pt-0.5">
          <span className="text-[12px] text-muted-foreground">
            {t('citation.jumpToPage', { page: citation.page_no })}
          </span>
          <Button size="xs" onClick={handleJump}>
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            {t('citation.locatePage')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
});
