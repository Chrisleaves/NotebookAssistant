import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { Upload } from 'lucide-react';
import { getNotebook, listNotebooks } from '@/api/endpoints/notebooks';
import { subscribeNotebookEvents } from '@/api/endpoints/events';
import { fetchSettings } from '@/api/endpoints/settings';
import { fetchNotebookTree, importSourcesNative } from '@/api/endpoints/tree';
import {
  listenNativeFileDrop,
  partitionSupportedSourcePaths,
  watchNotebookDir,
} from '@/api/tauriBridge';
import type { TreeFileNode, TreeNode } from '@/api/types';
import { useAppStore } from '@/stores/useAppStore';
import { useChatStore } from '@/stores/useChatStore';
import { useScopeStore } from '@/stores/useScopeStore';
import { useStudioStore } from '@/stores/useStudioStore';
import { isNotebookEmptyCanvas, useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useContainerWidth } from '@/hooks/useContainerWidth';
import { WorkbenchTopBar } from '@/views/Workbench/WorkbenchTopBar';
import { ProjectTree } from '@/views/Workbench/LeftTreePane/ProjectTree';
import { CenterCanvasPane } from '@/views/Workbench/CenterCanvasPane/CenterCanvasPane';
import { RightAgentPane } from '@/views/Workbench/RightAgentPane/RightAgentPane';
import { pushToast } from '@/components/ui/toast';

interface WorkbenchProps {
  notebookId: string;
}

type WidthBand = 'wide' | 'medium' | 'narrow';

function getWidthBand(width: number): WidthBand {
  if (width < 860) return 'narrow';
  if (width < 1080) return 'medium';
  return 'wide';
}

function flattenFiles(nodes: TreeNode[]): TreeFileNode[] {
  const out: TreeFileNode[] = [];
  for (const n of nodes) {
    if (n.node_type === 'file') out.push(n);
    else out.push(...flattenFiles(n.children));
  }
  return out;
}

