import { RangeSetBuilder, StateEffect, StateField, type EditorSelection } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { fetchNoteAssetObjectUrl } from '@/api/endpoints/tree';
import { renderKatexHtml } from '@/lib/math';

export interface LivePreviewContext {
  notebookId: string;
  getNoteDir: () => string;
  onOpenWikilink: (targetRaw: string) => void;
  onOpenAttachment: (relPath: string, filename: string) => void;
}

export interface RevealedImageRange {
  from: number;
  to: number;
}

/**
 * Only double-clicking an inline image dispatches this effect to reveal its raw
 * `![alt](src)` syntax (hiding the image preview while editing). Clicking any
 * blank area, blurring the editor, moving the cursor outside the syntax span,
 * or pressing Escape/Enter immediately collapses it back to pure image mode.
 */
export const setRevealedImageRange = StateEffect.define<RevealedImageRange | null>();

export const revealedImageRangeField = StateField.define<RevealedImageRange | null>({
  create() {
    return null;
  },
  update(value, tr) {
    let next = value;
    if (next !== null && tr.docChanged) {
      let insertedNewline = false;
      tr.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => {
        if (inserted.toString().includes('\n')) {
          insertedNewline = true;
        }
      });
      if (insertedNewline) {
        next = null;
      } else {
        const mappedFrom = tr.changes.mapPos(next.from, -1);
        const mappedTo = tr.changes.mapPos(next.to, 1);
        next = mappedFrom < mappedTo ? { from: mappedFrom, to: mappedTo } : null;
      }
    }
    for (const eff of tr.effects) {
      if (eff.is(setRevealedImageRange)) {
        next = eff.value;
      }
    }
    // Auto-collapse syntax back to pure image once selection leaves [from, to]
    if (next !== null && tr.selection) {
      const { from: selFrom, to: selTo } = tr.selection.main;
      if (selFrom < next.from || selTo > next.to) {
        next = null;
      }
    }
    return next;
  },
});

function isRangeTouched(selection: EditorSelection, from: number, to: number): boolean {
  for (const range of selection.ranges) {
    if (range.from <= to && range.to >= from) {
      return true;
    }
  }
  return false;
}

function resolveRelativeAssetPath(noteDir: string, rawSrc: string): string {
  let decoded = rawSrc.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Keep raw string if malformed percent-encoding
  }
  decoded = decoded.replace(/\\/g, '/').replace(/^\.\//, '');
  if (decoded.startsWith('notes/')) return decoded;
  const base = noteDir.replace(/\\/g, '/').replace(/\/+$/, '');
  return base ? `${base}/${decoded}` : `notes/${decoded}`;
}

class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-lp-bullet';
    span.textContent = '•';
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
  eq(): boolean {
    return true;
  }
}

class HrWidget extends WidgetType {
  toDOM(): HTMLElement {
    const hr = document.createElement('span');
    hr.className = 'cm-lp-hr';
    hr.setAttribute('aria-hidden', 'true');
    return hr;
  }
  eq(): boolean {
    return true;
  }
}

class TaskCheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly markerPos: number
  ) {
    super();
  }

  eq(other: TaskCheckboxWidget): boolean {
    return other.checked === this.checked && other.markerPos === this.markerPos;
  }

  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.checked;
    input.className = 'cm-lp-task-checkbox';
    input.setAttribute('aria-label', this.checked ? '已完成任务' : '未完成任务');
    input.onmousedown = (e) => e.preventDefault();
    input.onchange = () => {
      const nextChar = input.checked ? 'x' : ' ';
      view.dispatch({
        changes: { from: this.markerPos, to: this.markerPos + 1, insert: nextChar },
      });
    };
    return input;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class NoteImageWidget extends WidgetType {
  constructor(
    readonly notebookId: string,
    readonly relPath: string,
    readonly rawSrc: string,
    readonly altText: string,
    readonly spanFrom: number,
    readonly spanTo: number
  ) {
    super();
  }

  eq(other: NoteImageWidget): boolean {
    return (
      other.notebookId === this.notebookId &&
      other.relPath === this.relPath &&
      other.rawSrc === this.rawSrc &&
      other.altText === this.altText
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'cm-lp-image-card';
    wrap.dataset.testid = 'cm-live-image';
    wrap.title = '双击图片编辑引用语法';

    const img = document.createElement('img');
    img.alt = this.altText || this.relPath;
    img.className = 'cm-lp-image';
    img.loading = 'lazy';
    img.draggable = false;

    const status = document.createElement('span');
    status.className = 'cm-lp-image-placeholder';
    status.textContent = `加载图片：${this.altText || this.relPath}...`;
    wrap.appendChild(status);

    const directUrl = /^(https?:|data:|blob:)/i.test(this.rawSrc.trim())
      ? this.rawSrc.trim()
      : null;

    const mountImg = (srcUrl: string | null) => {
      if (!srcUrl) {
        status.textContent = `无法加载图片：${this.altText || this.rawSrc}`;
        return;
      }
      img.src = srcUrl;
      img.onload = () => {
        if (status.parentNode === wrap) status.remove();
      };
      img.onerror = () => {
        status.textContent = `无法加载图片：${this.altText || this.rawSrc}`;
      };
      wrap.insertBefore(img, status);
    };

    if (directUrl) {
      mountImg(directUrl);
    } else {
      void fetchNoteAssetObjectUrl(this.notebookId, this.relPath).then(mountImg);
    }

    // Prevent single-click on the image from jumping into syntax-edit mode
    wrap.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    wrap.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };

    // Double-clicking the image switches to pure Markdown `![alt](src)` syntax (hides the image)
    wrap.ondblclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(wrap);
      const safePos = Math.min(
        Number.isFinite(pos) ? pos : this.spanFrom,
        view.state.doc.length
      );
      const line = view.state.doc.lineAt(safePos);
      let matchFrom = Math.min(this.spanFrom, view.state.doc.length);
      let matchTo = Math.min(this.spanTo, view.state.doc.length);
      IMAGE_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = IMAGE_RE.exec(line.text)) !== null) {
        const s = line.from + m.index;
        const end = s + m[0].length;
        if (safePos >= s && safePos <= end) {
          matchFrom = s;
          matchTo = end;
          break;
        }
      }
      const anchor = Math.min(matchFrom + 2, matchTo);
      view.dispatch({
        effects: setRevealedImageRange.of({ from: matchFrom, to: matchTo }),
        selection: { anchor },
      });
      view.focus();
    };

    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class KatexMathWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly displayMode: boolean
  ) {
    super();
  }

  eq(other: KatexMathWidget): boolean {
    return other.tex === this.tex && other.displayMode === this.displayMode;
  }

  toDOM(): HTMLElement {
    const el = document.createElement(this.displayMode ? 'div' : 'span');
    el.className = this.displayMode
      ? 'cm-lp-math-block my-2 overflow-x-auto text-center'
      : 'cm-lp-math-inline inline-block align-baseline';
    el.innerHTML = renderKatexHtml(this.tex, this.displayMode);
    return el;
  }
}

class NoteAttachmentWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly relPath: string,
    readonly onOpen: (relPath: string, filename: string) => void
  ) {
    super();
  }

  eq(other: NoteAttachmentWidget): boolean {
    return other.label === this.label && other.relPath === this.relPath;
  }

  toDOM(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cm-lp-attachment-chip';
    btn.dataset.testid = 'cm-live-attachment';
    btn.title = `打开附件：${this.label}`;
    btn.textContent = `📎 ${this.label}`;
    btn.onmousedown = (e) => e.preventDefault();
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onOpen(this.relPath, this.label);
    };
    return btn;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

interface DecoEntry {
  from: number;
  to: number;
  side: number;
  kind: 'line' | 'mark' | 'replace' | 'widget';
  deco: Decoration;
}

