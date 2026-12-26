import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  BookmarkPlus,
  ChevronsDownUp,
  ChevronsUpDown,
  ListTree,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  Search,
  Square,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  getStudioArtifact,
  listStudioArtifacts,
  promoteArtifactToNote,
} from '@/api/endpoints/studio';
import type { MindmapNode, MindmapSchema } from '@/api/types';
import { useStudioStore } from '@/stores/useStudioStore';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import {
  canFetchArtifactDetail,
  resolveArtifactId,
  StudioCitationChip,
} from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { StudioKindIcon } from '@/components/StudioKindIcon';
import { MathText } from '@/components/MathText';
import { useI18n } from '@/i18n';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

interface MindmapViewProps {
  notebookId: string;
  tabId: string;
  artifactId?: string;
  relPath: string;
}

interface PositionedNode {
  node: MindmapNode;
  depth: number;
  x: number;
  y: number;
  width: number;
  height: number;
  collapsed: boolean;
  hiddenDescendantCount: number;
  branchIndex: number;
}

interface TreeEdge {
  id: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  branchIndex: number;
}

const NODE_H_GAP = 68;
const NODE_V_GAP = 26;

const BRANCH_COLORS = [
  '#47728A',
  '#2B7B6F',
  '#C47C2C',
  '#6C5CA8',
  '#B8546B',
  '#3B7E8C',
];

function countDescendants(node: MindmapNode): number {
  return node.children.reduce((acc, ch) => acc + 1 + countDescendants(ch), 0);
}

function collectBranchIds(node: MindmapNode, out: string[] = []): string[] {
  if (node.children.length > 0) out.push(node.id);
  for (const ch of node.children) collectBranchIds(ch, out);
  return out;
}

function findAncestorBranchIds(root: MindmapNode, targetId: string): string[] | null {
  if (root.id === targetId) return [];
  for (const ch of root.children) {
    const sub = findAncestorBranchIds(ch, targetId);
    if (sub !== null) return [root.id, ...sub];
  }
  return null;
}

function estimateNodeSize(node: MindmapNode, depth: number): { width: number; height: number } {
  const baseWidth = depth === 0 ? 252 : depth === 1 ? 256 : 276;
  const charsPerLine = depth === 0 ? 12 : 14;
  const charLines = Math.max(1, Math.ceil(node.label.length / charsPerLine));
  const citeCount = Math.min(2, node.citations.length);
  const citeRows = citeCount > 0 ? citeCount : 0;
  const height = Math.max(
    depth === 0 ? 64 : 56,
    charLines * 25 + citeRows * 24 + (citeRows > 0 ? 24 : 22)
  );
  return { width: baseWidth, height };
}

function computeMindmapLayout(
  root: MindmapNode,
  collapsedMap: Record<string, boolean>
): { nodes: PositionedNode[]; edges: TreeEdge[]; canvasWidth: number; canvasHeight: number } {
  const nodes: PositionedNode[] = [];
  const edges: TreeEdge[] = [];

  interface SubtreeBox {
    node: MindmapNode;
    depth: number;
    width: number;
    height: number;
    subtreeHeight: number;
    collapsed: boolean;
    hiddenCount: number;
    branchIndex: number;
    children: SubtreeBox[];
  }

  const measure = (node: MindmapNode, depth: number, branchIndex: number): SubtreeBox => {
    const { width, height } = estimateNodeSize(node, depth);
    const collapsed = Boolean(collapsedMap[node.id]) && node.children.length > 0;
    const hiddenCount = collapsed ? countDescendants(node) : 0;
    const childBoxes = collapsed
      ? []
      : node.children.map((ch, idx) =>
          measure(ch, depth + 1, depth === 0 ? idx : branchIndex)
        );
    const childrenHeight =
      childBoxes.length > 0
        ? childBoxes.reduce((sum, b) => sum + b.subtreeHeight, 0) +
          (childBoxes.length - 1) * NODE_V_GAP
        : 0;

    return {
      node,
      depth,
      width,
      height,
      subtreeHeight: Math.max(height, childrenHeight),
      collapsed,
      hiddenCount,
      branchIndex,
      children: childBoxes,
    };
  };

  const rootBox = measure(root, 0, 0);
  let maxX = 0;
  let maxY = 0;

  const place = (box: SubtreeBox, x: number, topY: number): PositionedNode => {
    const centerY = topY + box.subtreeHeight / 2;
    const y = centerY - box.height / 2;
    const placed: PositionedNode = {
      node: box.node,
      depth: box.depth,
      x,
      y,
      width: box.width,
      height: box.height,
      collapsed: box.collapsed,
      hiddenDescendantCount: box.hiddenCount,
      branchIndex: box.branchIndex,
    };
    nodes.push(placed);
    maxX = Math.max(maxX, x + box.width);
    maxY = Math.max(maxY, y + box.height);

    if (box.children.length > 0) {
      const totalChildH =
        box.children.reduce((s, c) => s + c.subtreeHeight, 0) +
        (box.children.length - 1) * NODE_V_GAP;
      let cursorY = centerY - totalChildH / 2;
      for (const childBox of box.children) {
        const childPlaced = place(childBox, x + box.width + NODE_H_GAP, cursorY);
        edges.push({
          id: `${placed.node.id}->${childPlaced.node.id}`,
          fromX: placed.x + placed.width,
          fromY: placed.y + placed.height / 2,
          toX: childPlaced.x,
          toY: childPlaced.y + childPlaced.height / 2,
          branchIndex: childBox.branchIndex,
        });
        cursorY += childBox.subtreeHeight + NODE_V_GAP;
      }
    }
    return placed;
  };

  place(rootBox, 48, 48);
  return {
    nodes,
    edges,
    canvasWidth: Math.max(420, maxX + 96),
    canvasHeight: Math.max(280, maxY + 96),
  };
}