export function Workbench({ notebookId }: WorkbenchProps) {
  const queryClient = useQueryClient();
  const { leftWidth, rightWidth, leftCollapsed, rightCollapsed } = useWorkbenchStore(
    useShallow((s) => ({
      leftWidth: s.leftWidth,
      rightWidth: s.rightWidth,
      leftCollapsed: s.leftCollapsed,
      rightCollapsed: s.rightCollapsed,
    }))
  );
  const {
    setLeftWidth,
    setRightWidth,
    setLeftCollapsed,
    setRightCollapsed,
    toggleLeftCollapsed,
    toggleRightCollapsed,
    openDocumentTab,
  } = useWorkbenchStore.getState();

  const [nativeDragState, setNativeDragState] = useState<'idle' | 'left' | 'workspace'>('idle');
  const [nativeImporting, setNativeImporting] = useState(false);

  const draggingSideRef = useRef<'left' | 'right' | null>(null);
  const startXRef = useRef(0);
  const startWidthRef = useRef(0);
  const bodyRectRef = useRef<DOMRect | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const leftPaneRef = useRef<HTMLDivElement | null>(null);
  const { ref: bodyRef, width: bodyWidth } = useContainerWidth(1280);

  // Responsive side-pane auto-collapse when shrinking below 1080px / 860px,
  // while respecting manual re-expansions and restoring only auto-collapsed panes.
  const prevBandRef = useRef<WidthBand | null>(null);
  const autoCollapsedRef = useRef<{ left: boolean; right: boolean }>({ left: false, right: false });

  useEffect(() => {
    if (!bodyWidth || bodyWidth <= 0) return;
    const nextBand = getWidthBand(bodyWidth);
    const prevBand = prevBandRef.current;
    if (prevBand === nextBand) return;
    prevBandRef.current = nextBand;

    const store = useWorkbenchStore.getState();
    if (nextBand === 'narrow') {
      if (!store.leftCollapsed) {
        setLeftCollapsed(true);
        autoCollapsedRef.current.left = true;
      }
      if (!store.rightCollapsed) {
        setRightCollapsed(true);
        autoCollapsedRef.current.right = true;
      }
    } else if (nextBand === 'medium') {
      if (!store.leftCollapsed) {
        setLeftCollapsed(true);
        autoCollapsedRef.current.left = true;
      }
      if (prevBand === 'narrow' && autoCollapsedRef.current.right) {
        setRightCollapsed(false);
        autoCollapsedRef.current.right = false;
      }
    } else {
      if (autoCollapsedRef.current.left) {
        setLeftCollapsed(false);
        autoCollapsedRef.current.left = false;
      }
      if (autoCollapsedRef.current.right) {
        setRightCollapsed(false);
        autoCollapsedRef.current.right = false;
      }
    }
  }, [bodyWidth, setLeftCollapsed, setRightCollapsed]);

  // Guarantee a healthy center canvas width when side panes are open on narrower viewports
  const { effectiveLeftWidth, effectiveRightWidth } = useMemo(() => {
    const rawLeft = leftCollapsed ? 0 : leftWidth;
    const rawRight = rightCollapsed ? 0 : rightWidth;
    const handles = (leftCollapsed ? 0 : 6) + (rightCollapsed ? 0 : 6) + 16;
    const minCenter = Math.min(460, Math.max(340, Math.round(bodyWidth * 0.44)));
    const budget = Math.max(0, bodyWidth - handles - minCenter);
    if (rawLeft + rawRight <= budget || rawLeft + rawRight === 0) {
      return { effectiveLeftWidth: rawLeft, effectiveRightWidth: rawRight };
    }
    const scale = budget / (rawLeft + rawRight);
    let nextLeft = leftCollapsed ? 0 : Math.max(216, Math.round(rawLeft * scale));
    let nextRight = rightCollapsed ? 0 : Math.max(260, Math.round(rawRight * scale));
    if (nextLeft + nextRight > budget) {
      const overflow = nextLeft + nextRight - budget;
      if (!leftCollapsed && !rightCollapsed) {
        const leftCut = Math.round(overflow * 0.35);
        nextLeft = Math.max(204, nextLeft - leftCut);
        nextRight = Math.max(220, nextRight - (overflow - leftCut));
      } else if (!rightCollapsed) {
        nextRight = Math.max(220, budget);
      } else {
        nextLeft = Math.max(204, budget);
      }
    }
    return { effectiveLeftWidth: nextLeft, effectiveRightWidth: nextRight };
  }, [bodyWidth, leftCollapsed, leftWidth, rightCollapsed, rightWidth]);

  const notebookQuery = useQuery({
    queryKey: ['notebook', notebookId],
    queryFn: () => getNotebook(notebookId),
  });

  const allNotebooksQuery = useQuery({
    queryKey: ['notebooks', { archived: false }],
    queryFn: () => listNotebooks({ archived: false }),
  });

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: fetchSettings,
  });

  const treeQuery = useQuery({
    queryKey: ['tree', notebookId],
    queryFn: () => fetchNotebookTree(notebookId),
  });

  const availableNotes = useMemo(
    () => (treeQuery.data ? flattenFiles(treeQuery.data.zones.notes) : []),
    [treeQuery.data]
  );

  const availableSources = useMemo(
    () => (treeQuery.data ? flattenFiles(treeQuery.data.zones.sources) : []),
    [treeQuery.data]
  );

  // Consume any deferred document/page jump queued by cross-notebook Global Search
  useEffect(() => {
    const pending = useAppStore.getState().consumePendingOpenDoc(notebookId);
    if (!pending) return;
    openDocumentTab({
      documentId: pending.documentId,
      title: pending.title,
      zone: pending.zone,
      fileExt: pending.fileExt,
      relPath: pending.relPath,
    });
    if (pending.pageNo && pending.pageNo > 0) {
      useWorkbenchStore.getState().jumpToCitation({
        index: 1,
        unit_id: pending.documentId,
        document_id: pending.documentId,
        document_name: pending.title,
        anchor_code: `P${pending.pageNo}`,
        page_no: pending.pageNo,
        bbox: null,
        excerpt: '',
      });
    }
  }, [notebookId, openDocumentTab]);

  // Track active notebook inside workbench store so closing the last tab persists empty-canvas intent
  useEffect(() => {
    useWorkbenchStore.getState().setCurrentNotebookId(notebookId);
  }, [notebookId]);

  // Auto-open first PDF source ONLY ONCE upon initial entry into a notebook,
  // unless the user previously closed all tabs in this notebook (persisted across HomeHub & restarts).
  const autoOpenedNotebookRef = useRef<string | null>(null);
  useEffect(() => {
    if (autoOpenedNotebookRef.current === notebookId) return;
    const appState = useAppStore.getState();
    const transition = appState.notebookTransition;
    if (transition && transition.direction === 'enter' && transition.notebookId !== notebookId) {
      return;
    }
    if (appState.pendingOpenDoc && appState.pendingOpenDoc.notebookId === notebookId) {
      autoOpenedNotebookRef.current = notebookId;
      return;
    }
    if (!treeQuery.data) return;
    autoOpenedNotebookRef.current = notebookId;
    if (isNotebookEmptyCanvas(notebookId)) return;
    if (useWorkbenchStore.getState().tabs.length > 0) return;
    const preferredPdf = availableSources.find((f) => f.file_ext === '.pdf');
    const fallback = preferredPdf || availableNotes[0] || availableSources[0];
    if (fallback) {
      openDocumentTab({
        documentId: fallback.id,
        title: fallback.name,
        zone: fallback.zone,
        fileExt: fallback.file_ext,
        relPath: fallback.rel_path,
      });
    }
  }, [notebookId, treeQuery.data, availableSources, availableNotes, openDocumentTab]);

  // Tauri 2.0 OS Native File Drag-and-Drop Listener (solves WebView2 HTML5 onDrop interception)
  const handleNativeDropPaths = useCallback(
    async (paths: string[]) => {
      const { supported, unsupported } = partitionSupportedSourcePaths(paths);
      if (unsupported.length > 0) {
        const names = unsupported.map((p) => p.split(/[\\/]/).pop() || p);
        pushToast(
          `已跳过 ${unsupported.length} 份不支持格式的文件`,
          'warning',
          `仅支持 .pdf / .docx / .pptx / .md：${names.join('、')}`
        );
      }
      if (supported.length === 0) return;

      setNativeImporting(true);
      try {
        const res = await importSourcesNative(notebookId, {
          file_paths: supported,
          target_dir: 'sources',
          copy_into_notebook: true,
        });
        void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
        void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
        if (res.imported.length > 0) {
          pushToast(`拖拽导入 ${res.imported.length} 份文档并已纳入作用域`, 'success');
        }
        if (res.skipped.length > 0) {
          pushToast(
            `已跳过 ${res.skipped.length} 份文件`,
            'warning',
            res.skipped
              .map((s) => {
                const label = s.filename || s.name || s.rel_path || s.file_path || s.path || '文件';
                return `${label}: ${s.reason === 'duplicate' ? '内容重复已跳过' : s.reason}`;
              })
              .join('；')
          );
        }
      } catch (err) {
        pushToast('原生拖拽导入失败', 'error', (err as Error).message);
      } finally {
        setNativeImporting(false);
      }
    },
    [notebookId, queryClient]
  );

  useEffect(() => {
    let dispose: (() => void) | undefined;
    let active = true;

    const classifyDropZone = (pos: { x: number; y: number }): 'left' | 'workspace' => {
      const el = leftPaneRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        if (
          rect.width > 0 &&
          pos.x >= rect.left &&
          pos.x <= rect.right + 48 &&
          pos.y >= rect.top &&
          pos.y <= rect.bottom
        ) {
          return 'left';
        }
      }
      return 'workspace';
    };

    void listenNativeFileDrop((evt) => {
      if (!active) return;
      if (evt.type === 'enter' || evt.type === 'over') {
        setNativeDragState(classifyDropZone(evt.position));
      } else if (evt.type === 'leave') {
        setNativeDragState('idle');
      } else if (evt.type === 'drop') {
        setNativeDragState('idle');
        if (evt.paths.length > 0) {
          void handleNativeDropPaths(evt.paths);
        }
      }
    }).then((unlisten) => {
      if (active) {
        dispose = unlisten;
      } else {
        unlisten();
      }
    });

    return () => {
      active = false;
      dispose?.();
    };
  }, [handleNativeDropPaths]);

  const suppressWatcherToastUntilRef = useRef(0);
  const enqueueInvalidation = useMemo(() => {
    let timer: number | null = null;
    const flags = {
      tree: false,
      notebook: false,
      notebooks: false,
      graph: false,
      usage: false,
      toast: false,
    };
    const previewDocIds = new Set<string>();

    const flush = () => {
      timer = null;
      if (flags.tree) void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      if (flags.notebook) {
        void queryClient.invalidateQueries({ queryKey: ['notebook', notebookId] });
      }
      if (flags.notebooks) void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      if (flags.graph) void queryClient.invalidateQueries({ queryKey: ['graph', notebookId] });
      if (flags.usage) void queryClient.invalidateQueries({ queryKey: ['usage'] });
      for (const docId of previewDocIds) {
        void queryClient.invalidateQueries({ queryKey: ['preview', notebookId, docId] });
      }
      if (flags.toast && Date.now() > suppressWatcherToastUntilRef.current) {
        pushToast('检测到本地文件变动，已自动同步工程树', 'info');
      }
      flags.tree = false;
      flags.notebook = false;
      flags.notebooks = false;
      flags.graph = false;
      flags.usage = false;
      flags.toast = false;
      previewDocIds.clear();
    };

    const schedule = (opts: {
      tree?: boolean;
      notebook?: boolean;
      notebooks?: boolean;
      graph?: boolean;
      usage?: boolean;
      previewDocId?: string;
      toast?: boolean;
    }) => {
      if (opts.tree) flags.tree = true;
      if (opts.notebook) flags.notebook = true;
      if (opts.notebooks) flags.notebooks = true;
      if (opts.graph) flags.graph = true;
      if (opts.usage) flags.usage = true;
      if (opts.previewDocId) previewDocIds.add(opts.previewDocId);
      if (opts.toast) flags.toast = true;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(flush, 350);
    };

    const dispose = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    return { schedule, dispose };
  }, [notebookId, queryClient]);

  useEffect(() => {
    return () => {
      enqueueInvalidation.dispose();
    };
  }, [enqueueInvalidation]);

  // Evict heavy notebook-scoped queries and abort orphaned streams when switching away or returning to HomeHub
  useEffect(() => {
    return () => {
      useChatStore.getState().abortStream();
      useStudioStore.getState().abortActiveJob();
      useScopeStore.getState().reset();
      queryClient.removeQueries({ queryKey: ['preview', notebookId] });
      queryClient.removeQueries({ queryKey: ['note', notebookId] });
      queryClient.removeQueries({ queryKey: ['messages', notebookId] });
      queryClient.removeQueries({ queryKey: ['studio-artifact', notebookId] });
      queryClient.removeQueries({ queryKey: ['studio-artifacts', notebookId] });
      queryClient.removeQueries({ queryKey: ['studio-templates', notebookId] });
      queryClient.removeQueries({ queryKey: ['graph', notebookId] });
      queryClient.removeQueries({ queryKey: ['tree', notebookId] });
      queryClient.removeQueries({ queryKey: ['sessions', notebookId] });
      queryClient.removeQueries({ queryKey: ['notebook', notebookId] });
    };
  }, [notebookId, queryClient]);

  // Tauri native filesystem watcher (graceful no-op in browser mode)
  useEffect(() => {
    const rawRootPath = notebookQuery.data?.root_path;
    if (!rawRootPath) return;
    const isAbs =
      rawRootPath.startsWith('/') ||
      /^[a-zA-Z]:[\\/]/.test(rawRootPath) ||
      rawRootPath.startsWith('\\\\');
    const wsRoot = settingsQuery.data?.workspace_root;
    const wsIsAbs = Boolean(
      wsRoot && (wsRoot.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(wsRoot) || wsRoot.startsWith('\\\\'))
    );
    const watchTarget =
      !isAbs && wsRoot && wsIsAbs
        ? `${wsRoot.replace(/[\\/]+$/, '')}/${rawRootPath.replace(/^[\\/]+/, '')}`
        : rawRootPath;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    void watchNotebookDir(notebookId, watchTarget, () => {
      enqueueInvalidation.schedule({ tree: true, notebook: true, toast: true });
    })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          dispose = fn;
        }
      })
      .catch(() => {
        // Non-fatal in browser mode or unavailable path
      });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [notebookId, notebookQuery.data?.root_path, settingsQuery.data?.workspace_root, enqueueInvalidation]);

  // Real-time per-notebook SSE events with capped exponential backoff, clean-EOF reconnect, and hidden-tab pause
  useEffect(() => {
    let activeController: AbortController | null = null;
    let reconnectTimer: number | undefined;
    let cancelled = false;
    let attempt = 0;

    const clearTimer = () => {
      if (reconnectTimer !== undefined) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
      }
    };

    const scheduleReconnect = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      clearTimer();
      const delay = Math.min(30_000, 1000 * Math.pow(2, attempt));
      attempt = Math.min(attempt + 1, 5);
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = undefined;
        if (!cancelled && (typeof document === 'undefined' || !document.hidden)) {
          void connect();
        }
      }, delay);
    };

    const connect = async () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;

      try {
        await subscribeNotebookEvents(
          notebookId,
          (evt) => {
            attempt = 0;
            if (evt.event === 'index_completed') {
              suppressWatcherToastUntilRef.current = Date.now() + 2000;
              enqueueInvalidation.schedule({
                tree: true,
                notebook: true,
                notebooks: true,
                graph: true,
                previewDocId: evt.data.document_id,
              });
            } else if (evt.event === 'embedding_synced') {
              enqueueInvalidation.schedule({ tree: true, notebook: true, usage: true });
            } else if (evt.event === 'index_failed') {
              enqueueInvalidation.schedule({ tree: true });
              pushToast('文档解析失败', 'error', evt.data.error);
            } else if (evt.event === 'index_progress') {
              if (evt.data.progress >= 1) {
                suppressWatcherToastUntilRef.current = Date.now() + 2000;
                enqueueInvalidation.schedule({ tree: true });
              }
            } else if (evt.event === 'fs_external_change') {
              enqueueInvalidation.schedule({ tree: true, graph: true });
            }
          },
          controller.signal
        );
        // Server closed SSE cleanly (e.g. idle timeout or restart) — reconnect with backoff
        if (!cancelled && !controller.signal.aborted) {
          scheduleReconnect();
        }
      } catch (err) {
        if (cancelled || controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        scheduleReconnect();
      }
    };

    const handleVisibilityChange = () => {
      if (cancelled) return;
      if (document.hidden) {
        clearTimer();
        activeController?.abort();
        activeController = null;
      } else {
        attempt = 0;
        clearTimer();
        void connect();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    void connect();
    return () => {
      cancelled = true;
      clearTimer();
      activeController?.abort();
      activeController = null;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [notebookId, enqueueInvalidation]);

  // Keyboard shortcuts: Ctrl+B (left pane), Ctrl+J (right pane)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'b') {
        e.preventDefault();
        autoCollapsedRef.current.left = false;
        toggleLeftCollapsed();
      } else if (key === 'j') {
        e.preventDefault();
        autoCollapsedRef.current.right = false;
        toggleRightCollapsed();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleLeftCollapsed, toggleRightCollapsed]);

  // Pointer drag resizers: attach window listeners ONLY while dragging and batch updates per animation frame
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const startDrag = useCallback(
    (side: 'left' | 'right', clientX: number) => {
      dragCleanupRef.current?.();
      draggingSideRef.current = side;
      startXRef.current = clientX;
      startWidthRef.current = side === 'left' ? effectiveLeftWidth : effectiveRightWidth;
      bodyRectRef.current = bodyRef.current?.getBoundingClientRect() ?? null;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      let rafId: number | null = null;
      let latestClientX = clientX;

      const applyResize = () => {
        const activeSide = draggingSideRef.current;
        if (!activeSide) return;
        const rect = bodyRectRef.current;
        const clampedX = rect
          ? Math.max(rect.left, Math.min(rect.right, latestClientX))
          : latestClientX;
        const delta = clampedX - startXRef.current;
        if (activeSide === 'left') {
          setLeftWidth(startWidthRef.current + delta);
        } else {
          setRightWidth(startWidthRef.current - delta);
        }
      };

      const onMouseMove = (e: MouseEvent) => {
        if (!draggingSideRef.current) return;
        latestClientX = e.clientX;
        if (typeof requestAnimationFrame !== 'function') {
          applyResize();
          return;
        }
        if (rafId !== null) return;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          applyResize();
        });
      };

      const cleanup = () => {
        if (rafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        draggingSideRef.current = null;
        bodyRectRef.current = null;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        if (dragCleanupRef.current === cleanup) {
          dragCleanupRef.current = null;
        }
      };

      const onMouseUp = () => {
        if (draggingSideRef.current) {
          applyResize();
        }
        cleanup();
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [effectiveLeftWidth, effectiveRightWidth, bodyRef, setLeftWidth, setRightWidth]
  );

  return (
    <div className="na-island-shell relative flex h-full flex-col overflow-hidden">
      <WorkbenchTopBar
        notebook={notebookQuery.data}
        allNotebooks={allNotebooksQuery.data?.items ?? []}
      />

      <div
        ref={bodyRef}
        className="relative flex min-h-0 flex-1 overflow-hidden px-2 pb-2 pt-1"
      >
        {/* Left Island: Notebook Directory */}
        {!leftCollapsed && (
          <>
            <div
              ref={leftPaneRef}
              style={{ width: effectiveLeftWidth }}
              className="h-full shrink-0 overflow-hidden"
            >
              <ProjectTree
                notebookId={notebookId}
                tree={treeQuery.data}
                isLoading={treeQuery.isLoading}
                onRefresh={() => void treeQuery.refetch()}
                nativeDragOver={nativeDragState === 'left'}
                nativeImporting={nativeImporting}
              />
            </div>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整左栏笔记目录宽度"
              tabIndex={0}
              onMouseDown={(e) => startDrag('left', e.clientX)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') setLeftWidth(leftWidth - 16);
                if (e.key === 'ArrowRight') setLeftWidth(leftWidth + 16);
              }}
              className="na-island-resizer group flex w-[6px] shrink-0 cursor-col-resize items-center justify-center"
            >
              <span className="h-12 w-[2.5px] rounded-full bg-transparent transition-colors group-hover:bg-accent group-focus-visible:bg-accent" />
            </div>
          </>
        )}

        {/* Center Island(s): Multi-Tab Canvas / VSCode Dual-Pane Split */}
        <CenterCanvasPane
          notebookId={notebookId}
          availableNotes={availableNotes}
          availableSources={availableSources}
          onQuickOpenFirstSource={
            availableSources[0]
              ? () => {
                  const s = availableSources[0];
                  openDocumentTab({
                    documentId: s.id,
                    title: s.name,
                    zone: s.zone,
                    fileExt: s.file_ext,
                    relPath: s.rel_path,
                  });
                }
              : undefined
          }
          onQuickOpenFirstNote={
            availableNotes[0]
              ? () => {
                  const n = availableNotes[0];
                  openDocumentTab({
                    documentId: n.id,
                    title: n.name,
                    zone: n.zone,
                    fileExt: n.file_ext,
                    relPath: n.rel_path,
                  });
                }
              : undefined
          }
        />

        {/* Right Island: Ask & Studio */}
        {!rightCollapsed && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整右栏研读面板宽度"
              tabIndex={0}
              onMouseDown={(e) => startDrag('right', e.clientX)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') setRightWidth(rightWidth + 16);
                if (e.key === 'ArrowRight') setRightWidth(rightWidth - 16);
              }}
              className="na-island-resizer group flex w-[6px] shrink-0 cursor-col-resize items-center justify-center"
            >
              <span className="h-12 w-[2.5px] rounded-full bg-transparent transition-colors group-hover:bg-accent group-focus-visible:bg-accent" />
            </div>
            <div style={{ width: effectiveRightWidth }} className="h-full shrink-0 overflow-hidden">
              <RightAgentPane notebookId={notebookId} />
            </div>
          </>
        )}

        {/* Workspace-level ink-wash overlay when dragging OS files while left pane is collapsed or hovering workspace */}
        {nativeDragState === 'workspace' && (
          <div
            data-testid="workbench-drop-overlay"
            className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-elevated/90 text-center shadow-popover backdrop-blur-md animate-in fade-in duration-150"
          >
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent shadow-subtle">
              <Upload className="h-7 w-7" strokeWidth={1.6} aria-hidden="true" />
            </div>
            <div className="text-[17px] font-semibold text-foreground">
              释放文件以导入当前笔记本 Sources
            </div>
            <p className="mt-1.5 text-[13.5px] text-secondary-foreground">
              支持 .pdf · .docx · .pptx · .md，非支持格式将自动提示并安全跳过
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
