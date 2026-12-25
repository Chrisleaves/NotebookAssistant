import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, placeholder as cmPlaceholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  ArrowUpRight,
  Columns2,
  Eye,
  Link2,
  Loader2,
  PenLine,
  Save,
} from 'lucide-react';
import { fetchNoteDetail, saveNoteContent } from '@/api/endpoints/tree';
import { ApiError, type TreeFileNode } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useContainerWidth } from '@/hooks/useContainerWidth';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

interface MarkdownEditorProps {
  notebookId: string;
  documentId: string;
  availableNotes: TreeFileNode[];
}

type ViewMode = 'edit' | 'split' | 'preview';

const TOKEN_HIGHLIGHT_STYLE = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--cm-heading)', fontWeight: '700' },
  { tag: tags.strong, color: 'var(--cm-strong)', fontWeight: '700' },
  { tag: tags.emphasis, color: 'var(--cm-emphasis)', fontStyle: 'italic' },
  { tag: tags.link, color: 'var(--cm-link)', textDecoration: 'underline' },
  { tag: tags.monospace, color: 'var(--cm-code)' },
  { tag: tags.quote, color: 'var(--cm-quote)', fontStyle: 'italic' },
  {
    tag: [tags.processingInstruction, tags.punctuation, tags.meta, tags.list, tags.squareBracket],
    color: 'var(--cm-meta)',
  },
]);

const CM_SYNTAX_HIGHLIGHT = syntaxHighlighting(TOKEN_HIGHLIGHT_STYLE);
const CM_BASE_KEYMAP = keymap.of([...defaultKeymap, ...historyKeymap]);
const CM_MARKDOWN_EXT = markdown();
const CM_LINE_NUMBERS = lineNumbers();
const CM_HISTORY = history();
const CM_PLACEHOLDER = cmPlaceholder(
  '开始编写 Markdown 笔记，输入 [[ 触发双链自动补全，按 Ctrl+S 保存...'
);

const CM_THEME = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: 'var(--cm-font-size, 16px)',
    backgroundColor: 'hsl(var(--surface-elevated))',
    color: 'hsl(var(--text-primary))',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.75',
    padding: '18px 10px',
  },
  '.cm-gutters': {
    backgroundColor: 'hsl(var(--surface-elevated))',
    color: 'hsl(var(--text-muted))',
    borderRight: '1px solid hsl(var(--border-subtle))',
    paddingRight: '6px',
  },
  '.cm-activeLineGutter, .cm-activeLine': {
    backgroundColor: 'hsl(var(--surface-muted) / 0.45)',
  },
  '.cm-cursor': {
    borderLeftColor: 'hsl(var(--accent-primary))',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-tooltip-autocomplete': {
    backgroundColor: 'hsl(var(--surface-elevated))',
    border: '1px solid hsl(var(--border-subtle))',
    borderRadius: '6px',
    boxShadow: 'var(--shadow-popover)',
    color: 'hsl(var(--text-primary))',
  },
});

const REMARK_PLUGINS = [remarkGfm];
const WIKILINK_RE = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

