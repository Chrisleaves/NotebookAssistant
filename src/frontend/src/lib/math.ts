import katex from 'katex';

/**
 * Normalizes LaTeX delimiters (`\(...\)` -> `$...$`, `\[...\]` -> `$$...$$`)
 * outside fenced/inline code blocks so `remark-math` + KaTeX renders math emitted
 * by any LLM provider consistently.
 */
export function normalizeLatexDelimiters(input: string): string {
  if (!input || (!input.includes('\\(') && !input.includes('\\['))) {
    return input;
  }

  // Preserve fenced code blocks and inline code spans untouched
  const codeSegments: string[] = [];
  const masked = input.replace(/(```[\s\S]*?```|`[^`\n]+`)/g, (match) => {
    const idx = codeSegments.push(match) - 1;
    return `@@NA_CODE_SEG_${idx}@@`;
  });

  const normalized = masked
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `\n$$\n${inner.trim()}\n$$\n`)
    .replace(/\\\((.+?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);

  return normalized.replace(/@@NA_CODE_SEG_(\d+)@@/g, (_m, idxStr: string) => {
    return codeSegments[Number(idxStr)] ?? '';
  });
}

export interface MathSegment {
  type: 'text' | 'inline-math' | 'display-math';
  value: string;
}

/**
 * Splits a plain string into text and LaTeX math segments for inline components
 * (Studio flashcards, quiz options, mindmap labels, etc.).
 */
export function splitMathSegments(raw: string): MathSegment[] {
  const text = normalizeLatexDelimiters(raw);
  if (!text.includes('$')) {
    return [{ type: 'text', value: text }];
  }

  const out: MathSegment[] = [];
  const regex = /\$\$([\s\S]+?)\$\$|\$([^\n$]+?)\$/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const start = match.index;
    const isDisplay = match[1] !== undefined;
    const body = (isDisplay ? match[1] : match[2] || '').trim();

    // Guard against currency values like "$100 to $200" where body starts with whitespace or looks purely numeric
    if (!isDisplay && (!body || /^\d+([.,]\d+)?$/.test(body))) {
      continue;
    }

    if (start > lastIdx) {
      out.push({ type: 'text', value: text.slice(lastIdx, start) });
    }
    out.push({
      type: isDisplay ? 'display-math' : 'inline-math',
      value: body,
    });
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < text.length) {
    out.push({ type: 'text', value: text.slice(lastIdx) });
  }
  return out.length > 0 ? out : [{ type: 'text', value: text }];
}

export function renderKatexHtml(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return tex;
  }
}
