import { useEffect, useMemo, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getNotebook, listNotebooks } from '@/api/endpoints/notebooks';
import { subscribeNotebookEvents } from '@/api/endpoints/events';
import { fetchSettings } from '@/api/endpoints/settings';
import { fetchNotebookTree, reindexSource } from '@/api/endpoints/tree';
import { watchNotebookDir } from '@/api/tauriBridge';
import type { TreeFileNode, TreeNode } from '@/api/types';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { useContainerWidth } from '@/hooks/useContainerWidth';
import { WorkbenchTopBar } from '@/views/Workbench/WorkbenchTopBar';
import { ProjectTree } from '@/views/Workbench/LeftTreePane/ProjectTree';
import { VisionConfirmDialog } from '@/views/Workbench/LeftTreePane/VisionConfirmDialog';
import { CenterCanvasPane } from '@/views/Workbench/CenterCanvasPane/CenterCanvasPane';
import { RightAgentPane } from '@/views/Workbench/RightAgentPane/RightAgentPane';
import { pushToast } from '@/components/ui/toast';

interface WorkbenchProps {
  notebookId: string;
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
  const {
    leftWidth,
    rightWidth,
    leftCollapsed,
    rightCollapsed,
    setLeftWidth,
    setRightWidth,
    toggleLeftCollapsed,
    toggleRightCollapsed,
    tabs,
    openDocumentTab,
    visionConfirmTarget,
    openVisionConfirm,
    closeVisionConfirm,
  } = useWorkbenchStore();

  const visionReindexMutation = useMutation({
    mutationFn: ({ documentId, visionPages }: { documentId: string; visionPages: number[] }) =>
      reindexSource(notebookId, documentId, {
        enable_vision: true,
        vision_pages: visionPages,
      }),
    onSuccess: (data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      void queryClient.invalidateQueries({ queryKey: ['preview', notebookId, vars.documentId] });
      void queryClient.invalidateQueries({ queryKey: ['usage'] });
      closeVisionConfirm();
      const processed = data.vision_processed_pages?.length ?? vars.visionPages.length;
      const cacheHits = data.vision_cache_hits ?? 0;
      const apiCalls = data.vision_api_calls ?? 0;
      const detail =
        cacheHits > 0 || apiCalls > 0
          ? `共处理 ${processed} 页（新增模型调用 ${apiCalls} 次，命中缓存 ${cacheHits} 页）`
          : `已处理 ${processed} 页扫描页，结果按 SHA-256 缓存复用`;
      pushToast('多模态视觉兜底识别已完成并入库', 'success', detail);
    },
    onError: (err: Error) => {
      pushToast('视觉兜底解析失败', 'error', err.message);
    },
  });

  const draggingSideRef = useRef<'left' | 'right' | null>(null);
  const startXRef = useRef(0);
  const startWidthRef = useRef(0);
  const { ref: bodyRef, width: bodyWidth } = useContainerWidth(1280);

