import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import {
  AlertTriangle,
  ArrowUpRight,
  Bold,
  CheckSquare,
  Clipboard,
  ClipboardType,
  Code2,
  Copy,
  FileDown,
  Link2,
  Loader2,
  Paperclip,
  Save,
  Scissors,
} from 'lucide-react';
import {
  exportNoteToPdf,
  fetchNoteDetail,
  resolveNodePath,
  saveNoteContent,
  uploadNoteAttachment,
} from '@/api/endpoints/tree';
import { openWithDefaultApp } from '@/api/tauriBridge';
import { ApiError, type TreeFileNode } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import {
  createObsidianLivePreviewExtension,
  setRevealedImageLine,
} from '@/views/Workbench/CenterCanvasPane/obsidianLivePreview';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/menu';
import { pushToast } from '@/components/ui/toast';

interface MarkdownEditorProps {
  notebookId: string;
  documentId: string;
  availableNotes: TreeFileNode[];
}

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
const CM_HISTORY = history();
const CM_PLACEHOLDER = cmPlaceholder(
  '开始编写笔记… 直接回车换行，选中文字显示语法，支持粘贴图片/文件，输入 [[ 建立双链'
);

const CM_LIVE_PREVIEW_THEME = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '1rem',
    backgroundColor: 'hsl(var(--surface-elevated))',
    color: 'hsl(var(--text-primary))',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font-sans)',
    lineHeight: '1.8',
    padding: '24px 32px 64px 32px',
    overflow: 'auto',
  },
  '.cm-content': {
    maxWidth: '820px',
    margin: '0 auto',
    caretColor: 'hsl(var(--accent-primary))',
  },
  '.cm-line': {
    padding: '2px 0',
  },
  '.cm-activeLine': {
    backgroundColor: 'hsl(var(--surface-muted) / 0.35)',
    borderRadius: '4px',
  },
  '.cm-cursor': {
    borderLeftColor: 'hsl(var(--accent-primary))',
    borderLeftWidth: '2px',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-tooltip-autocomplete': {
    backgroundColor: 'hsl(var(--surface-elevated))',
    border: '1px solid hsl(var(--border-subtle))',
    borderRadius: '8px',
    boxShadow: 'var(--shadow-popover)',
    color: 'hsl(var(--text-primary))',
  },
  '.cm-lp-h1': {
    fontSize: '1.78em',
    fontWeight: '700',
    lineHeight: '1.35',
    paddingTop: '10px',
    paddingBottom: '6px',
    marginBottom: '6px',
    borderBottom: '1px solid hsl(var(--border-subtle))',
    color: 'var(--cm-heading)',
  },
  '.cm-lp-h2': {
    fontSize: '1.42em',
    fontWeight: '700',
    lineHeight: '1.4',
    paddingTop: '10px',
    paddingBottom: '3px',
    color: 'var(--cm-heading)',
  },
  '.cm-lp-h3': {
    fontSize: '1.2em',
    fontWeight: '650',
    lineHeight: '1.45',
    paddingTop: '8px',
    paddingBottom: '2px',
    color: 'var(--cm-heading)',
  },
  '.cm-lp-h4, .cm-lp-h5, .cm-lp-h6': {
    fontSize: '1.06em',
    fontWeight: '600',
    lineHeight: '1.5',
    paddingTop: '6px',
    color: 'var(--cm-heading)',
  },
  '.cm-lp-strong': {
    fontWeight: '700',
    color: 'var(--cm-strong)',
  },
  '.cm-lp-em': {
    fontStyle: 'italic',
    color: 'var(--cm-emphasis)',
  },
  '.cm-lp-strike': {
    textDecoration: 'line-through',
    opacity: '0.68',
  },
  '.cm-lp-inline-code': {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.88em',
    backgroundColor: 'hsl(var(--accent-soft))',
    color: 'hsl(var(--accent-primary))',
    padding: '1px 5px',
    borderRadius: '5px',
  },
  '.cm-lp-blockquote': {
    borderLeft: '3px solid hsl(var(--accent-primary))',
    paddingLeft: '12px',
    backgroundColor: 'hsl(var(--surface-sidebar) / 0.7)',
    color: 'hsl(var(--text-secondary))',
    borderRadius: '0 6px 6px 0',
  },
  '.cm-lp-codeblock-line, .cm-lp-codeblock-fence': {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.9em',
    backgroundColor: 'hsl(var(--surface-sidebar))',
    paddingLeft: '12px',
    paddingRight: '12px',
  },
  '.cm-lp-codeblock-fence': {
    color: 'hsl(var(--text-muted))',
    fontSize: '0.8em',
  },
  '.cm-lp-wikilink': {
    color: 'hsl(var(--accent-primary))',
    backgroundColor: 'hsl(var(--accent-soft) / 0.7)',
    borderRadius: '5px',
    padding: '0 4px',
    fontWeight: '500',
    cursor: 'pointer',
  },
  '.cm-lp-link': {
    color: 'hsl(var(--accent-primary))',
    textDecoration: 'underline',
    textUnderlineOffset: '3px',
  },
  '.cm-lp-bullet': {
    display: 'inline-block',
    color: 'hsl(var(--accent-primary))',
    fontWeight: '700',
    marginRight: '4px',
  },
  '.cm-lp-hr': {
    display: 'inline-block',
    width: '100%',
    height: '1px',
    backgroundColor: 'hsl(var(--border-strong))',
    verticalAlign: 'middle',
    margin: '10px 0',
  },
  '.cm-lp-task-checkbox': {
    verticalAlign: 'middle',
    marginRight: '6px',
    width: '15px',
    height: '15px',
    accentColor: 'hsl(var(--accent-primary))',
    cursor: 'pointer',
  },
  '.cm-lp-task-done': {
    textDecoration: 'line-through',
    color: 'hsl(var(--text-muted))',
  },
  '.cm-lp-image-card': {
    display: 'block',
    margin: '10px 0',
    cursor: 'pointer',
  },
  '.cm-lp-image': {
    display: 'block',
    maxWidth: '100%',
    maxHeight: '460px',
    borderRadius: '10px',
    border: '1px solid hsl(var(--border-subtle))',
    boxShadow: 'var(--shadow-subtle)',
    objectFit: 'contain',
  },
  '.cm-lp-image-placeholder': {
    display: 'inline-block',
    fontSize: '0.84rem',
    color: 'hsl(var(--text-muted))',
    backgroundColor: 'hsl(var(--surface-sidebar))',
    border: '1px dashed hsl(var(--border-strong))',
    borderRadius: '8px',
    padding: '8px 12px',
  },
  '.cm-lp-attachment-chip': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    fontSize: '0.86rem',
    fontWeight: '500',
    color: 'hsl(var(--accent-primary))',
    backgroundColor: 'hsl(var(--accent-soft))',
    border: '1px solid hsl(var(--accent-primary) / 0.28)',
    borderRadius: '8px',
    padding: '2px 10px',
    cursor: 'pointer',
    verticalAlign: 'baseline',
  },
});