const HEADING_RE = /^(#{1,6})(\s+)(.*)$/;
const BLOCKQUOTE_RE = /^(>\s?)/;
const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const TASK_RE = /^(\s*[-*+]\s+)(\[([ xX])\])(\s+)/;
const UL_RE = /^(\s*)([-*+])(\s+)/;
const IMAGE_RE = /!\[([^\]]*)\]\(([^)\n]+)\)/g;
const LINK_RE = /(?<!!)\[([^\]]+)\]\(([^)\n]+)\)/g;
const WIKILINK_RE = /\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g;
const INLINE_CODE_RE = /`([^`\n]+)`/g;
const BOLD_RE = /(\*\*|__)(?=\S)([^\n]*?\S)\1/g;
const STRIKE_RE = /(~~)(?=\S)([^\n]*?\S)\1/g;
const ITALIC_RE = /(?<!\*)\*(?!\*)([^\n*]+?)(?<!\*)\*(?!\*)/g;

const hideMarkerDeco = Decoration.replace({});
const strongMark = Decoration.mark({ class: 'cm-lp-strong' });
const emMark = Decoration.mark({ class: 'cm-lp-em' });
const strikeMark = Decoration.mark({ class: 'cm-lp-strike' });
const inlineCodeMark = Decoration.mark({ class: 'cm-lp-inline-code' });
const wikilinkMark = Decoration.mark({ class: 'cm-lp-wikilink' });
const linkMark = Decoration.mark({ class: 'cm-lp-link' });

function buildLivePreviewDecorations(view: EditorView, ctx: LivePreviewContext): DecorationSet {
  const { doc, selection } = view.state;
  const revealedImageRange = view.state.field(revealedImageRangeField, false) ?? null;
  const entries: DecoEntry[] = [];
  const replacedSpans: Array<{ from: number; to: number }> = [];

  const overlapsReplaced = (from: number, to: number) =>
    replacedSpans.some((s) => from < s.to && to > s.from);

  const addReplace = (from: number, to: number, deco: Decoration = hideMarkerDeco) => {
    if (from >= to || overlapsReplaced(from, to)) return;
    replacedSpans.push({ from, to });
    entries.push({ from, to, side: 0, kind: 'replace', deco });
  };

  // Track fenced code blocks across full doc up to last visible line
  const maxVisiblePos = view.visibleRanges.reduce((acc, r) => Math.max(acc, r.to), 0);
  const maxLineNo = Math.min(doc.lines, doc.lineAt(Math.min(maxVisiblePos, doc.length)).number);
  const fenceLines = new Set<number>();
  const fenceOpenCloseLines = new Set<number>();
  let inFence = false;
  for (let ln = 1; ln <= maxLineNo; ln++) {
    const text = doc.line(ln).text.trim();
    if (text.startsWith('```') || text.startsWith('~~~')) {
      fenceOpenCloseLines.add(ln);
      fenceLines.add(ln);
      inFence = !inFence;
    } else if (inFence) {
      fenceLines.add(ln);
    }
  }

  const visitedLines = new Set<number>();
  const noteDir = ctx.getNoteDir();

  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = doc.lineAt(pos);
      if (visitedLines.has(line.number)) {
        pos = line.to + 1;
        continue;
      }
      visitedLines.add(line.number);

      const lineActive = isRangeTouched(selection, line.from, line.to);
      const text = line.text;

      // Fenced code blocks
      if (fenceLines.has(line.number)) {
        entries.push({
          from: line.from,
          to: line.from,
          side: -1,
          kind: 'line',
          deco: Decoration.line({
            class: fenceOpenCloseLines.has(line.number)
              ? 'cm-lp-codeblock-fence'
              : 'cm-lp-codeblock-line',
          }),
        });
        pos = line.to + 1;
        continue;
      }

      // Horizontal Rule
      if (HR_RE.test(text)) {
        if (!lineActive) {
          addReplace(line.from, line.to, Decoration.replace({ widget: new HrWidget() }));
        }
        pos = line.to + 1;
        continue;
      }

      // Headings (# .. ######)
      const hMatch = HEADING_RE.exec(text);
      if (hMatch) {
        const level = hMatch[1].length;
        entries.push({
          from: line.from,
          to: line.from,
          side: -1,
          kind: 'line',
          deco: Decoration.line({ class: `cm-lp-h${level}` }),
        });
        const prefixLen = hMatch[1].length + hMatch[2].length;
        if (!lineActive) {
          addReplace(line.from, line.from + prefixLen);
        }
      }

      // Blockquotes (> ...)
      const bqMatch = BLOCKQUOTE_RE.exec(text);
      if (bqMatch) {
        entries.push({
          from: line.from,
          to: line.from,
          side: -1,
          kind: 'line',
          deco: Decoration.line({ class: 'cm-lp-blockquote' }),
        });
        if (!lineActive) {
          addReplace(line.from, line.from + bqMatch[1].length);
        }
      }

      // Task checkbox (- [ ] / - [x]) or unordered bullet (- / *)
      const taskMatch = TASK_RE.exec(text);
      if (taskMatch) {
        const bulletStart = line.from;
        const boxStart = line.from + taskMatch[1].length;
        const boxEnd = boxStart + taskMatch[2].length;
        const checked = taskMatch[3].toLowerCase() === 'x';
        if (!isRangeTouched(selection, bulletStart, boxEnd)) {
          addReplace(
            bulletStart,
            boxEnd,
            Decoration.replace({ widget: new TaskCheckboxWidget(checked, boxStart + 1) })
          );
        }
        if (checked) {
          entries.push({
            from: line.from,
            to: line.from,
            side: -1,
            kind: 'line',
            deco: Decoration.line({ class: 'cm-lp-task-done' }),
          });
        }
      } else {
        const ulMatch = UL_RE.exec(text);
        if (ulMatch && !hMatch) {
          const markerFrom = line.from + ulMatch[1].length;
          const markerTo = markerFrom + ulMatch[2].length;
          if (!isRangeTouched(selection, markerFrom, markerTo)) {
            addReplace(markerFrom, markerTo, Decoration.replace({ widget: new BulletWidget() }));
          }
        }
      }

      // Inline images: ![alt](src)
      // Default: PURE IMAGE ONLY (no syntax).
      // Double-click image: PURE SYNTAX ONLY (no image).
      IMAGE_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      let hasCollapsedImageOnLine = false;
      while ((m = IMAGE_RE.exec(text)) !== null) {
        const start = line.from + m.index;
        const end = start + m[0].length;
        const alt = m[1] || '';
        const rawSrc = m[2].trim();
        const relPath = resolveRelativeAssetPath(noteDir, rawSrc);
        const explicitlyRevealed =
          revealedImageRange !== null &&
          start <= revealedImageRange.to &&
          end >= revealedImageRange.from;
        if (!explicitlyRevealed) {
          hasCollapsedImageOnLine = true;
          const widget = new NoteImageWidget(ctx.notebookId, relPath, rawSrc, alt, start, end);
          addReplace(start, end, Decoration.replace({ widget }));
        }
      }
      if (hasCollapsedImageOnLine && /^\s*!\[[^\]]*\]\([^)\n]+\)\s*$/.test(text)) {
        entries.push({
          from: line.from,
          to: line.from,
          side: -1,
          kind: 'line',
          deco: Decoration.line({ class: 'cm-lp-image-line' }),
        });
      }

      // Inline links / pasted non-image attachments: [label](href)
      LINK_RE.lastIndex = 0;
      while ((m = LINK_RE.exec(text)) !== null) {
        const start = line.from + m.index;
        const end = start + m[0].length;
        if (overlapsReplaced(start, end)) continue;
        const label = m[1];
        const href = m[2].trim();
        const touched = isRangeTouched(selection, start, end);
        const isLocalAttachment =
          !/^(https?:|mailto:)/i.test(href) && (href.includes('附件/') || href.includes('/'));
        if (!touched && isLocalAttachment) {
          const relPath = resolveRelativeAssetPath(noteDir, href);
          addReplace(
            start,
            end,
            Decoration.replace({
              widget: new NoteAttachmentWidget(label, relPath, ctx.onOpenAttachment),
            })
          );
        } else {
          entries.push({
            from: start + 1,
            to: start + 1 + label.length,
            side: 0,
            kind: 'mark',
            deco: linkMark,
          });
          if (!touched) {
            addReplace(start, start + 1);
            addReplace(start + 1 + label.length, end);
          }
        }
      }

      // Wikilinks: [[Target]] or [[Target|Alias]]
      WIKILINK_RE.lastIndex = 0;
      while ((m = WIKILINK_RE.exec(text)) !== null) {
        const start = line.from + m.index;
        const end = start + m[0].length;
        if (overlapsReplaced(start, end)) continue;
        const targetRaw = m[1];
        const alias = m[2];
        const touched = isRangeTouched(selection, start, end);
        const visibleFrom = alias ? start + 2 + targetRaw.length + 1 : start + 2;
        const visibleTo = end - 2;
        if (visibleFrom < visibleTo) {
          entries.push({
            from: visibleFrom,
            to: visibleTo,
            side: 0,
            kind: 'mark',
            deco: wikilinkMark,
          });
        }
        if (!touched) {
          addReplace(start, visibleFrom);
          addReplace(visibleTo, end);
        }
      }

      // Inline code: `code`
      INLINE_CODE_RE.lastIndex = 0;
      while ((m = INLINE_CODE_RE.exec(text)) !== null) {
        const start = line.from + m.index;
        const end = start + m[0].length;
        if (overlapsReplaced(start, end)) continue;
        entries.push({
          from: start + 1,
          to: end - 1,
          side: 0,
          kind: 'mark',
          deco: inlineCodeMark,
        });
        if (!isRangeTouched(selection, start, end)) {
          addReplace(start, start + 1);
          addReplace(end - 1, end);
        }
      }

      // Inline & single-line display LaTeX math: $$...$$ or $...$
      const MATH_RE = /\$\$([^\n]+?)\$\$|\$([^\n$]+?)\$/g;
      while ((m = MATH_RE.exec(text)) !== null) {
        const start = line.from + m.index;
        const end = start + m[0].length;
        if (overlapsReplaced(start, end)) continue;
        const isDisplay = m[1] !== undefined;
        const tex = (isDisplay ? m[1] : m[2] || '').trim();
        if (!tex || (!isDisplay && /^\d+([.,]\d+)?$/.test(tex))) continue;
        if (!isRangeTouched(selection, start, end)) {
          addReplace(
            start,
            end,
            Decoration.replace({
              widget: new KatexMathWidget(tex, isDisplay),
            })
          );
        }
      }

      // Bold: **text** / __text__
      BOLD_RE.lastIndex = 0;
      while ((m = BOLD_RE.exec(text)) !== null) {
        const start = line.from + m.index;
        const end = start + m[0].length;
        if (overlapsReplaced(start, end)) continue;
        entries.push({ from: start + 2, to: end - 2, side: 0, kind: 'mark', deco: strongMark });
        if (!isRangeTouched(selection, start, end)) {
          addReplace(start, start + 2);
          addReplace(end - 2, end);
        }
      }

      // Strikethrough: ~~text~~
      STRIKE_RE.lastIndex = 0;
      while ((m = STRIKE_RE.exec(text)) !== null) {
        const start = line.from + m.index;
        const end = start + m[0].length;
        if (overlapsReplaced(start, end)) continue;
        entries.push({ from: start + 2, to: end - 2, side: 0, kind: 'mark', deco: strikeMark });
        if (!isRangeTouched(selection, start, end)) {
          addReplace(start, start + 2);
          addReplace(end - 2, end);
        }
      }

      // Italic: *text*
      ITALIC_RE.lastIndex = 0;
      while ((m = ITALIC_RE.exec(text)) !== null) {
        const start = line.from + m.index;
        const end = start + m[0].length;
        if (overlapsReplaced(start, end)) continue;
        entries.push({ from: start + 1, to: end - 1, side: 0, kind: 'mark', deco: emMark });
        if (!isRangeTouched(selection, start, end)) {
          addReplace(start, start + 1);
          addReplace(end - 1, end);
        }
      }

      pos = line.to + 1;
    }
  }

  entries.sort((a, b) => {
    if (a.from !== b.from) return a.from - b.from;
    const rank = (k: DecoEntry['kind']) =>
      k === 'line' ? 0 : k === 'replace' ? 1 : k === 'mark' ? 2 : 3;
    if (rank(a.kind) !== rank(b.kind)) return rank(a.kind) - rank(b.kind);
    return a.to - b.to;
  });

  const builder = new RangeSetBuilder<Decoration>();
  for (const item of entries) {
    try {
      builder.add(item.from, item.to, item.deco);
    } catch {
      // Guard against rare overlapping inline spans
    }
  }
  return builder.finish();
}