export function MindmapView({ notebookId, tabId, artifactId, relPath }: MindmapViewProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const openDocumentTab = useWorkbenchStore.getState().openDocumentTab;
  const streamState = useStudioStore(
    (s) => s.mindmapStreams[tabId] || (artifactId ? s.mindmapStreams[artifactId] : undefined)
  );
  const abortActiveJob = useStudioStore.getState().abortActiveJob;

  const isStreaming = streamState?.status === 'streaming';
  const candidateId = streamState?.artifactId || artifactId || tabId;
  const needsArtifactLookup =
    !isStreaming &&
    Boolean(candidateId) &&
    !candidateId.startsWith('art_') &&
    !candidateId.startsWith('draft_');

  const artifactsListQuery = useQuery({
    queryKey: ['studio-artifacts', notebookId],
    queryFn: () => listStudioArtifacts(notebookId),
    enabled: needsArtifactLookup,
    staleTime: 30_000,
  });

  const resolvedId = resolveArtifactId(
    artifactsListQuery.data?.items,
    candidateId,
    streamState?.relPath || relPath
  );

  const detailQuery = useQuery({
    queryKey: ['studio-artifact', notebookId, resolvedId],
    queryFn: () => getStudioArtifact(notebookId, resolvedId),
    enabled: !isStreaming && canFetchArtifactDetail(resolvedId, artifactsListQuery.isFetched),
  });

  const mindmap: MindmapSchema | null = useMemo(() => {
    if (isStreaming && streamState?.mindmap) return streamState.mindmap;
    if (detailQuery.data?.content && typeof detailQuery.data.content === 'object') {
      return detailQuery.data.content as MindmapSchema;
    }
    return streamState?.mindmap ?? null;
  }, [isStreaming, streamState?.mindmap, detailQuery.data?.content]);

  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  const [initializedKey, setInitializedKey] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1.25);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [smoothViewport, setSmoothViewport] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showOutline, setShowOutline] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const pendingFocusNodeIdRef = useRef<string | null>(null);

  const draggingRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(
    null
  );
  const stageRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef(1.25);
  const panRef = useRef({ x: 0, y: 0 });
  const autoFittedKeyRef = useRef<string | null>(null);
  const pendingAutoFitRef = useRef(false);
  const pendingPanRef = useRef<{ x: number; y: number } | null>(null);
  const panRafRef = useRef<number | null>(null);

  zoomRef.current = zoom;
  panRef.current = pan;

  useEffect(() => {
    return () => {
      if (panRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(panRafRef.current);
      }
    };
  }, []);

  const activeArtifactId =
    streamState?.artifactId ||
    detailQuery.data?.id ||
    (resolvedId.startsWith('draft_') ? undefined : resolvedId);

  const initKey =
    mindmap?.root && !isStreaming ? `${activeArtifactId || tabId}:${mindmap.title || ''}` : null;

  // Check if this mindmap already has persisted expand/zoom/pan state across tab switches
  const savedViewState = initKey
    ? useStudioStore.getState().mindmapViewStates[initKey] ?? null
    : null;

  // Derive immediate collapsed map on first frame: restore saved state if present, otherwise collapse all
  const effectiveCollapsedMap = useMemo(() => {
    if (!mindmap?.root) return collapsedMap;
    if (initKey && initializedKey !== initKey) {
      if (savedViewState) {
        return savedViewState.collapsedMap;
      }
      const allCollapsed: Record<string, boolean> = {};
      for (const id of collectBranchIds(mindmap.root)) {
        allCollapsed[id] = true;
      }
      return allCollapsed;
    }
    return collapsedMap;
  }, [mindmap?.root, initKey, initializedKey, collapsedMap, savedViewState]);

  // Restore persisted state when returning from another tab, or commit initial all-collapsed state once
  useEffect(() => {
    if (!mindmap?.root || !initKey) return;
    if (initializedKey === initKey) return;
    const persisted = useStudioStore.getState().mindmapViewStates[initKey];
    if (persisted) {
      setCollapsedMap(persisted.collapsedMap);
      setZoom(persisted.zoom);
      setPan(persisted.pan);
      setSelectedNodeId(persisted.selectedNodeId);
      autoFittedKeyRef.current = initKey;
      pendingAutoFitRef.current = false;
      setInitializedKey(initKey);
      return;
    }
    const allCollapsed: Record<string, boolean> = {};
    for (const id of collectBranchIds(mindmap.root)) {
      allCollapsed[id] = true;
    }
    setCollapsedMap(allCollapsed);
    setInitializedKey(initKey);
  }, [mindmap?.root, initKey, initializedKey]);

  // Continuously persist expand/collapse, zoom, pan and selection so tab switches never reset the mindmap
  useEffect(() => {
    if (!initKey || initializedKey !== initKey) return;
    useStudioStore.getState().saveMindmapViewState(initKey, {
      collapsedMap,
      zoom,
      pan,
      selectedNodeId,
    });
  }, [initKey, initializedKey, collapsedMap, zoom, pan, selectedNodeId]);

  // Direct mouse-wheel zoom anchored smoothly around the cursor pointer (no Ctrl required)
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setSmoothViewport(false);
      const rect = stageEl.getBoundingClientRect();
      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const factor = e.deltaY > 0 ? 0.9 : 1.11;
      const nextZoom = Number(Math.min(2.2, Math.max(0.35, curZoom * factor)).toFixed(2));
      if (nextZoom === curZoom) return;

      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;
      const ratio = nextZoom / curZoom;
      const nextPan = {
        x: Math.round(pointerX - (pointerX - curPan.x) * ratio),
        y: Math.round(pointerY - (pointerY - curPan.y) * ratio),
      };
      setZoom(nextZoom);
      setPan(nextPan);
    };
    stageEl.addEventListener('wheel', onWheel, { passive: false });
    return () => stageEl.removeEventListener('wheel', onWheel);
  }, [mindmap]);

  const promoteMutation = useMutation({
    mutationFn: () => {
      if (!activeArtifactId) throw new Error('导图尚未完成落盘');
      return promoteArtifactToNote(notebookId, activeArtifactId);
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      openDocumentTab({
        documentId: res.document_id,
        title: res.rel_path.split('/').pop() || '思维导图大纲.md',
        zone: 'notes',
        fileExt: '.md',
        relPath: res.rel_path,
      });
      pushToast('已将思维导图转为层级大纲笔记', 'success', res.rel_path);
    },
    onError: (err: Error) => pushToast('转存笔记失败', 'error', err.message),
  });

  const layout = useMemo(() => {
    if (!mindmap?.root) return null;
    return computeMindmapLayout(mindmap.root, effectiveCollapsedMap);
  }, [mindmap?.root, effectiveCollapsedMap]);

  const totalNodes = useMemo(
    () => (mindmap?.root ? 1 + countDescendants(mindmap.root) : 0),
    [mindmap?.root]
  );

  const selectedNode = useMemo(() => {
    if (!layout) return null;
    return layout.nodes.find((n) => n.node.id === selectedNodeId)?.node || layout.nodes[0]?.node || null;
  }, [layout, selectedNodeId]);

  const toggleCollapse = (nodeId: string) => {
    pendingAutoFitRef.current = true;
    setCollapsedMap((prev) => ({ ...prev, [nodeId]: !prev[nodeId] }));
  };

  const handleCollapseAll = () => {
    if (!mindmap?.root) return;
    pendingAutoFitRef.current = true;
    const next: Record<string, boolean> = {};
    for (const id of collectBranchIds(mindmap.root)) {
      next[id] = true;
    }
    setCollapsedMap(next);
  };

  const handleExpandAll = () => {
    pendingAutoFitRef.current = true;
    setCollapsedMap({});
  };

  const fitToStage = useCallback(
    (animate = false) => {
      if (!layout || layout.nodes.length === 0) return;
      const stageEl = stageRef.current;
      const isSingleRoot = layout.nodes.length === 1;
      if (!stageEl || stageEl.clientWidth <= 40 || stageEl.clientHeight <= 40) {
        setSmoothViewport(animate);
        setZoom(isSingleRoot ? 1.25 : 1);
        setPan({ x: 0, y: 0 });
        return;
      }

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of layout.nodes) {
        if (n.x < minX) minX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.x + n.width > maxX) maxX = n.x + n.width;
        if (n.y + n.height > maxY) maxY = n.y + n.height;
      }
      const contentW = Math.max(120, maxX - minX);
      const contentH = Math.max(56, maxY - minY);
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;

      const stageW = stageEl.clientWidth;
      const stageH = stageEl.clientHeight;
      const pad = isSingleRoot ? 80 : 64;
      const availW = Math.max(220, stageW - pad);
      const availH = Math.max(180, stageH - pad);

      let nextZoom: number;
      if (isSingleRoot) {
        // Prominent, comfortably large centered root node on first open / full collapse
        nextZoom = Number(Math.min(1.35, Math.max(1.18, (availW * 0.36) / contentW)).toFixed(2));
      } else {
        // Auto-fit entire expanded mindmap inside the visible viewport
        const rawFit = Math.min(availW / contentW, availH / contentH, 1.08);
        nextZoom = Number(Math.max(0.35, Math.min(1.08, rawFit)).toFixed(2));
      }

      const nextX = Math.round(stageW / 2 - centerX * nextZoom);
      const nextY = Math.round(stageH / 2 - centerY * nextZoom);
      setSmoothViewport(animate);
      setZoom(nextZoom);
      setPan({ x: nextX, y: nextY });
    },
    [layout]
  );

  // Center prominently once after initial collapsed layout is committed,
  // and smoothly auto-fit whenever the user expands or collapses branches.
  useEffect(() => {
    if (!layout || isStreaming || !mindmap?.root || !initKey) return;
    if (initializedKey !== initKey) return;

    const isInitialFit = autoFittedKeyRef.current !== initKey;
    const isExpandCollapseFit = pendingAutoFitRef.current;
    if (!isInitialFit && !isExpandCollapseFit) return;

    if (isInitialFit) autoFittedKeyRef.current = initKey;
    pendingAutoFitRef.current = false;

    const shouldAnimate = !isInitialFit;
    if (typeof requestAnimationFrame === 'function') {
      const id = requestAnimationFrame(() => fitToStage(shouldAnimate));
      return () => cancelAnimationFrame(id);
    }
    fitToStage(shouldAnimate);
  }, [layout, isStreaming, initKey, initializedKey, mindmap, fitToStage]);

  const handleResetView = () => {
    fitToStage(true);
  };

  const handleSelectOutlineNode = (nodeId: string) => {
    setSelectedNodeId(nodeId);
    if (mindmap?.root) {
      const ancestors = findAncestorBranchIds(mindmap.root, nodeId);
      if (ancestors && ancestors.length > 0) {
        setCollapsedMap((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const aid of ancestors) {
            if (next[aid]) {
              next[aid] = false;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
    }
    pendingFocusNodeIdRef.current = nodeId;
  };

  useEffect(() => {
    const focusId = pendingFocusNodeIdRef.current;
    if (!focusId || !layout) return;
    const target = layout.nodes.find((n) => n.node.id === focusId);
    if (!target) return;
    pendingFocusNodeIdRef.current = null;
    const stageEl = stageRef.current;
    if (!stageEl || stageEl.clientWidth <= 40 || stageEl.clientHeight <= 40) return;
    const curZoom = Math.max(0.75, zoomRef.current);
    const centerX = target.x + target.width / 2;
    const centerY = target.y + target.height / 2;
    setSmoothViewport(true);
    setZoom(curZoom);
    setPan({
      x: Math.round(stageEl.clientWidth / 2 - centerX * curZoom),
      y: Math.round(stageEl.clientHeight / 2 - centerY * curZoom),
    });
  }, [layout, selectedNodeId]);

  const renderOutlineNode = (node: MindmapNode, depth = 0) => (
    <div key={node.id} style={{ paddingLeft: `${depth * 12}px` }} className="space-y-1">
      <button
        type="button"
        onClick={() => handleSelectOutlineNode(node.id)}
        className={cn(
          'flex w-full items-center justify-between gap-1.5 rounded px-2 py-1 text-left text-[12.5px] transition-colors cursor-pointer',
          selectedNode?.id === node.id
            ? 'bg-accent-soft text-accent font-medium'
            : 'text-secondary-foreground hover:bg-muted hover:text-foreground'
        )}
      >
        <span className="truncate">{node.label}</span>
        {node.citations.length > 0 && (
          <span className="shrink-0 font-mono text-[12px] text-accent">
            [{node.citations.length}]
          </span>
        )}
      </button>
      {node.children.map((ch) => renderOutlineNode(ch, depth + 1))}
    </div>
  );

  if (!mindmap && detailQuery.isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        正在加载交互式思维导图...
      </div>
    );
  }

  if (!mindmap && detailQuery.isError) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <AlertCircle className="h-6 w-6 text-warning" aria-hidden="true" />
        <div className="text-[14px] font-medium text-foreground">{t('common.loadFailed')}</div>
        <p className="max-w-sm text-[12.5px] text-muted-foreground">
          {(detailQuery.error as Error | null)?.message || '无法加载思维导图内容'}
        </p>
        <Button size="sm" variant="outline" onClick={() => void detailQuery.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    );
  }

  const queryLower = search.trim().toLowerCase();

  return (
    <div className="flex h-full flex-col bg-canvas">
      {/* Toolbar */}
      <div className="flex min-h-10 flex-wrap shrink-0 items-center justify-between gap-2 border-b border-border bg-elevated px-3 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <StudioKindIcon kind="mindmap" size="xs" />
          <span className="truncate text-xs font-semibold text-foreground">
            {mindmap?.title || '思维导图'}
          </span>
          <Badge variant="neutral" className="shrink-0 font-mono tabular-nums">
            {t('studio.mindmapNodes', { count: totalNodes })}
          </Badge>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
          <div className="relative hidden lg:block w-36 mr-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('studio.mindmapSearch')}
              className="h-7 pl-6 text-[12px]"
              aria-label={t('studio.mindmapSearch')}
            />
          </div>

          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.15).toFixed(2))))}
            aria-label="缩小导图"
            title="缩小（也可直接滚轮缩放）"
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <span className="w-10 text-center font-mono text-[12px] text-secondary-foreground tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
            aria-label="放大导图"
            title="放大（也可直接滚轮缩放）"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={handleResetView}
            aria-label="重置视图居中"
            title="自适应居中"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>

          <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />

          <Button
            size="icon-sm"
            variant="ghost"
            onClick={handleExpandAll}
            aria-label="展开全部分支"
            title="展开全部"
          >
            <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={handleCollapseAll}
            aria-label="收起全部分支"
            title="全部收起"
          >
            <ChevronsDownUp className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => setShowOutline((v) => !v)}
            aria-label="切换树形大纲侧栏"
            title="树形大纲视图"
            className={cn(showOutline && 'bg-accent-soft text-accent')}
          >
            <ListTree className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>

          {isStreaming ? (
            <Button size="xs" variant="destructive" onClick={abortActiveJob}>
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              停止
            </Button>
          ) : (
            <Button
              size="xs"
              variant="secondary"
              disabled={!activeArtifactId || promoteMutation.isPending}
              onClick={() => promoteMutation.mutate()}
            >
              {promoteMutation.isPending ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
              )}
              {t('studio.promoteNotes')}
            </Button>
          )}
        </div>
      </div>

      {/* Streaming Banner */}
      {isStreaming && streamState && (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-accent-soft/75 px-4 py-1.5 text-xs text-accent">
          <div className="flex items-center gap-2 min-w-0">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
            <span className="truncate font-medium">{streamState.stageDetail}</span>
          </div>
          <span className="shrink-0 font-mono text-[12px] tabular-nums">
            已生成 {streamState.receivedBranches} 个分支
          </span>
        </div>
      )}

      {/* Error / Aborted Banner */}
      {streamState?.status === 'error' && streamState.error && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b border-destructive/30 bg-destructive-bg/70 px-4 py-1.5 text-xs text-destructive"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate font-medium">{streamState.error}</span>
        </div>
      )}

      {/* Main Split: Optional Outline + Free-Pan / Wheel-Zoom Interactive Canvas */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {showOutline && mindmap?.root && (
          <aside className="w-60 shrink-0 overflow-y-auto border-r border-border bg-sidebar/75 p-2.5">
            <div className="mb-2 px-1 text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">
              层级大纲导航 ({collectBranchIds(mindmap.root).length} 分支)
            </div>
            {renderOutlineNode(mindmap.root)}
          </aside>
        )}

        <div
          ref={stageRef}
          data-testid="mindmap-stage"
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            if ((e.target as HTMLElement).closest('button, [data-mindmap-node="true"]')) return;
            setSmoothViewport(false);
            setIsPanning(true);
            draggingRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              panX: pan.x,
              panY: pan.y,
            };
          }}
          onMouseMove={(e) => {
            if (!draggingRef.current) return;
            const dx = e.clientX - draggingRef.current.startX;
            const dy = e.clientY - draggingRef.current.startY;
            const nextPan = {
              x: draggingRef.current.panX + dx,
              y: draggingRef.current.panY + dy,
            };
            pendingPanRef.current = nextPan;
            if (typeof requestAnimationFrame !== 'function') {
              pendingPanRef.current = null;
              setPan(nextPan);
            } else if (panRafRef.current === null) {
              panRafRef.current = requestAnimationFrame(() => {
                panRafRef.current = null;
                if (pendingPanRef.current) {
                  setPan(pendingPanRef.current);
                  pendingPanRef.current = null;
                }
              });
            }
          }}
          onMouseUp={() => {
            draggingRef.current = null;
            setIsPanning(false);
            if (panRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
              cancelAnimationFrame(panRafRef.current);
              panRafRef.current = null;
            }
            if (pendingPanRef.current) {
              setPan(pendingPanRef.current);
              pendingPanRef.current = null;
            }
          }}
          onMouseLeave={() => {
            draggingRef.current = null;
            setIsPanning(false);
            if (panRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
              cancelAnimationFrame(panRafRef.current);
              panRafRef.current = null;
            }
            if (pendingPanRef.current) {
              setPan(pendingPanRef.current);
              pendingPanRef.current = null;
            }
          }}
          className="relative flex-1 overflow-hidden cursor-grab active:cursor-grabbing select-none"
          style={{
            backgroundImage:
              'radial-gradient(hsl(var(--border-strong) / 0.45) 1px, transparent 1px)',
            backgroundSize: '18px 18px',
          }}
        >
          {layout && (
            <div
              className="relative origin-top-left"
              style={{
                width: layout.canvasWidth,
                height: layout.canvasHeight,
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                transition: smoothViewport
                  ? 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1)'
                  : 'none',
                willChange: isPanning || smoothViewport ? 'transform' : undefined,
              }}
            >
              {/* Bezier Connector Layer */}
              <svg
                width={layout.canvasWidth}
                height={layout.canvasHeight}
                className="pointer-events-none absolute inset-0"
                aria-hidden="true"
              >
                {layout.edges.map((edge) => {
                  const midX = (edge.fromX + edge.toX) / 2;
                  const stroke = BRANCH_COLORS[edge.branchIndex % BRANCH_COLORS.length];
                  return (
                    <path
                      key={edge.id}
                      d={`M ${edge.fromX} ${edge.fromY} C ${midX} ${edge.fromY}, ${midX} ${edge.toY}, ${edge.toX} ${edge.toY}`}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={2}
                      className="mindmap-edge-animated"
                    />
                  );
                })}
              </svg>

              {/* Interactive HTML Node Cards with Smooth Expand/Reflow Animation */}
              {layout.nodes.map((item) => {
                const { node, depth, x, y, width, height, collapsed, hiddenDescendantCount, branchIndex } =
                  item;
                const accent = BRANCH_COLORS[branchIndex % BRANCH_COLORS.length];
                const isSelected = selectedNode?.id === node.id;
                const isMatch =
                  Boolean(queryLower) && node.label.toLowerCase().includes(queryLower);
                const hasChildren = node.children.length > 0;

                return (
                  <div
                    key={node.id}
                    data-mindmap-node="true"
                    data-testid={`mindmap-node-${node.id}`}
                    onClick={() => setSelectedNodeId(node.id)}
                    style={{
                      left: x,
                      top: y,
                      width,
                      minHeight: height,
                      borderLeftColor: depth > 0 ? accent : undefined,
                    }}
                    className={cn(
                      'mindmap-node-animated absolute flex flex-col justify-center rounded-xl border px-3.5 py-2.5 text-left cursor-pointer',
                      depth === 0
                        ? 'border-accent bg-accent text-accent-foreground shadow-popover'
                        : 'border-border border-l-[3px] bg-elevated text-foreground shadow-subtle hover:border-border-strong',
                      isSelected && depth > 0 && 'ring-2 ring-accent/45 border-accent/60',
                      isMatch && 'ring-2 ring-warning bg-warning-bg/60'
                    )}
                  >
                    <div
                      className={cn(
                        'leading-snug tracking-tight',
                        depth === 0
                          ? 'text-[16px] font-bold'
                          : depth === 1
                            ? 'text-[15.5px] font-bold'
                            : 'text-[15px] font-semibold'
                      )}
                    >
                      <MathText text={node.label} />
                    </div>

                    {node.citations.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {node.citations.slice(0, 2).map((c, ci) => (
                          <StudioCitationChip
                            key={`${node.id}-c-${ci}`}
                            citation={c}
                            compact
                            className={
                              depth === 0
                                ? 'border-white/25 bg-white/12 px-1.5 py-0 text-[10.5px] text-white/90 hover:bg-white/22'
                                : 'border-border/70 bg-canvas/70 px-1.5 py-0 text-[10.5px] font-normal text-muted-foreground opacity-80 hover:border-accent/45 hover:text-accent hover:opacity-100'
                            }
                          />
                        ))}
                      </div>
                    )}

                    {/* Expand / Collapse Branch Toggle (including Root node!) */}
                    {hasChildren && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCollapse(node.id);
                        }}
                        aria-label={collapsed ? `展开 ${node.label}` : `收起 ${node.label}`}
                        data-testid={`mindmap-toggle-${node.id}`}
                        className={cn(
                          'absolute -right-3.5 top-1/2 flex h-6 min-w-6 -translate-y-1/2 items-center justify-center rounded-full border px-1.5 font-mono text-[11.5px] font-semibold shadow-subtle transition-all hover:scale-105 cursor-pointer',
                          collapsed
                            ? 'border-accent bg-elevated text-accent hover:bg-accent hover:text-accent-foreground'
                            : 'border-border bg-elevated text-secondary-foreground hover:border-accent hover:text-accent'
                        )}
                      >
                        {collapsed ? (
                          <span className="inline-flex items-center gap-0.5">
                            <Plus className="h-2.5 w-2.5" aria-hidden="true" />
                            {hiddenDescendantCount}
                          </span>
                        ) : (
                          <Minus className="h-2.5 w-2.5" aria-hidden="true" />
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Selected Node Inspector Footer */}
      {selectedNode && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-elevated px-4 py-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Badge variant="accent">当前节点</Badge>
            <span className="truncate font-medium text-foreground">{selectedNode.label}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedNode.citations.length > 0 ? (
              selectedNode.citations.map((c, idx) => (
                <StudioCitationChip key={`sel-c-${idx}`} citation={c} />
              ))
            ) : (
              <span className="text-[12px] text-muted-foreground">
                滚轮缩放画布 · 拖拽空白平移 · 点击节点 + 展开分支
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