  // Guarantee a healthy center canvas width on narrower desktop viewports so
  // Studio canvases and toolbars never clip or collapse into unreadable strips.
  const { effectiveLeftWidth, effectiveRightWidth } = useMemo(() => {
    const rawLeft = leftCollapsed ? 0 : leftWidth;
    const rawRight = rightCollapsed ? 0 : rightWidth;
    const handles = (leftCollapsed ? 0 : 3) + (rightCollapsed ? 0 : 3);
    const minCenter = Math.min(440, Math.max(320, Math.round(bodyWidth * 0.42)));
    const budget = Math.max(0, bodyWidth - handles - minCenter);
    if (rawLeft + rawRight <= budget || rawLeft + rawRight === 0) {
      return { effectiveLeftWidth: rawLeft, effectiveRightWidth: rawRight };
    }
    const scale = budget / (rawLeft + rawRight);
    let nextLeft = leftCollapsed ? 0 : Math.max(180, Math.round(rawLeft * scale));
    let nextRight = rightCollapsed ? 0 : Math.max(250, Math.round(rawRight * scale));
    if (nextLeft + nextRight > budget) {
      const overflow = nextLeft + nextRight - budget;
      if (!leftCollapsed && !rightCollapsed) {
        const leftCut = Math.round(overflow * 0.4);
        nextLeft = Math.max(150, nextLeft - leftCut);
        nextRight = Math.max(210, nextRight - (overflow - leftCut));
      } else if (!rightCollapsed) {
        nextRight = Math.max(210, budget);
      } else {
        nextLeft = Math.max(150, budget);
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

  // Auto-open first PDF source on fresh notebook entry for immediate orientation
  useEffect(() => {
    if (!treeQuery.data || tabs.length > 0) return;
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
  }, [treeQuery.data, tabs.length, availableSources, availableNotes, openDocumentTab]);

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
    let dispose: (() => void) | undefined;
    void watchNotebookDir(notebookId, watchTarget, () => {
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      void queryClient.invalidateQueries({ queryKey: ['notebook', notebookId] });
      pushToast('检测到本地文件变动，已自动同步工程树', 'info');
    }).then((fn) => {
      dispose = fn;
    });
    return () => {
      dispose?.();
    };
  }, [notebookId, notebookQuery.data?.root_path, settingsQuery.data?.workspace_root, queryClient]);

  // Real-time per-notebook SSE events (index_completed / index_failed / vision_needed / fs_external_change)
  useEffect(() => {
    const controller = new AbortController();
    let reconnectTimer: number | undefined;
    let cancelled = false;

    const connect = async () => {
      try {
        await subscribeNotebookEvents(
          notebookId,
          (evt) => {
            if (evt.event === 'index_completed') {
              void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
              void queryClient.invalidateQueries({ queryKey: ['notebook', notebookId] });
              void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
              void queryClient.invalidateQueries({ queryKey: ['graph', notebookId] });
              void queryClient.invalidateQueries({
                queryKey: ['preview', notebookId, evt.data.document_id],
              });
            } else if (evt.event === 'embedding_synced') {
              void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
              void queryClient.invalidateQueries({ queryKey: ['notebook', notebookId] });
              void queryClient.invalidateQueries({ queryKey: ['usage'] });
            } else if (evt.event === 'index_failed') {
              void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
              pushToast('文档解析失败', 'error', evt.data.error);
            } else if (evt.event === 'vision_needed') {
              void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
              const fileName = evt.data.rel_path.split('/').pop() || evt.data.rel_path;
              pushToast(
                `检测到 ${evt.data.scanned_pages.length} 页扫描页`,
                'warning',
                `${fileName} 已弹出视觉解析确认窗口，也可随时在左栏橙色徽章触发`
              );
              if (evt.data.scanned_pages.length > 0) {
                openVisionConfirm({
                  documentId: evt.data.document_id,
                  documentName: fileName,
                  scannedPages: evt.data.scanned_pages,
                  source: 'sse',
                });
              }
            } else if (evt.event === 'index_progress') {
              if (evt.data.progress >= 1) {
                void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
              }
            } else if (evt.event === 'fs_external_change') {
              void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
              void queryClient.invalidateQueries({ queryKey: ['graph', notebookId] });
            }
          },
          controller.signal
        );
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        reconnectTimer = window.setTimeout(() => {
          if (!cancelled) void connect();
        }, 3000);
      }
    };

    void connect();
    return () => {
      cancelled = true;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      controller.abort();
    };
  }, [notebookId, queryClient, openVisionConfirm]);

  // Keyboard shortcuts: Ctrl+B (left pane), Ctrl+J (right pane)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'b') {
        e.preventDefault();
        toggleLeftCollapsed();
      } else if (key === 'j') {
        e.preventDefault();
        toggleRightCollapsed();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleLeftCollapsed, toggleRightCollapsed]);

  // Pointer drag resizers
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!draggingSideRef.current) return;
      const delta = e.clientX - startXRef.current;
      if (draggingSideRef.current === 'left') {
        setLeftWidth(startWidthRef.current + delta);
      } else {
        setRightWidth(startWidthRef.current - delta);
      }
    };
    const onMouseUp = () => {
      if (!draggingSideRef.current) return;
      draggingSideRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [setLeftWidth, setRightWidth]);

  const startDrag = (side: 'left' | 'right', clientX: number) => {
    draggingSideRef.current = side;
    startXRef.current = clientX;
    startWidthRef.current = side === 'left' ? effectiveLeftWidth : effectiveRightWidth;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  return (
    <div className="flex h-full flex-col bg-canvas overflow-hidden">
      <WorkbenchTopBar
        notebook={notebookQuery.data}
        allNotebooks={allNotebooksQuery.data?.items ?? []}
      />

      <div ref={bodyRef} className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Pane: Project Tree */}
        {!leftCollapsed && (
          <>
            <div style={{ width: effectiveLeftWidth }} className="h-full shrink-0 overflow-hidden">
              <ProjectTree
                notebookId={notebookId}
                tree={treeQuery.data}
                isLoading={treeQuery.isLoading}
                onRefresh={() => void treeQuery.refetch()}
              />
            </div>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整左栏工程树宽度"
              tabIndex={0}
              onMouseDown={(e) => startDrag('left', e.clientX)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') setLeftWidth(leftWidth - 16);
                if (e.key === 'ArrowRight') setLeftWidth(leftWidth + 16);
              }}
              className="w-[3px] shrink-0 cursor-col-resize bg-border/80 hover:bg-accent transition-colors focus-visible:bg-accent"
            />
          </>
        )}

        {/* Center Pane: Multi-Tab Canvas */}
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

        {/* Right Pane: Ask & Studio */}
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
              className="w-[3px] shrink-0 cursor-col-resize bg-border/80 hover:bg-accent transition-colors focus-visible:bg-accent"
            />
            <div style={{ width: effectiveRightWidth }} className="h-full shrink-0 overflow-hidden">
              <RightAgentPane notebookId={notebookId} />
            </div>
          </>
        )}
      </div>

      {/* Coordinated Vision Confirm Dialog (driven by /events SSE vision_needed & ProjectTree badge) */}
      <VisionConfirmDialog
        target={visionConfirmTarget}
        submitting={visionReindexMutation.isPending}
        onClose={closeVisionConfirm}
        onConfirm={(target, selectedPages) =>
          visionReindexMutation.mutate({
            documentId: target.documentId,
            visionPages: selectedPages,
          })
        }
      />
    </div>
  );
}
