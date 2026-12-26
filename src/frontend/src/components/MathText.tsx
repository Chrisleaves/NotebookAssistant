import React, { useMemo } from 'react';
import { renderKatexHtml, splitMathSegments } from '@/lib/math';

interface MathTextProps {
  text: string;
  className?: string;
}

/**
 * Lightweight inline/display KaTeX text renderer for Studio flashcards, quiz items,
 * and Mindmap node labels. Preserves plain text with zero overhead when no `$`/`\(` exists.
 */
export const MathText = React.memo(function MathText({ text, className }: MathTextProps) {
  const segments = useMemo(() => splitMathSegments(text), [text]);

  if (segments.length === 1 && segments[0].type === 'text') {
    return className ? <span className={className}>{text}</span> : <>{text}</>;
  }

  return (
    <span className={className}>
      {segments.map((seg, idx) => {
        if (seg.type === 'text') {
          return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
        }
        const html = renderKatexHtml(seg.value, seg.type === 'display-math');
        if (seg.type === 'display-math') {
          return (
            <span
              key={idx}
              className="my-1.5 block overflow-x-auto"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        return (
          <span
            key={idx}
            className="inline-block align-baseline"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </span>
  );
});