export function createObsidianLivePreviewExtension(ctx: LivePreviewContext) {
  return [
    revealedImageRangeField,
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        private readonly view: EditorView;
        private readonly onScrollMouseDown: (event: MouseEvent) => void;

        constructor(view: EditorView) {
          this.view = view;
          this.decorations = buildLivePreviewDecorations(view, ctx);
          this.onScrollMouseDown = (event: MouseEvent) => {
            const revealed = this.view.state.field(revealedImageRangeField, false) ?? null;
            if (revealed === null) return;
            const clickPos = this.view.posAtCoords({ x: event.clientX, y: event.clientY });
            if (
              clickPos === null ||
              clickPos < revealed.from ||
              clickPos > revealed.to ||
              !this.view.contentDOM.contains(event.target as Node)
            ) {
              this.view.dispatch({ effects: setRevealedImageRange.of(null) });
            }
          };
          // Attach on scrollDOM (capture) so clicking blank whitespace below .cm-content always collapses syntax
          view.scrollDOM.addEventListener('mousedown', this.onScrollMouseDown, true);
        }

        destroy() {
          this.view.scrollDOM.removeEventListener('mousedown', this.onScrollMouseDown, true);
        }

        update(update: ViewUpdate) {
          const prevRev = update.startState.field(revealedImageRangeField, false) ?? null;
          const nextRev = update.state.field(revealedImageRangeField, false) ?? null;
          const revealedChanged =
            prevRev !== nextRev &&
            (prevRev === null ||
              nextRev === null ||
              prevRev.from !== nextRev.from ||
              prevRev.to !== nextRev.to);
          if (update.docChanged || update.selectionSet || update.viewportChanged || revealedChanged) {
            this.decorations = buildLivePreviewDecorations(update.view, ctx);
          }
        }
      },
      {
        decorations: (v) => v.decorations,
        eventHandlers: {
          mousedown: (event, view) => {
            const revealed = view.state.field(revealedImageRangeField, false) ?? null;
            if (revealed !== null) {
              const clickPos = view.posAtCoords({ x: event.clientX, y: event.clientY });
              // Clicking blank whitespace (clickPos === null) or outside the revealed syntax range collapses it back to pure image
              if (clickPos === null || clickPos < revealed.from || clickPos > revealed.to) {
                view.dispatch({ effects: setRevealedImageRange.of(null) });
              }
            }

            const target = event.target as HTMLElement | null;
            if (!target?.closest?.('.cm-lp-wikilink')) return false;
            if (!(event.ctrlKey || event.metaKey)) return false;
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
            if (pos === null) return false;
            const line = view.state.doc.lineAt(pos);
            WIKILINK_RE.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = WIKILINK_RE.exec(line.text)) !== null) {
              const s = line.from + m.index;
              const e = s + m[0].length;
              if (pos >= s && pos <= e) {
                event.preventDefault();
                ctx.onOpenWikilink(m[1].trim());
                return true;
              }
            }
            return false;
          },
          blur: (_event, view) => {
            if (view.state.field(revealedImageRangeField, false) !== null) {
              view.dispatch({ effects: setRevealedImageRange.of(null) });
            }
            return false;
          },
          keydown: (event, view) => {
            if (
              event.key === 'Escape' &&
              view.state.field(revealedImageRangeField, false) !== null
            ) {
              event.preventDefault();
              view.dispatch({ effects: setRevealedImageRange.of(null) });
              return true;
            }
            return false;
          },
        },
      }
    ),
  ];
}
