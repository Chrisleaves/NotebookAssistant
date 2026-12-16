import React, { useMemo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { CitationObject } from '@/api/types';
import { CitationPopover } from '@/views/Workbench/RightAgentPane/CitationPopover';

const REMARK_PLUGINS = [remarkGfm];

interface GroundedMarkdownProps {
  content: string;
  citations: CitationObject[];
}

function injectCitations(
  node: React.ReactNode,
  citationByIndex: Map<number, CitationObject>
): React.ReactNode {
  if (typeof node === 'string') {
    // Capture optional immediate trailing punctuation with the citation badge to prevent orphan punctuation wraps
    const parts = node.split(/(\[\d+\][。，、；：！？.,;:]?)/g);
    if (parts.length === 1) return node;
    return parts.map((part, idx) => {
      const m = /^\[(\d+)\]([。，、；：！？.,;:]?)$/.exec(part);
      if (m) {
        const num = Number(m[1]);
        const trailingPunct = m[2];
        const cit = citationByIndex.get(num);
        if (cit) {
          return (
            <span key={`${num}-${idx}`} className="inline-flex items-baseline whitespace-nowrap">
              <CitationPopover citation={cit} />
              {trailingPunct}
            </span>
          );
        }
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  }

  if (Array.isArray(node)) {
    return node.map((child, idx) => (
      <React.Fragment key={idx}>{injectCitations(child, citationByIndex)}</React.Fragment>
    ));
  }

  if (React.isValidElement<{ children?: React.ReactNode }>(node) && node.props.children) {
    return React.cloneElement(node, {
      ...node.props,
      children: injectCitations(node.props.children, citationByIndex),
    });
  }

  return node;
}

export const GroundedMarkdown = React.memo(function GroundedMarkdown({
  content,
  citations,
}: GroundedMarkdownProps) {
  const citationByIndex = useMemo(() => {
    const map = new Map<number, CitationObject>();
    for (const c of citations) {
      map.set(c.index, c);
    }
    return map;
  }, [citations]);

  const components = useMemo<Components>(
    () => ({
      p: ({ children }) => <p>{injectCitations(children, citationByIndex)}</p>,
      li: ({ children }) => <li>{injectCitations(children, citationByIndex)}</li>,
      blockquote: ({ children }) => (
        <blockquote>{injectCitations(children, citationByIndex)}</blockquote>
      ),
      td: ({ children }) => <td>{injectCitations(children, citationByIndex)}</td>,
    }),
    [citationByIndex]
  );

  return (
    <div className="nb-prose text-[0.885rem] leading-[1.68]">
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
});