function formatNoteDisplayTitle(relPath?: string): string {
  if (!relPath) return '未命名笔记';
  const base = relPath.split('/').pop() || relPath;
  return base.replace(/\.md$/i, '');
}

export function MarkdownEditor({ notebookId, documentId, availableNotes }: MarkdownEditorProps) {
  const queryClient = useQueryClient();
  const { setTabDirty, openDocumentTab } = useWorkbenchStore.getState();

  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [mtimeNs, setMtimeNs] = useState<number | undefined>(undefined);
  const [conflictDetected, setConflictDetected] = useState(false);
  const [showLinksPanel, setShowLinksPanel] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const editorHostRef = useRef<HTMLDivElement | null>(null);
  const editorViewRef = useRef<EditorView | null>(null);
  const contentRef = useRef(content);
  contentRef.current = content;
  const loadedDocIdRef = useRef<string | null>(null);
  const savingRef = useRef(false);
  const forceAcceptRemoteRef = useRef(false);
  const noteRelPathRef = useRef<string>('notes/note.md');

  const noteQuery = useQuery({
    queryKey: ['note', notebookId, documentId],
    queryFn: () => fetchNoteDetail(notebookId, documentId),
  });

  if (noteQuery.data?.rel_path) {
    noteRelPathRef.current = noteQuery.data.rel_path;
  }

  useEffect(() => {
    if (!noteQuery.data) return;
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
      if (contentRef.current === vars.nextContent) {
        setTabDirty(documentId, false);
      }
      setConflictDetected(false);
      queryClient.setQueryData(['note', notebookId, documentId], updated);
      pushToast('笔记已保存并同步双链索引', 'success');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        setConflictDetected(true);
        pushToast('检测到外部编辑器修改冲突', 'warning', '请选择加载最新版或覆盖保存');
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

  // Insert uploaded files (pasted or dropped) into `<note_dir>/附件/` and embed into Markdown
  const handleAttachFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const view = editorViewRef.current;
      setUploadingAttachment(true);
      try {
        const snippets: string[] = [];
        for (const file of files) {
          const uploaded = await uploadNoteAttachment(notebookId, documentId, file);
          const safeUrl = uploaded.markdown_rel_path
            .split('/')
            .map((seg) => encodeURI(seg))
            .join('/');
          if (uploaded.is_image) {
            snippets.push(`![${uploaded.filename}](${safeUrl})`);
          } else {
            snippets.push(`[${uploaded.filename}](${safeUrl})`);
          }
        }
        if (view && snippets.length > 0) {
          const sel = view.state.selection.main;
          const curLine = view.state.doc.lineAt(sel.from);
          const beforeOnLine = curLine.text.slice(0, sel.from - curLine.from).trim();
          const leadingBreak = beforeOnLine.length > 0 ? '\n' : '';
          const insertion = `${leadingBreak}${snippets.join('\n')}\n`;
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: insertion },
            selection: { anchor: sel.from + insertion.length },
            effects: setRevealedImageLine.of(null),
          });
          view.focus();
        }
        void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
        pushToast(
          files.length === 1 ? '附件已保存至「附件」文件夹' : `已保存 ${files.length} 个附件至「附件」文件夹`,
          'success'
        );
      } catch (err) {
        pushToast('保存粘贴附件失败', 'error', (err as Error).message);
      } finally {
        setUploadingAttachment(false);
      }
    },
    [notebookId, documentId, queryClient]
  );

  const handleAttachFilesRef = useRef(handleAttachFiles);
  handleAttachFilesRef.current = handleAttachFiles;

  const handleExportPdf = useCallback(async () => {
    if (exportingPdf) return;
    setExportingPdf(true);
    try {
      const res = await exportNoteToPdf(notebookId, documentId, contentRef.current);
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      pushToast(`已导出 PDF：${res.name}`, 'success', '已保存至 Notes 双链笔记，点击即可预览');
    } catch (err) {
      pushToast('导出 PDF 失败', 'error', (err as Error).message);
    } finally {
      setExportingPdf(false);
    }
  }, [exportingPdf, notebookId, documentId, queryClient]);

  const handleOpenLinkedNote = useCallback(
    (targetDocId: string | null, label: string) => {
      if (!targetDocId) {
        const matched = availableNotes.find(
          (n) => n.name.replace(/\.md$/i, '').toLowerCase() === label.toLowerCase()
        );
        if (matched) {
          openDocumentTab({
            documentId: matched.id,
            title: matched.name,
            zone: 'notes',
            fileExt: '.md',
            relPath: matched.rel_path,
          });
          return;
        }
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
    },
    [availableNotes, openDocumentTab]
  );

  const handleOpenLinkedNoteRef = useRef(handleOpenLinkedNote);
  handleOpenLinkedNoteRef.current = handleOpenLinkedNote;

  const handleOpenAttachment = useCallback(
    async (relPath: string, filename: string) => {
      const ext = filename.includes('.') ? filename.slice(filename.lastIndexOf('.')).toLowerCase() : '';
      if (ext === '.pdf' || ext === '.md') {
        const matched = availableNotes.find((n) => n.rel_path === relPath);
        if (matched) {
          openDocumentTab({
            documentId: matched.id,
            title: matched.name,
            zone: 'notes',
            fileExt: matched.file_ext,
            relPath: matched.rel_path,
          });
          return;
        }
      }
      try {
        const info = await resolveNodePath(notebookId, relPath);
        const opened = await openWithDefaultApp(info.abs_path).catch(() => false);
        if (!opened) {
          pushToast(`附件位置：${info.rel_path}`, 'info', info.abs_path);
        }
      } catch (err) {
        pushToast('打开附件失败', 'error', (err as Error).message);
      }
    },
    [availableNotes, notebookId, openDocumentTab]
  );

  const handleOpenAttachmentRef = useRef(handleOpenAttachment);
  handleOpenAttachmentRef.current = handleOpenAttachment;

  // Wikilink [[ autocomplete source backed by ref so tree updates never recreate EditorView
  const noteCompletions = useMemo(
    () =>
      availableNotes
        .filter((n) => n.file_ext === '.md')
        .map((n) => ({
          label: n.name.replace(/\.md$/i, ''),
          detail: n.name.replace(/\.md$/i, ''),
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
        apply: `${o.label}]]`,
      }));
    return {
      from: match.from + 2,
      options,
    };
  }, []);

  const noteReady = !noteQuery.isLoading && Boolean(noteQuery.data);
  const lastEmittedDocRef = useRef<string | null>(null);

  // Mount unified Obsidian-style Live Preview CodeMirror 6 instance once per note
  useEffect(() => {
    if (!noteReady || !editorHostRef.current) return;

    const saveShortcut = keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          handleSaveRef.current(false);
          return true;
        },
      },
    ]);

    const livePreviewExt = createObsidianLivePreviewExtension({
      notebookId,
      getNoteDir: () => {
        const rel = noteRelPathRef.current || 'notes/note.md';
        const idx = rel.lastIndexOf('/');
        return idx > 0 ? rel.slice(0, idx) : 'notes';
      },
      onOpenWikilink: (targetRaw) => handleOpenLinkedNoteRef.current(null, targetRaw),
      onOpenAttachment: (relPath, filename) => {
        void handleOpenAttachmentRef.current(relPath, filename);
      },
    });

    const pasteAndDropHandlers = EditorView.domEventHandlers({
      paste: (event) => {
        const dt = event.clipboardData;
        if (!dt) return false;
        const pastedFiles: File[] = [];
        if (dt.files && dt.files.length > 0) {
          for (const f of Array.from(dt.files)) {
            pastedFiles.push(f);
          }
        } else if (dt.items) {
          for (const item of Array.from(dt.items)) {
            if (item.kind === 'file') {
              const f = item.getAsFile();
              if (f) pastedFiles.push(f);
            }
          }
        }
        if (pastedFiles.length > 0) {
          event.preventDefault();
          void handleAttachFilesRef.current(pastedFiles);
          return true;
        }
        return false;
      },
      drop: (event) => {
        const dt = event.dataTransfer;
        if (!dt || !dt.files || dt.files.length === 0) return false;
        event.preventDefault();
        void handleAttachFilesRef.current(Array.from(dt.files));
        return true;
      },
    });

    lastEmittedDocRef.current = contentRef.current;

    const state = EditorState.create({
      doc: contentRef.current,
      extensions: [
        CM_HISTORY,
        CM_MARKDOWN_EXT,
        CM_SYNTAX_HIGHLIGHT,
        EditorView.lineWrapping,
        CM_PLACEHOLDER,
        livePreviewExt,
        pasteAndDropHandlers,
        autocompletion({ override: [wikilinkSource] }),
        saveShortcut,
        CM_BASE_KEYMAP,
        CM_LIVE_PREVIEW_THEME,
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
  }, [noteReady, notebookId, documentId, wikilinkSource]);

  // Sync external reload into CM6 doc if needed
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

  // Global Ctrl+S fallback when focus is inside this pane
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        const rootEl = rootRef.current;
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
  }, [handleSave]);

  // Custom Context Menu Editor Actions
  const runEditorCopy = async (cut = false) => {
    const view = editorViewRef.current;
    if (!view) return;
    const sel = view.state.selection.main;
    if (sel.empty) return;
    const selectedText = view.state.sliceDoc(sel.from, sel.to);
    try {
      await navigator.clipboard.writeText(selectedText);
    } catch {
      // Fallback ignored in headless jsdom
    }
    if (cut) {
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: '' },
        selection: { anchor: sel.from },
      });
    }
    view.focus();
  };

  const runEditorPaste = async (plainOnly = false) => {
    const view = editorViewRef.current;
    if (!view) return;
    try {
      if (!plainOnly && typeof navigator.clipboard?.read === 'function') {
        const items = await navigator.clipboard.read();
        const files: File[] = [];
        for (const item of items) {
          const imgType = item.types.find((tp) => tp.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            const ext = imgType.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
            files.push(new File([blob], `paste_${Date.now()}.${ext}`, { type: imgType }));
          }
        }
        if (files.length > 0) {
          await handleAttachFiles(files);
          return;
        }
      }
      const text = await navigator.clipboard.readText();
      if (text) {
        const sel = view.state.selection.main;
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: text },
          selection: { anchor: sel.from + text.length },
        });
      }
    } catch {
      pushToast('请使用 Ctrl+V 粘贴内容或图片', 'info');
    }
    view.focus();
  };

  const runEditorSelectAll = () => {
    const view = editorViewRef.current;
    if (!view) return;
    view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
    view.focus();
  };

  const wrapSelection = (before: string, after: string, fallbackText: string) => {
    const view = editorViewRef.current;
    if (!view) return;
    const sel = view.state.selection.main;
    const inner = sel.empty ? fallbackText : view.state.sliceDoc(sel.from, sel.to);
    const replacement = `${before}${inner}${after}`;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: replacement },
      selection: {
        anchor: sel.from + before.length,
        head: sel.from + before.length + inner.length,
      },
    });
    view.focus();
  };

  if (noteQuery.isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        加载笔记...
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
  const displayName = formatNoteDisplayTitle(noteQuery.data?.rel_path);

  return (
    <div ref={rootRef} className="flex h-full min-w-0 flex-col bg-elevated">
      {/* Clean Note Header (No path prefix, no .md extension, no edit/split/preview mode switcher) */}
      <div className="flex min-h-[40px] flex-wrap shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-elevated px-4 py-1">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            data-testid="note-editor-title"
            className="truncate text-[0.94rem] font-semibold tracking-tight text-foreground"
          >
            {displayName}
          </span>
          {isDirty ? (
            <Badge variant="warning">未保存</Badge>
          ) : (
            <Badge variant="neutral">已同步</Badge>
          )}
          {uploadingAttachment && (
            <span className="inline-flex items-center gap-1 text-[12px] text-accent">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              正在保存附件...
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            disabled={exportingPdf}
            data-testid="note-toolbar-export-pdf"
            onClick={() => void handleExportPdf()}
            title="导出为 PDF 到 Notes 双链笔记"
            className="px-2"
          >
            {exportingPdf ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FileDown className="h-3.5 w-3.5" strokeWidth={1.65} aria-hidden="true" />
            )}
            导出 PDF
          </Button>

          <Button
            size="xs"
            variant={showLinksPanel ? 'secondary' : 'ghost'}
            onClick={() => setShowLinksPanel((v) => !v)}
            title="切换双链与反向链接面板"
            className="px-2"
          >
            <Link2 className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
            双链 ({outgoing.length + backlinks.length})
          </Button>

          <Button
            size="xs"
            variant={isDirty ? 'default' : 'outline'}
            disabled={!isDirty || saveMutation.isPending}
            onClick={() => handleSave(false)}
            className="px-2"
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
        <div className="flex items-center justify-between gap-2 border-b border-warning-border bg-warning-bg px-3.5 py-2 text-xs text-warning">
          <span className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            检测到外部软件修改了此文件。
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
                    pushToast('已加载外部最新版本', 'info');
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

      {/* Unified Obsidian Live Preview Surface with App-Native Custom Context Menu */}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            data-testid="obsidian-live-editor-surface"
            className="min-h-0 flex-1 overflow-hidden bg-elevated"
          >
            <div ref={editorHostRef} className="h-full w-full overflow-hidden" />
          </div>
        </ContextMenuTrigger>

        <ContextMenuContent data-testid="note-editor-context-menu" className="w-52">
          <ContextMenuItem onSelect={() => void runEditorCopy(true)}>
            <Scissors className="h-4 w-4" aria-hidden="true" />
            <span>剪切</span>
            <span className="ml-auto font-mono text-[11px] text-muted-foreground">Ctrl+X</span>
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => void runEditorCopy(false)}>
            <Copy className="h-4 w-4" aria-hidden="true" />
            <span>复制</span>
            <span className="ml-auto font-mono text-[11px] text-muted-foreground">Ctrl+C</span>
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => void runEditorPaste(false)}>
            <Clipboard className="h-4 w-4" aria-hidden="true" />
            <span>粘贴</span>
            <span className="ml-auto font-mono text-[11px] text-muted-foreground">Ctrl+V</span>
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => void runEditorPaste(true)}>
            <ClipboardType className="h-4 w-4" aria-hidden="true" />
            <span>粘贴为纯文本</span>
            <span className="ml-auto font-mono text-[11px] text-muted-foreground">Ctrl+Shift+V</span>
          </ContextMenuItem>
          <ContextMenuItem onSelect={runEditorSelectAll}>
            <CheckSquare className="h-4 w-4" aria-hidden="true" />
            <span>全选</span>
            <span className="ml-auto font-mono text-[11px] text-muted-foreground">Ctrl+A</span>
          </ContextMenuItem>

          <ContextMenuSeparator />

          <ContextMenuItem onSelect={() => wrapSelection('**', '**', '加粗文本')}>
            <Bold className="h-4 w-4" aria-hidden="true" />
            加粗
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => wrapSelection('\n```\n', '\n```\n', '代码内容')}>
            <Code2 className="h-4 w-4" aria-hidden="true" />
            插入代码块
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => wrapSelection('[[', ']]', '笔记名称')}>
            <Paperclip className="h-4 w-4" aria-hidden="true" />
            插入双链
          </ContextMenuItem>

          <ContextMenuSeparator />

          <ContextMenuItem onSelect={() => void handleExportPdf()}>
            <FileDown className="h-4 w-4" aria-hidden="true" />
            导出为 PDF
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      {/* Collapsible Outgoing Links & Backlinks Footer */}
      {showLinksPanel && (
        <div className="grid shrink-0 grid-cols-1 gap-3 border-t border-border bg-sidebar/65 px-4 py-3 text-xs sm:grid-cols-2">
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-secondary-foreground">
              <ArrowUpRight className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              出链 Outgoing Links ({outgoing.length})
            </div>
            {outgoing.length === 0 ? (
              <p className="text-[11.5px] text-muted-foreground">
                在正文中输入 <code>[[笔记名]]</code> 建立知识双链
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {outgoing.map((link) => (
                  <button
                    key={link.target_raw}
                    type="button"
                    onClick={() => handleOpenLinkedNote(link.target_doc_id, link.target_raw)}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-elevated px-2 py-0.5 text-[11.5px] text-accent hover:border-accent hover:bg-accent-soft transition-colors cursor-pointer"
                  >
                    [[{link.target_raw}]]
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-secondary-foreground">
              <Link2 className="h-3.5 w-3.5 text-grounding-zeroloss" aria-hidden="true" />
              反向链接 Backlinks ({backlinks.length})
            </div>
            {backlinks.length === 0 ? (
              <p className="text-[11.5px] text-muted-foreground">暂无其他笔记引用当前文档</p>
            ) : (
              <div className="space-y-1">
                {backlinks.map((bl) => (
                  <button
                    key={`${bl.source_doc_id}:${bl.snippet}`}
                    type="button"
                    onClick={() => handleOpenLinkedNote(bl.source_doc_id, bl.source_title)}
                    className="block w-full truncate rounded-md px-2 py-1 text-left text-[11.5px] text-foreground hover:bg-muted transition-colors cursor-pointer"
                  >
                    <span className="font-medium text-accent">
                      {bl.source_title.replace(/\.md$/i, '')}
                    </span>
                    <span className="ml-1.5 text-muted-foreground">{bl.snippet}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