export function MarkdownEditor({ notebookId, documentId, availableNotes }: MarkdownEditorProps) {
  const queryClient = useQueryClient();
  const { setTabDirty, openDocumentTab } = useWorkbenchStore.getState();

  const [mode, setMode] = useState<ViewMode>('split');
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [mtimeNs, setMtimeNs] = useState<number | undefined>(undefined);
  const [conflictDetected, setConflictDetected] = useState(false);
  const [showLinksPanel, setShowLinksPanel] = useState(true);
  const { ref: containerRef, width: containerWidth } = useContainerWidth(760);
  const stackSplit = mode === 'split' && containerWidth < 580;

  const editorHostRef = useRef<HTMLDivElement | null>(null);
  const editorViewRef = useRef<EditorView | null>(null);
  const contentRef = useRef(content);
  contentRef.current = content;
  const loadedDocIdRef = useRef<string | null>(null);
  const savingRef = useRef(false);
  const forceAcceptRemoteRef = useRef(false);

  const noteQuery = useQuery({
    queryKey: ['note', notebookId, documentId],
    queryFn: () => fetchNoteDetail(notebookId, documentId),
  });

  useEffect(() => {
    if (!noteQuery.data) return;
    // Only overwrite local editor buffer on initial load, explicit conflict reload, or when clean
    const isFreshLoad = loadedDocIdRef.current !== documentId;
    if (isFreshLoad || forceAcceptRemoteRef.current || contentRef.current === savedContent) {
      loadedDocIdRef.current = documentId;
      forceAcceptRemoteRef.current = false;
      setContent(noteQuery.data.content);
      setSavedContent(noteQuery.data.content);
      setMtimeNs(noteQuery.data.mtime_ns);
      setTabDirty(documentId, false);
      setConflictDetected(false);
    }
  }, [noteQuery.data, documentId, savedContent, setTabDirty]);

  const isDirty = content !== savedContent;

  useEffect(() => {
    setTabDirty(documentId, isDirty);
  }, [documentId, isDirty, setTabDirty]);

  const saveMutation = useMutation({
    mutationFn: ({ nextContent, force }: { nextContent: string; force?: boolean }) =>
      saveNoteContent(notebookId, documentId, {
        content: nextContent,
        expected_mtime_ns: force ? undefined : mtimeNs,
      }),
    onSuccess: (updated, vars) => {
      setSavedContent(updated.content);
      setMtimeNs(updated.mtime_ns);
      // Preserve any characters typed while PUT /notes was in flight
      const stillMatchesSaved = contentRef.current === vars.nextContent;
      if (stillMatchesSaved) {
        setTabDirty(documentId, false);
      }
      setConflictDetected(false);
      queryClient.setQueryData(['note', notebookId, documentId], updated);
      pushToast('笔记已原子保存并刷新双链索引', 'success');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        setConflictDetected(true);
        pushToast('检测到外部编辑器修改冲突', 'warning', '请选择保留外部版本或覆盖保存');
        return;
      }
      pushToast('保存笔记失败', 'error', (err as Error).message);
    },
    onSettled: () => {
      savingRef.current = false;
    },
  });

  const handleSave = useCallback(
    (force = false) => {
      if (savingRef.current || saveMutation.isPending) return;
      if (!force && contentRef.current === savedContent) return;
      savingRef.current = true;
      saveMutation.mutate({ nextContent: contentRef.current, force });
    },
    [saveMutation, savedContent]
  );

  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;

  // Wikilink [[ autocomplete source backed by ref so tree updates never recreate EditorView
  const noteCompletions = useMemo(
    () =>
      availableNotes.map((n) => ({
        label: n.name.replace(/\.md$/i, ''),
        detail: n.rel_path,
        type: 'text',
      })),
    [availableNotes]
  );
  const noteCompletionsRef = useRef(noteCompletions);
  noteCompletionsRef.current = noteCompletions;

  const wikilinkSource = useCallback((context: CompletionContext): CompletionResult | null => {
    const match = context.matchBefore(/\[\[[^\]\n]*$/);
    if (!match) return null;
    const typed = match.text.slice(2).toLowerCase();
    const options = noteCompletionsRef.current
      .filter((o) => !typed || o.label.toLowerCase().includes(typed))
      .map((o) => ({
        label: o.label,
        detail: o.detail,
        apply: `${o.label}]]`,
      }));
    return {
      from: match.from + 2,
      options,
    };
  }, []);

  const noteReady = !noteQuery.isLoading && Boolean(noteQuery.data);
  const editorVisible = mode !== 'preview';
  const lastEmittedDocRef = useRef<string | null>(null);

  // Mount CodeMirror 6 instance once note container is rendered; preserve instance across edit <-> split
  useEffect(() => {
    if (!noteReady || !editorVisible || !editorHostRef.current) return;

    const saveShortcut = keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          handleSaveRef.current(false);
          return true;
        },
      },
    ]);

    lastEmittedDocRef.current = contentRef.current;

    const state = EditorState.create({
      doc: contentRef.current,
      extensions: [
        CM_LINE_NUMBERS,
        CM_HISTORY,
        CM_MARKDOWN_EXT,
        CM_SYNTAX_HIGHLIGHT,
        EditorView.lineWrapping,
        CM_PLACEHOLDER,
        autocompletion({ override: [wikilinkSource] }),
        saveShortcut,
        CM_BASE_KEYMAP,
        CM_THEME,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const nextDoc = update.state.doc.toString();
            lastEmittedDocRef.current = nextDoc;
            setContent(nextDoc);
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: editorHostRef.current });
    editorViewRef.current = view;

    return () => {
      view.destroy();
      editorViewRef.current = null;
    };
  }, [noteReady, documentId, editorVisible, wikilinkSource]);

  // Sync external reload into CM6 doc if needed (skip internal keystrokes via lastEmittedDocRef)
  useEffect(() => {
    const view = editorViewRef.current;
    if (!view) return;
    if (lastEmittedDocRef.current === content) return;
    lastEmittedDocRef.current = content;
    const currentDoc = view.state.doc.toString();
    if (currentDoc !== content) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: content },
      });
    }
  }, [content]);

  // Global Ctrl+S fallback when focus is in Preview pane (respects CodeMirror defaultPrevented & pane focus)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        const rootEl = containerRef.current;
        const active = document.activeElement;
        if (rootEl && active && active !== document.body && !rootEl.contains(active)) {
          return;
        }
        e.preventDefault();
        handleSave(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave, containerRef]);

  const handleOpenLinkedNote = (targetDocId: string | null, label: string) => {
    if (!targetDocId) {
      pushToast(`双链目标「${label}」尚未创建`, 'info', '可在左栏 Notes 中新建同名笔记');
      return;
    }
    const found = availableNotes.find((n) => n.id === targetDocId);
    openDocumentTab({
      documentId: targetDocId,
      title: found?.name || `${label}.md`,
      zone: 'notes',
      fileExt: '.md',
      relPath: found?.rel_path || `notes/${label}.md`,
    });
  };

  const deferredContent = useDeferredValue(content);

  // Render [[wikilinks]] cleanly in markdown preview
  const previewMarkdown = useMemo(
    () =>
      deferredContent.replace(
        WIKILINK_RE,
        (_m, target, alias) => `**\`[[${alias || target}]]\`**`
      ),
    [deferredContent]
  );

  if (noteQuery.isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        加载 Markdown 笔记...
      </div>
    );
  }

  if (noteQuery.isError && !noteQuery.data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <AlertTriangle className="h-6 w-6 text-warning" aria-hidden="true" />
        <div className="text-[14px] font-medium text-foreground">笔记加载失败</div>
        <p className="max-w-sm text-[12.5px] text-muted-foreground">
          {(noteQuery.error as Error | null)?.message || '无法读取本地 Markdown 文件'}
        </p>
        <Button size="sm" variant="outline" onClick={() => void noteQuery.refetch()}>
          重试
        </Button>
      </div>
    );
  }

  const outgoing = noteQuery.data?.outgoing_links ?? [];
  const backlinks = noteQuery.data?.backlinks ?? [];

  return (
    <div ref={containerRef} className="flex h-full min-w-0 flex-col bg-elevated">
      {/* Toolbar */}
      <div className="flex min-h-[40px] flex-wrap shrink-0 items-center justify-between gap-2 border-b border-border bg-canvas/75 px-3.5 py-1">
        <div className="flex items-center gap-2 min-w-0">
          <span className="truncate font-mono text-[12px] text-muted-foreground">
            {noteQuery.data?.rel_path}
          </span>
          {isDirty ? (
            <Badge variant="warning">未保存</Badge>
          ) : (
            <Badge variant="neutral">已同步</Badge>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="inline-flex rounded-md border border-border bg-sidebar p-0.5">
            {(
              [
                { id: 'edit', label: '编辑', icon: PenLine },
                { id: 'split', label: '分屏', icon: Columns2 },
                { id: 'preview', label: '阅读', icon: Eye },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded px-2.5 py-1 text-[12.5px] font-medium transition-colors cursor-pointer',
                    mode === opt.id
                      ? 'bg-elevated text-foreground shadow-subtle'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Icon className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                  {opt.label}
                </button>
              );
            })}
          </div>

          <Button
            size="xs"
            variant={showLinksPanel ? 'secondary' : 'ghost'}
            onClick={() => setShowLinksPanel((v) => !v)}
            title="切换双链与反向链接面板"
          >
            <Link2 className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
            双链 ({outgoing.length + backlinks.length})
          </Button>

          <Button
            size="xs"
            variant={isDirty ? 'default' : 'outline'}
            disabled={!isDirty || saveMutation.isPending}
            onClick={() => handleSave(false)}
          >
            {saveMutation.isPending ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
            )}
            保存
          </Button>
        </div>
      </div>

      {/* External Conflict Banner */}
      {conflictDetected && (
        <div className="flex items-center justify-between gap-2 border-b border-warning-border bg-warning-bg px-3 py-2 text-xs text-warning">
          <span className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            检测到外部软件（如 Obsidian/VSCode）修改了此文件。
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              onClick={async () => {
                forceAcceptRemoteRef.current = true;
                try {
                  const res = await noteQuery.refetch();
                  if (res.data) {
                    loadedDocIdRef.current = documentId;
                    setContent(res.data.content);
                    setSavedContent(res.data.content);
                    setMtimeNs(res.data.mtime_ns);
                    setTabDirty(documentId, false);
                    setConflictDetected(false);
                  }
                } finally {
                  forceAcceptRemoteRef.current = false;
                }
              }}
            >
              加载外部最新版
            </Button>
            <Button size="xs" variant="destructive" onClick={() => handleSave(true)}>
              强制覆盖保存
            </Button>
          </div>
        </div>
      )}

      {/* Main Editor + Preview Area */}
      <div className={cn('flex min-h-0 flex-1 overflow-hidden', stackSplit && 'flex-col')}>
        {mode !== 'preview' && (
          <div
            ref={editorHostRef}
            className={cn(
              'min-w-0 overflow-hidden',
              mode === 'split'
                ? stackSplit
                  ? 'h-1/2 w-full border-b border-border'
                  : 'h-full w-1/2 border-r border-border'
                : 'h-full w-full'
            )}
          />
        )}

        {mode !== 'edit' && (
          <div
            className={cn(
              'min-w-0 overflow-y-auto px-7 py-6 bg-elevated',
              mode === 'split' ? (stackSplit ? 'h-1/2 w-full' : 'h-full w-1/2') : 'h-full w-full'
            )}
          >
            <article className="nb-prose mx-auto max-w-[72ch]">
              <ReactMarkdown remarkPlugins={REMARK_PLUGINS}>{previewMarkdown}</ReactMarkdown>
            </article>
          </div>
        )}
      </div>

      {/* Collapsible Wikilinks & Backlinks Drawer */}
      {showLinksPanel && (
        <div className="max-h-44 shrink-0 overflow-y-auto border-t border-border bg-sidebar/75 px-4 py-3 pb-4 text-[13px]">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-secondary-foreground">
                <ArrowUpRight className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                出链 Outgoing Links ({outgoing.length})
              </div>
              {outgoing.length === 0 ? (
                <p className="text-[12.5px] text-muted-foreground">
                  在正文中输入 <code>[[笔记名]]</code> 建立知识双链
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {outgoing.map((link, idx) => (
                    <button
                      key={`${link.target_raw}-${idx}`}
                      type="button"
                      onClick={() => handleOpenLinkedNote(link.target_doc_id, link.target_raw)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[12px] transition-colors cursor-pointer',
                        link.target_doc_id
                          ? 'border-accent/30 bg-accent-soft text-accent hover:bg-accent hover:text-accent-foreground'
                          : 'border-dashed border-border-strong bg-elevated text-muted-foreground'
                      )}
                    >
                      [[{link.target_raw}]]
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-secondary-foreground">
                <Link2 className="h-3.5 w-3.5 text-grounding-zeroloss" aria-hidden="true" />
                反向链接 Backlinks ({backlinks.length})
              </div>
              {backlinks.length === 0 ? (
                <p className="text-[12.5px] text-muted-foreground">暂无其他笔记引用当前文档</p>
              ) : (
                <div className="space-y-1.5">
                  {backlinks.map((bl, idx) => (
                    <button
                      key={`${bl.source_doc_id}-${idx}`}
                      type="button"
                      onClick={() => handleOpenLinkedNote(bl.source_doc_id, bl.source_title)}
                      className="block w-full rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-left hover:border-accent/40 transition-colors cursor-pointer"
                    >
                      <div className="font-medium text-[12.5px] text-accent">{bl.source_title}</div>
                      <div className="truncate text-[12px] text-muted-foreground">
                        {bl.snippet}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
