import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Columns2,
  ExternalLink,
  FileCode2,
  FilePlus2,
  FileText,
  Focus,
  Loader2,
  Maximize2,
  Network,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { createNote, fetchNotebookGraph } from '@/api/endpoints/tree';
import type { GraphEdge, GraphEdgeKind, GraphNode, GraphNodeKind } from '@/api/types';
import { useContainerWidth } from '@/hooks/useContainerWidth';
import { useWorkbenchStore } from '@/stores/useWorkbenchStore';
import { inferStudioTypeFromPath } from '@/views/Workbench/CenterCanvasPane/StudioCanvas/StudioCitationChip';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { pushToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

interface GraphViewProps {
  notebookId: string;
}

interface SimNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  pinned: boolean;
}

interface PhysicsParams {
  centerForce: number;
  repelForce: number;
  linkForce: number;
}

const DEFAULT_PHYSICS: PhysicsParams = {
  centerForce: 0.012,
  repelForce: 14500,
  linkForce: 0.042,
};

const KIND_META: Record<
  GraphNodeKind,
  {
    label: string;
    shortLabel: string;
    fillVar: string;
    strokeVar: string;
    dotClass: string;
    badgeClass: string;
  }
> = {
  note: {
    label: 'Markdown 笔记',
    shortLabel: '笔记',
    fillVar: 'hsl(var(--accent-primary))',
    strokeVar: 'hsl(var(--accent-primary-hover))',
    dotClass: 'bg-accent',
    badgeClass: 'border-accent/35 bg-accent-soft text-accent',
  },
  source: {
    label: '原始来源资料',
    shortLabel: '来源',
    fillVar: 'hsl(var(--grounding-zeroloss))',
    strokeVar: 'hsl(var(--grounding-zeroloss))',
    dotClass: 'bg-grounding-zeroloss',
    badgeClass: 'border-grounding-zeroloss-border bg-grounding-zeroloss-bg text-grounding-zeroloss',
  },
  studio: {
    label: 'Studio 产物',
    shortLabel: 'Studio',
    fillVar: 'hsl(var(--status-warning))',
    strokeVar: 'hsl(var(--status-warning))',
    dotClass: 'bg-warning',
    badgeClass: 'border-warning-border bg-warning-bg text-warning',
  },
  unresolved: {
    label: '未建双链',
    shortLabel: '未建双链',
    fillVar: 'hsl(var(--surface-elevated))',
    strokeVar: 'hsl(var(--text-muted))',
    dotClass: 'border border-dashed border-muted-foreground bg-transparent',
    badgeClass: 'border-border-strong bg-muted text-secondary-foreground',
  },
};

const EDGE_KIND_META: Record<
  GraphEdgeKind,
  { label: string; stroke: string; dashArray?: string }
> = {
  wikilink: {
    label: '双链 [[wikilink]]',
    stroke: 'hsl(var(--accent-primary))',
  },
  studio_source: {
    label: 'Studio 来源溯源',
    stroke: 'hsl(var(--status-warning))',
    dashArray: '5 3',
  },
  note_citation: {
    label: '笔记出处引用',
    stroke: 'hsl(var(--grounding-zeroloss))',
    dashArray: '2.5 2.5',
  },
};

function nodeRadius(node: GraphNode): number {
  const base = node.kind === 'unresolved' ? 8.5 : 10;
  return Math.min(18, base + Math.sqrt(Math.max(0, node.degree)) * 2.4);
}

function stableHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

/**
 * Seed initial positions in a compact golden-angle spiral near the origin so the
 * live Obsidian-style gravity engine blooms outward organically on mount.
 */
function buildInitialSimNodes(
  nodes: GraphNode[],
  prevMap: Map<string, SimNode>
): Map<string, SimNode> {
  const next = new Map<string, SimNode>();
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  nodes.forEach((n, idx) => {
    const existing = prevMap.get(n.id);
    const r = nodeRadius(n);
    if (existing) {
      next.set(n.id, { ...existing, radius: r });
      return;
    }
    const seed = stableHash(n.id);
    const angle = idx * goldenAngle + (seed - 0.5) * 0.4;
    const dist = 85 + Math.sqrt(idx + 1) * 76;
    next.set(n.id, {
      id: n.id,
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
      vx: 0,
      vy: 0,
      radius: r,
      pinned: false,
    });
  });
  return next;
}

/**
 * Advance one frame of Obsidian-style force-directed physics:
 * - Soft centering gravity pulls constellations together
 * - Inverse-square node repulsion + collision padding prevents overlap
 * - Hooke spring tension along edges drags connected neighbors elastically
 */
function stepPhysics(
  simMap: Map<string, SimNode>,
  edges: GraphEdge[],
  params: PhysicsParams,
  alpha: number,
  activeDragNodeId: string | null
): number {
  const list = Array.from(simMap.values());
  const count = list.length;
  if (count === 0) return 0;

  const { centerForce, repelForce, linkForce } = params;
  const stepScale = Math.max(0.28, Math.min(1, alpha + 0.25));

  // 1. Pairwise repulsion + soft collision radius
  for (let i = 0; i < count; i++) {
    const a = list[i];
    for (let j = i + 1; j < count; j++) {
      const b = list[j];
      let dx = a.x - b.x;
      let dy = a.y - b.y;
      let distSq = dx * dx + dy * dy;
      if (distSq < 1) {
        const angle = (stableHash(a.id + b.id) || 0.37) * Math.PI * 2;
        dx = Math.cos(angle) * 2;
        dy = Math.sin(angle) * 2;
        distSq = 4;
      }
      const dist = Math.sqrt(distSq);
      const minGap = a.radius + b.radius + 112;
      let f = repelForce / Math.max(distSq, 620);
      if (dist < minGap) {
        f += ((minGap - dist) / minGap) * 4.4;
      }
      const fx = (dx / dist) * f * stepScale;
      const fy = (dy / dist) * f * stepScale;

      if (!a.pinned && a.id !== activeDragNodeId) {
        a.vx += fx;
        a.vy += fy;
      }
      if (!b.pinned && b.id !== activeDragNodeId) {
        b.vx -= fx;
        b.vy -= fy;
      }
    }
  }

  // 2. Elastic spring attraction along edges
  for (const edge of edges) {
    const a = simMap.get(edge.source);
    const b = simMap.get(edge.target);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 1;
    const desired = edge.kind === 'wikilink' ? 175 : 205;
    const displacement = dist - desired;
    const pull = displacement * linkForce * stepScale;
    const fx = (dx / dist) * pull;
    const fy = (dy / dist) * pull;

    if (!a.pinned && a.id !== activeDragNodeId) {
      a.vx += fx;
      a.vy += fy;
    }
    if (!b.pinned && b.id !== activeDragNodeId) {
      b.vx -= fx;
      b.vy -= fy;
    }
  }

  // 3. Centering gravity + damped velocity integration
  let maxMotion = 0;
  for (const n of list) {
    if (n.pinned || n.id === activeDragNodeId) {
      n.vx = 0;
      n.vy = 0;
      continue;
    }
    n.vx += -n.x * centerForce * stepScale;
    n.vy += -n.y * centerForce * stepScale;

    n.vx *= 0.82;
    n.vy *= 0.82;

    const speed = Math.hypot(n.vx, n.vy);
    const maxSpeed = 24;
    if (speed > maxSpeed) {
      n.vx = (n.vx / speed) * maxSpeed;
      n.vy = (n.vy / speed) * maxSpeed;
    }

    n.x += n.vx;
    n.y += n.vy;
    if (speed > maxMotion) maxMotion = speed;
  }

  return maxMotion;
}

function snapshotSimNodes(simMap: Map<string, SimNode>): Record<string, SimNode> {
  const out: Record<string, SimNode> = {};
  simMap.forEach((node, id) => {
    out[id] = { ...node };
  });
  return out;
}

const EMPTY_GRAPH_NODES: GraphNode[] = [];
const EMPTY_GRAPH_EDGES: GraphEdge[] = [];

export function GraphView({ notebookId }: GraphViewProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { openDocumentTab, toggleSplitView } = useWorkbenchStore.getState();
  const { ref: containerRef, width: containerWidth } = useContainerWidth(760);
  const svgWrapRef = useRef<HTMLDivElement | null>(null);

  const [showNotes, setShowNotes] = useState(true);
  const [showSources, setShowSources] = useState(true);
  const [showStudio, setShowStudio] = useState(true);
  const [showUnresolved, setShowUnresolved] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [clickMode, setClickMode] = useState<'open' | 'inspect'>('open');
  const [showPhysicsPanel, setShowPhysicsPanel] = useState(false);
  const [physics, setPhysics] = useState<PhysicsParams>(DEFAULT_PHYSICS);

  const [positions, setPositions] = useState<Record<string, SimNode>>({});
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const simNodesRef = useRef<Map<string, SimNode>>(new Map());
  const edgesRef = useRef<GraphEdge[]>([]);
  const physicsRef = useRef<PhysicsParams>(DEFAULT_PHYSICS);
  const alphaRef = useRef(0);
  const simRafRef = useRef<number | null>(null);
  const draggingNodeIdRef = useRef<string | null>(null);
  const zoomRef = useRef(1);

  useEffect(() => {
    physicsRef.current = physics;
  }, [physics]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  const dragStateRef = useRef<
    | {
        mode: 'pan';
        pointerId: number;
        startClientX: number;
        startClientY: number;
        originPanX: number;
        originPanY: number;
        moved: boolean;
      }
    | {
        mode: 'node';
        pointerId: number;
        nodeId: string;
        startClientX: number;
        startClientY: number;
        originX: number;
        originY: number;
        moved: boolean;
      }
    | null
  >(null);

  const pendingPanRef = useRef<{ x: number; y: number } | null>(null);
  const panRafRef = useRef<number | null>(null);

  const stopPhysicsLoop = useCallback(() => {
    if (simRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(simRafRef.current);
      simRafRef.current = null;
    }
  }, []);

  const startPhysicsLoop = useCallback(() => {
    if (simRafRef.current !== null) return;
    if (typeof requestAnimationFrame !== 'function') {
      // Non-browser test fallback: settle deterministically in memory
      for (let i = 0; i < 45; i++) {
        stepPhysics(simNodesRef.current, edgesRef.current, physicsRef.current, 0.7, null);
      }
      setPositions(snapshotSimNodes(simNodesRef.current));
      return;
    }

    const tick = () => {
      simRafRef.current = null;
      const activeDrag = draggingNodeIdRef.current;
      const maxMotion = stepPhysics(
        simNodesRef.current,
        edgesRef.current,
        physicsRef.current,
        alphaRef.current,
        activeDrag
      );

      if (activeDrag) {
        alphaRef.current = Math.max(alphaRef.current, 0.42);
      } else {
        alphaRef.current *= 0.978;
      }

      setPositions(snapshotSimNodes(simNodesRef.current));

      if (activeDrag || alphaRef.current > 0.012 || maxMotion > 0.08) {
        simRafRef.current = requestAnimationFrame(tick);
      } else {
        alphaRef.current = 0;
      }
    };

    simRafRef.current = requestAnimationFrame(tick);
  }, []);

  const reheatPhysics = useCallback(
    (energy = 0.85) => {
      alphaRef.current = Math.max(alphaRef.current, energy);
      startPhysicsLoop();
    },
    [startPhysicsLoop]
  );

  useEffect(() => {
    return () => {
      stopPhysicsLoop();
      if (panRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(panRafRef.current);
      }
    };
  }, [stopPhysicsLoop]);

  const graphQuery = useQuery({
    queryKey: ['graph', notebookId],
    queryFn: () =>
      fetchNotebookGraph(notebookId, {
        include_sources: true,
        include_studio: true,
        include_unresolved: true,
      }),
  });

  const allNodes = graphQuery.data?.nodes ?? EMPTY_GRAPH_NODES;
  const allEdges = graphQuery.data?.edges ?? EMPTY_GRAPH_EDGES;

  // Apply client-side filters uniformly across all 4 node types while preserving physics state
  const visibleNodes = useMemo(() => {
    return allNodes.filter((n) => {
      if (n.kind === 'note' && !showNotes) return false;
      if (n.kind === 'source' && !showSources) return false;
      if (n.kind === 'studio' && !showStudio) return false;
      if (n.kind === 'unresolved' && !showUnresolved) return false;
      return true;
    });
  }, [allNodes, showNotes, showSources, showStudio, showUnresolved]);

  const visibleNodeMap = useMemo(
    () => new Map<string, GraphNode>(visibleNodes.map((n) => [n.id, n])),
    [visibleNodes]
  );

  const visibleEdges = useMemo(() => {
    return allEdges.filter((e) => visibleNodeMap.has(e.source) && visibleNodeMap.has(e.target));
  }, [allEdges, visibleNodeMap]);

  // Fit graph into viewport cleanly
  const fitToViewport = useCallback(
    (posMap?: Record<string, SimNode>) => {
      const vals = posMap
        ? Object.values(posMap)
        : Array.from(simNodesRef.current.values()).filter((n) => visibleNodeMap.has(n.id));
      const wrap = svgWrapRef.current;
      const w = wrap?.clientWidth || containerWidth || 720;
      const h = wrap?.clientHeight || 480;
      if (vals.length === 0) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of vals) {
        minX = Math.min(minX, p.x - 84);
        maxX = Math.max(maxX, p.x + 84);
        minY = Math.min(minY, p.y - 60);
        maxY = Math.max(maxY, p.y + 60);
      }
      const spanX = Math.max(260, maxX - minX);
      const spanY = Math.max(220, maxY - minY);
      const nextZoom = Math.min(1.25, Math.max(0.5, Math.min((w - 72) / spanX, (h - 72) / spanY)));
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;
      setZoom(Number(nextZoom.toFixed(2)));
      setPan({ x: -centerX * nextZoom, y: -centerY * nextZoom });
    },
    [containerWidth, visibleNodeMap]
  );

  const didInitialFitRef = useRef(false);
  const fitToViewportRef = useRef(fitToViewport);
  fitToViewportRef.current = fitToViewport;

  // Sync graph topology into live physics engine with gentle pre-warm + live bloom
  useEffect(() => {
    edgesRef.current = allEdges;
    const seeded = buildInitialSimNodes(allNodes, simNodesRef.current);
    const isFresh = simNodesRef.current.size === 0 && seeded.size > 0;
    simNodesRef.current = seeded;

    if (seeded.size === 0) {
      setPositions({});
      return;
    }

    // Short warm-up so nodes start spaced cleanly, then animate live elastic settling
    if (isFresh) {
      for (let i = 0; i < 42; i++) {
        stepPhysics(simNodesRef.current, allEdges, physicsRef.current, 0.85, null);
      }
    }

    const snap = snapshotSimNodes(simNodesRef.current);
    setPositions(snap);

    if (!didInitialFitRef.current && Object.keys(snap).length > 0) {
      didInitialFitRef.current = true;
      fitToViewportRef.current(snap);
    }

    reheatPhysics(isFresh ? 0.9 : 0.45);
  }, [allNodes, allEdges, reheatPhysics]);

  useEffect(() => {
    didInitialFitRef.current = false;
    simNodesRef.current = new Map();
    setSelectedId(null);
    setHoveredId(null);
    setIsDragging(false);
    draggingNodeIdRef.current = null;
  }, [notebookId]);

  const searchLower = searchQuery.trim().toLowerCase();
  const matchedIds = useMemo(() => {
    if (!searchLower) return new Set<string>();
    const set = new Set<string>();
    for (const n of visibleNodes) {
      if (
        n.label.toLowerCase().includes(searchLower) ||
        n.title.toLowerCase().includes(searchLower) ||
        (n.rel_path && n.rel_path.toLowerCase().includes(searchLower))
      ) {
        set.add(n.id);
      }
    }
    return set;
  }, [visibleNodes, searchLower]);

  // Visual highlight reacts to hover OR selection (Obsidian behavior)
  const activeFocusId =
    (hoveredId && visibleNodeMap.has(hoveredId) ? hoveredId : null) ||
    (selectedId && visibleNodeMap.has(selectedId) ? selectedId : null);

  // Detail card ONLY reacts to explicit selection (NEVER on accidental hover) and hides while dragging
  const inspectedNode =
    !isDragging && selectedId && visibleNodeMap.has(selectedId)
      ? visibleNodeMap.get(selectedId) ?? null
      : null;

  const { neighborIds } = useMemo(() => {
    const nSet = new Set<string>();
    if (!activeFocusId) return { neighborIds: nSet };
    nSet.add(activeFocusId);
    for (const e of visibleEdges) {
      if (e.source === activeFocusId) nSet.add(e.target);
      else if (e.target === activeFocusId) nSet.add(e.source);
    }
    return { neighborIds: nSet };
  }, [activeFocusId, visibleEdges]);

  const inspectedEdges = useMemo(() => {
    if (!inspectedNode) return [];
    return visibleEdges.filter(
      (e) => e.source === inspectedNode.id || e.target === inspectedNode.id
    );
  }, [inspectedNode, visibleEdges]);

  const createNoteMutation = useMutation({
    mutationFn: async (targetLabel: string) => {
      const cleanName = targetLabel.replace(/[\\/:*?"<>|]+/g, '_').trim() || '新建双链笔记';
      const filename = cleanName.toLowerCase().endsWith('.md') ? cleanName : `${cleanName}.md`;
      const titleStem = filename.replace(/\.md$/i, '');
      return createNote(notebookId, {
        rel_path: `notes/${filename}`,
        content: `# ${titleStem}\n\n> 由关系图谱从双链 \`[[${targetLabel}]]\` 创建。\n\n`,
      });
    },
    onSuccess: (created, targetLabel) => {
      void queryClient.invalidateQueries({ queryKey: ['graph', notebookId] });
      void queryClient.invalidateQueries({ queryKey: ['tree', notebookId] });
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] });
      setSelectedId(created.document_id);
      pushToast(`已创建双链笔记「${targetLabel}.md」并刷新图谱`, 'success', created.rel_path);
    },
    onError: (err: Error) => {
      pushToast('创建双链笔记失败', 'error', err.message);
    },
  });

  const openNodeInCanvas = (node: GraphNode, inSplit = false) => {
    if (!node.exists || node.kind === 'unresolved') {
      setSelectedId(node.id);
      return;
    }
    const studioType =
      node.kind === 'studio'
        ? node.artifact_type || inferStudioTypeFromPath(node.rel_path || '', node.file_ext) || undefined
        : undefined;
    const targetDocId = node.artifact_id || node.id;
    openDocumentTab({
      documentId: targetDocId,
      artifactId: node.artifact_id ?? undefined,
      title: node.title || node.label,
      zone: node.zone,
      fileExt: node.file_ext || (node.kind === 'note' ? '.md' : '.pdf'),
      relPath: node.rel_path || '',
      studioType,
    });
    if (inSplit) {
      toggleSplitView('__graph__');
    }
  };

  const handleNodeClick = (node: GraphNode, shiftKey: boolean) => {
    if (node.kind === 'unresolved' || !node.exists) {
      setSelectedId(node.id);
      return;
    }
    if (shiftKey || clickMode === 'inspect') {
      setSelectedId((prev) => (prev === node.id ? null : node.id));
      return;
    }
    setSelectedId(node.id);
    openNodeInCanvas(node, false);
  };

  const focusOnNode = (nodeId: string) => {
    const pos = simNodesRef.current.get(nodeId) ?? positions[nodeId];
    setSelectedId(nodeId);
    if (pos) {
      const targetZoom = Math.max(zoom, 1.05);
      setZoom(targetZoom);
      setPan({ x: -pos.x * targetZoom, y: -pos.y * targetZoom });
    }
  };

  const handleResetView = () => {
    const fresh = buildInitialSimNodes(allNodes, new Map());
    for (let i = 0; i < 28; i++) {
      stepPhysics(fresh, allEdges, physicsRef.current, 0.9, null);
    }
    simNodesRef.current = fresh;
    const snap = snapshotSimNodes(fresh);
    setPositions(snap);
    fitToViewport(snap);
    reheatPhysics(0.95);
  };

  // Native non-passive wheel zoom listener so preventDefault works cleanly without Chromium passive warnings
  useEffect(() => {
    const wrapEl = svgWrapRef.current;
    if (!wrapEl) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      setZoom((z) => Number(Math.min(2.6, Math.max(0.35, z * factor)).toFixed(2)));
    };
    wrapEl.addEventListener('wheel', onWheel, { passive: false });
    return () => wrapEl.removeEventListener('wheel', onWheel);
  }, [visibleNodes.length]);

  const pointerClickHandledRef = useRef(false);
  const lastNodeDraggedRef = useRef(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (typeof e.button === 'number' && e.button !== 0) return;
    if ((e.target as Element).closest('[data-graph-node="true"]')) return;
    const cx = Number.isFinite(e.clientX) ? e.clientX : 0;
    const cy = Number.isFinite(e.clientY) ? e.clientY : 0;
    if (typeof e.currentTarget.setPointerCapture === 'function' && Number.isFinite(e.pointerId)) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic test events without active pointerId
      }
    }
    dragStateRef.current = {
      mode: 'pan',
      pointerId: e.pointerId,
      startClientX: cx,
      startClientY: cy,
      originPanX: pan.x,
      originPanY: pan.y,
      moved: false,
    };
  };

  const handleNodePointerDown = (e: React.PointerEvent, node: GraphNode) => {
    if (typeof e.button === 'number' && e.button !== 0) return;
    e.stopPropagation();
    const pos = simNodesRef.current.get(node.id) ?? positions[node.id];
    if (!pos) return;
    const cx = Number.isFinite(e.clientX) ? e.clientX : 0;
    const cy = Number.isFinite(e.clientY) ? e.clientY : 0;
    pointerClickHandledRef.current = false;
    lastNodeDraggedRef.current = false;
    dragStateRef.current = {
      mode: 'node',
      pointerId: e.pointerId,
      nodeId: node.id,
      startClientX: cx,
      startClientY: cy,
      originX: pos.x,
      originY: pos.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    const cx = Number.isFinite(e.clientX) ? e.clientX : drag.startClientX;
    const cy = Number.isFinite(e.clientY) ? e.clientY : drag.startClientY;
    const dx = cx - drag.startClientX;
    const dy = cy - drag.startClientY;

    if (drag.mode === 'pan') {
      if (!drag.moved && Math.hypot(dx, dy) >= 3) {
        drag.moved = true;
        setIsDragging(true);
      }
      const nextPan = { x: drag.originPanX + dx, y: drag.originPanY + dy };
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
    } else if (drag.mode === 'node') {
      if (!drag.moved && Math.hypot(dx, dy) >= 4) {
        drag.moved = true;
        lastNodeDraggedRef.current = true;
        draggingNodeIdRef.current = drag.nodeId;
        setIsDragging(true);
        if (
          svgRef.current &&
          typeof svgRef.current.setPointerCapture === 'function' &&
          Number.isFinite(drag.pointerId)
        ) {
          try {
            svgRef.current.setPointerCapture(drag.pointerId);
          } catch {
            // Ignore synthetic test events
          }
        }
        reheatPhysics(0.75);
      }
      if (drag.moved) {
        const nextX = drag.originX + dx / Math.max(0.2, zoomRef.current);
        const nextY = drag.originY + dy / Math.max(0.2, zoomRef.current);
        const liveNode = simNodesRef.current.get(drag.nodeId);
        if (liveNode) {
          liveNode.x = nextX;
          liveNode.y = nextY;
          liveNode.vx = 0;
          liveNode.vy = 0;
        }
        setPositions(snapshotSimNodes(simNodesRef.current));
      }
    }
  };

  const finishDrag = (e: React.PointerEvent | null) => {
    if (panRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(panRafRef.current);
      panRafRef.current = null;
    }
    if (pendingPanRef.current) {
      setPan(pendingPanRef.current);
      pendingPanRef.current = null;
    }
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    if (
      drag &&
      svgRef.current &&
      typeof svgRef.current.releasePointerCapture === 'function' &&
      Number.isFinite(drag.pointerId)
    ) {
      try {
        svgRef.current.releasePointerCapture(drag.pointerId);
      } catch {
        // Ignore if not captured
      }
    }

    if (draggingNodeIdRef.current) {
      const draggedId = draggingNodeIdRef.current;
      const draggedNode = simNodesRef.current.get(draggedId);
      if (draggedNode) {
        // Preserve user's manually adjusted position while letting neighbors settle around it
        draggedNode.pinned = true;
        draggedNode.vx = 0;
        draggedNode.vy = 0;
      }
      draggingNodeIdRef.current = null;
      setPositions(snapshotSimNodes(simNodesRef.current));
      reheatPhysics(0.55);
    }
    setIsDragging(false);

    if (!drag || !e) return;
    if (drag.mode === 'node' && !drag.moved) {
      const node = visibleNodeMap.get(drag.nodeId);
      if (node) {
        pointerClickHandledRef.current = true;
        handleNodeClick(node, e.shiftKey);
      }
    }
  };

  const togglePinNode = (nodeId: string) => {
    const live = simNodesRef.current.get(nodeId);
    if (!live) return;
    live.pinned = !live.pinned;
    live.vx = 0;
    live.vy = 0;
    setPositions(snapshotSimNodes(simNodesRef.current));
    if (!live.pinned) {
      reheatPhysics(0.45);
    }
  };

  const summary = graphQuery.data?.summary;
  const compactToolbar = containerWidth < 680;
  const svgW = svgWrapRef.current?.clientWidth || containerWidth || 720;
  const svgH = svgWrapRef.current?.clientHeight || 500;

  // Keep node text comfortably legible across zoom levels
  const labelScaleFactor = 1 / Math.pow(Math.max(0.45, zoom), 0.45);

  return (
    <div
      ref={containerRef}
      data-testid="graph-view"
      className="relative flex h-full flex-col bg-canvas select-none overflow-hidden"
    >
      {/* Top Compact Filter & Zoom Toolbar */}
      <div className="flex flex-wrap shrink-0 items-center justify-between gap-2 border-b border-border bg-elevated px-3 py-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <div className="relative w-40 sm:w-48">
            <Search
              className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label={t('graph.searchPlaceholder')}
              placeholder={t('graph.searchPlaceholder')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matchedIds.size > 0) {
                  const first = Array.from(matchedIds)[0];
                  focusOnNode(first);
                }
              }}
              className="h-7 pl-7 pr-6 text-[12.5px]"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="清空节点搜索"
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* 4 Kind Filter Toggles */}
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="图谱节点类型筛选">
            {(
              [
                {
                  kind: 'note' as const,
                  checked: showNotes,
                  toggle: () => setShowNotes((v) => !v),
                  count: summary?.note_count ?? visibleNodes.filter((n) => n.kind === 'note').length,
                },
                {
                  kind: 'source' as const,
                  checked: showSources,
                  toggle: () => setShowSources((v) => !v),
                  count: summary?.source_count ?? 0,
                },
                {
                  kind: 'studio' as const,
                  checked: showStudio,
                  toggle: () => setShowStudio((v) => !v),
                  count: summary?.studio_count ?? 0,
                },
                {
                  kind: 'unresolved' as const,
                  checked: showUnresolved,
                  toggle: () => setShowUnresolved((v) => !v),
                  count: summary?.unresolved_count ?? 0,
                },
              ] as const
            ).map((item) => {
              const meta = KIND_META[item.kind];
              const kindLabel =
                item.kind === 'note'
                  ? t('graph.legendNote')
                  : item.kind === 'source'
                    ? t('graph.legendSource')
                    : item.kind === 'studio'
                      ? t('graph.legendStudio')
                      : t('graph.legendUnresolved');
              return (
                <button
                  key={item.kind}
                  type="button"
                  data-testid={`graph-filter-${item.kind}`}
                  aria-pressed={item.checked}
                  onClick={item.toggle}
                  className={cn(
                    'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap',
                    item.checked
                      ? meta.badgeClass
                      : 'border-border bg-canvas text-muted-foreground opacity-60 hover:opacity-90'
                  )}
                >
                  <span className={cn('h-2 w-2 rounded-full shrink-0', meta.dotClass)} />
                  <span>{kindLabel}</span>
                  <span className="font-mono text-[12px] opacity-80 tabular-nums">{item.count}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Zoom / Physics / Mode / Refresh Controls */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setClickMode((m) => (m === 'open' ? 'inspect' : 'open'))}
            title={
              clickMode === 'open'
                ? '当前：单击节点直接打开文档（点击切换为选中检视详情）'
                : '当前：单击节点弹出详情卡检视关联（点击切换为单击直达）'
            }
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap',
              clickMode === 'inspect'
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-border bg-canvas text-secondary-foreground hover:bg-muted'
            )}
          >
            <Focus className="h-3.5 w-3.5" aria-hidden="true" />
            {!compactToolbar && (clickMode === 'open' ? t('graph.modeOpen') : t('graph.modeInspect'))}
          </button>

          <Button
            size="icon-sm"
            variant={showPhysicsPanel ? 'secondary' : 'ghost'}
            aria-label={t('graph.forcePanel')}
            title={t('graph.forcePanel')}
            onClick={() => setShowPhysicsPanel((v) => !v)}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>

          <div className="flex items-center rounded-md border border-border bg-canvas">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="缩小图谱"
              title="缩小"
              onClick={() => setZoom((z) => Number(Math.max(0.35, z - 0.15).toFixed(2)))}
            >
              <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            <span className="min-w-[40px] text-center font-mono text-[12px] text-secondary-foreground tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="放大图谱"
              title="放大"
              onClick={() => setZoom((z) => Number(Math.min(2.6, z + 0.15).toFixed(2)))}
            >
              <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>

          <Button
            size="xs"
            variant="outline"
            onClick={handleResetView}
            title={t('graph.resetView')}
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            {!compactToolbar && t('graph.resetView')}
          </Button>

          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="刷新图谱数据"
            title="刷新图谱数据"
            onClick={() => void graphQuery.refetch()}
          >
            <RefreshCw
              className={cn('h-3.5 w-3.5', graphQuery.isFetching && 'animate-spin')}
              aria-hidden="true"
            />
          </Button>
        </div>
      </div>

      {/* Main Interactive SVG Canvas */}
      <div
        ref={svgWrapRef}
        className="relative flex-1 min-h-0 overflow-hidden"
        style={{
          backgroundImage:
            'radial-gradient(circle, hsl(var(--border-strong) / 0.38) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      >
        {graphQuery.isLoading ? (
          <div className="flex h-full items-center justify-center gap-2 text-[0.875rem] text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
            {t('graph.loading')}
          </div>
        ) : graphQuery.isError && !graphQuery.data ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
            <div className="text-[1rem] font-semibold text-foreground">{t('common.loadFailed')}</div>
            <p className="max-w-sm text-[0.85rem] text-muted-foreground">
              {(graphQuery.error as Error | null)?.message || '无法加载知识关系图谱'}
            </p>
            <Button size="sm" variant="outline" onClick={() => void graphQuery.refetch()}>
              {t('common.retry')}
            </Button>
          </div>
        ) : visibleNodes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-border bg-elevated text-accent shadow-subtle">
              <Network className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
            </div>
            <h3 className="text-[1rem] font-semibold text-foreground">{t('graph.emptyTitle')}</h3>
            <p className="mt-1.5 max-w-sm text-[0.85rem] leading-relaxed text-muted-foreground">
              在笔记中使用 <code className="font-mono text-accent">[[双链]]</code> 连接主题，或导入来源文档、生成 Studio 产物后，图谱将自动呈现完整知识网络。
            </p>
          </div>
        ) : (
          <svg
            ref={svgRef}
            data-testid="graph-svg-canvas"
            className={cn(
              'h-full w-full touch-none',
              isDragging ? 'cursor-grabbing' : 'cursor-grab'
            )}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(e) => finishDrag(e)}
            onPointerCancel={() => finishDrag(null)}
            onClick={(e) => {
              if (pointerClickHandledRef.current) {
                pointerClickHandledRef.current = false;
                return;
              }
              if (lastNodeDraggedRef.current) {
                lastNodeDraggedRef.current = false;
                return;
              }
              if (!(e.target as Element).closest('[data-graph-node="true"]')) {
                setSelectedId(null);
              }
            }}
          >
            <defs>
              {(['wikilink', 'studio_source', 'note_citation'] as const).map((kind) => (
                <marker
                  key={kind}
                  id={`arrow-${kind}`}
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="5.5"
                  markerHeight="5.5"
                  orient="auto-start-reverse"
                >
                  <path
                    d="M 1 2 L 8.5 5 L 1 8 z"
                    fill={EDGE_KIND_META[kind].stroke}
                    opacity="0.85"
                  />
                </marker>
              ))}
            </defs>

            <g transform={`translate(${svgW / 2 + pan.x}, ${svgH / 2 + pan.y}) scale(${zoom})`}>
              {/* Edges Layer */}
              <g>
                {visibleEdges.map((edge) => {
                  const s = positions[edge.source];
                  const t = positions[edge.target];
                  if (!s || !t) return null;

                  const dx = t.x - s.x;
                  const dy = t.y - s.y;
                  const dist = Math.hypot(dx, dy) || 1;
                  const x1 = s.x + (dx / dist) * (s.radius + 3);
                  const y1 = s.y + (dy / dist) * (s.radius + 3);
                  const x2 = t.x - (dx / dist) * (t.radius + 7);
                  const y2 = t.y - (dy / dist) * (t.radius + 7);

                  const isIncident =
                    activeFocusId !== null &&
                    (edge.source === activeFocusId || edge.target === activeFocusId);
                  const dimmed = activeFocusId !== null && !isIncident;
                  const eMeta = EDGE_KIND_META[edge.kind];

                  return (
                    <line
                      key={edge.id}
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={eMeta.stroke}
                      strokeWidth={isIncident ? 2.4 : 1.4}
                      strokeDasharray={eMeta.dashArray}
                      opacity={dimmed ? 0.12 : isIncident ? 0.94 : 0.48}
                      markerEnd={`url(#arrow-${edge.kind})`}
                      className="transition-opacity duration-150"
                    />
                  );
                })}
              </g>

              {/* Circular Obsidian Nodes Layer */}
              <g>
                {visibleNodes.map((node) => {
                  const pos = positions[node.id];
                  if (!pos) return null;
                  const meta = KIND_META[node.kind];
                  const isFocused = activeFocusId === node.id;
                  const isSelected = selectedId === node.id;
                  const isNeighbor = activeFocusId !== null && neighborIds.has(node.id);
                  const isSearchHit = matchedIds.has(node.id);
                  const isBeingDragged = draggingNodeIdRef.current === node.id;
                  const dimmed =
                    !isDragging &&
                    ((activeFocusId !== null && !isNeighbor) ||
                      (searchLower.length > 0 && !isSearchHit && !isFocused));

                  const showLabel =
                    zoom >= 0.45 || isFocused || isSelected || isNeighbor || isSearchHit || node.degree >= 2;
                  const displayLabel =
                    node.label.length > 16 ? `${node.label.slice(0, 15)}…` : node.label;
                  const baseFont = isFocused || isSelected ? 14.5 : 13;
                  const fontSize = Number(
                    Math.max(12, Math.min(16.5, baseFont * labelScaleFactor)).toFixed(1)
                  );
                  const visualRadius = isFocused || isSelected || isBeingDragged ? pos.radius * 1.16 : pos.radius;

                  return (
                    <g
                      key={node.id}
                      data-graph-node="true"
                      data-testid={`graph-node-${node.id}`}
                      data-node-kind={node.kind}
                      transform={`translate(${pos.x}, ${pos.y})`}
                      opacity={dimmed ? 0.18 : 1}
                      role="button"
                      tabIndex={0}
                      aria-label={`${meta.shortLabel}：${node.label}（连接度 ${node.degree}）`}
                      onPointerDown={(e) => handleNodePointerDown(e, node)}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (pointerClickHandledRef.current) {
                          pointerClickHandledRef.current = false;
                          return;
                        }
                        if (lastNodeDraggedRef.current) {
                          lastNodeDraggedRef.current = false;
                          return;
                        }
                        handleNodeClick(node, e.shiftKey);
                      }}
                      onMouseEnter={() => {
                        if (!isDragging) setHoveredId(node.id);
                      }}
                      onMouseLeave={() => {
                        if (!isDragging) setHoveredId((prev) => (prev === node.id ? null : prev));
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        openNodeInCanvas(node, false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleNodeClick(node, e.shiftKey);
                        }
                      }}
                      className="cursor-pointer outline-none transition-opacity duration-150"
                    >
                      {/* Soft Outer Aura / Focus Ring */}
                      {(isFocused || isSelected || isSearchHit || isBeingDragged) && (
                        <circle
                          r={visualRadius + 7}
                          fill={isSearchHit && !isFocused ? '#D97706' : meta.fillVar}
                          fillOpacity={0.14}
                          stroke={isSearchHit && !isFocused ? '#D97706' : meta.strokeVar}
                          strokeWidth={1.6}
                          strokeOpacity={0.72}
                        />
                      )}

                      {/* Unified Obsidian Circular Node */}
                      {node.kind === 'unresolved' ? (
                        <circle
                          r={visualRadius}
                          fill={meta.fillVar}
                          stroke={meta.strokeVar}
                          strokeWidth={2}
                          strokeDasharray="3.5 3"
                          className="transition-[r] duration-150"
                        />
                      ) : (
                        <circle
                          r={visualRadius}
                          fill={meta.fillVar}
                          stroke="hsl(var(--surface-elevated))"
                          strokeWidth={2.2}
                          className="transition-[r] duration-150"
                        />
                      )}

                      {/* Explicit Pin Marker (only when user manually pins a node) */}
                      {pos.pinned && (
                        <circle
                          cx={visualRadius * 0.72}
                          cy={-visualRadius * 0.72}
                          r={3.2}
                          fill="hsl(var(--status-warning))"
                          stroke="hsl(var(--surface-elevated))"
                          strokeWidth={1.2}
                        />
                      )}

                      {/* Crisp Scaled Node Label */}
                      {showLabel && (
                        <text
                          y={visualRadius + fontSize + 5}
                          textAnchor="middle"
                          fill="hsl(var(--text-primary))"
                          fontSize={fontSize}
                          fontWeight={isFocused || isSelected || isSearchHit ? 600 : 500}
                          style={{
                            paintOrder: 'stroke',
                            stroke: 'hsl(var(--surface-canvas))',
                            strokeWidth: 4,
                            strokeLinejoin: 'round',
                            pointerEvents: 'none',
                          }}
                        >
                          {displayLabel}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            </g>
          </svg>
        )}

        {/* Collapsible Obsidian-Style Force Controls Popover */}
        {showPhysicsPanel && (
          <div
            data-testid="graph-physics-panel"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute right-3 top-3 z-20 w-60 rounded-xl border border-border bg-elevated/95 p-3 shadow-popover backdrop-blur-md space-y-2.5 text-[12.5px]"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-foreground">{t('graph.forcePanel')}</span>
              <button
                type="button"
                onClick={() => {
                  setPhysics(DEFAULT_PHYSICS);
                  reheatPhysics(0.8);
                }}
                className="text-[12px] text-accent hover:underline cursor-pointer"
              >
                {t('graph.restoreDefault')}
              </button>
            </div>
            <label className="block space-y-1">
              <div className="flex justify-between text-secondary-foreground">
                <span>{t('graph.centerForce')}</span>
                <span className="font-mono tabular-nums">{Math.round(physics.centerForce * 1000)}</span>
              </div>
              <input
                type="range"
                min={0.004}
                max={0.04}
                step={0.002}
                value={physics.centerForce}
                onChange={(e) => {
                  setPhysics((p) => ({ ...p, centerForce: Number(e.target.value) }));
                  reheatPhysics(0.75);
                }}
                className="w-full accent-[hsl(var(--accent-primary))] cursor-pointer"
              />
            </label>
            <label className="block space-y-1">
              <div className="flex justify-between text-secondary-foreground">
                <span>{t('graph.repelForce')}</span>
                <span className="font-mono tabular-nums">{Math.round(physics.repelForce / 500)}</span>
              </div>
              <input
                type="range"
                min={5000}
                max={32000}
                step={1000}
                value={physics.repelForce}
                onChange={(e) => {
                  setPhysics((p) => ({ ...p, repelForce: Number(e.target.value) }));
                  reheatPhysics(0.75);
                }}
                className="w-full accent-[hsl(var(--accent-primary))] cursor-pointer"
              />
            </label>
            <label className="block space-y-1">
              <div className="flex justify-between text-secondary-foreground">
                <span>{t('graph.linkForce')}</span>
                <span className="font-mono tabular-nums">{Math.round(physics.linkForce * 1000)}</span>
              </div>
              <input
                type="range"
                min={0.015}
                max={0.1}
                step={0.005}
                value={physics.linkForce}
                onChange={(e) => {
                  setPhysics((p) => ({ ...p, linkForce: Number(e.target.value) }));
                  reheatPhysics(0.75);
                }}
                className="w-full accent-[hsl(var(--accent-primary))] cursor-pointer"
              />
            </label>
          </div>
        )}

        {/* Bottom-Left Compact Legend & Telemetry Pill */}
        <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-elevated/90 px-3 py-1.5 text-[12px] text-secondary-foreground shadow-subtle backdrop-blur-sm">
          <span className="font-mono tabular-nums">
            {t('graph.telemetry', { nodes: visibleNodes.length, edges: visibleEdges.length })}
          </span>
          <span className="h-3 w-px bg-border" aria-hidden="true" />
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 bg-accent" />
            {t('graph.edgeWikilink')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 border-t border-dashed border-warning" />
            {t('graph.edgeStudio')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 border-t border-dotted border-grounding-zeroloss" />
            {t('graph.edgeCitation')}
          </span>
        </div>

        {/* Bottom-Right Node Inspector Card — ONLY when explicitly selected & never fights dragging */}
        {inspectedNode && (
          <aside
            data-testid="graph-node-detail-card"
            aria-label="图谱节点详情卡"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-3 right-3 z-10 w-[296px] max-w-[calc(100%-24px)] rounded-xl border border-border bg-elevated/95 p-3.5 shadow-popover backdrop-blur-md space-y-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-1.5">
                  <Badge
                    variant="neutral"
                    className={cn('text-[12px] py-0', KIND_META[inspectedNode.kind].badgeClass)}
                  >
                    {KIND_META[inspectedNode.kind].shortLabel}
                  </Badge>
                  {inspectedNode.artifact_type && (
                    <Badge variant="neutral" className="font-mono text-[12px] py-0">
                      {inspectedNode.artifact_type}
                    </Badge>
                  )}
                  {!inspectedNode.exists && (
                    <Badge variant="warning" className="text-[12px] py-0">
                      未创建
                    </Badge>
                  )}
                </div>
                <h4 className="truncate text-[0.92rem] font-semibold text-foreground" title={inspectedNode.title}>
                  {inspectedNode.label}
                </h4>
                {inspectedNode.rel_path && (
                  <p className="truncate font-mono text-[12px] text-muted-foreground" title={inspectedNode.rel_path}>
                    {inspectedNode.rel_path}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  title={positions[inspectedNode.id]?.pinned ? '解除节点位置固定' : '固定节点坐标'}
                  aria-label={positions[inspectedNode.id]?.pinned ? '解除节点位置固定' : '固定节点坐标'}
                  onClick={() => togglePinNode(inspectedNode.id)}
                >
                  {positions[inspectedNode.id]?.pinned ? (
                    <PinOff className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
                  ) : (
                    <Pin className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  )}
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="关闭节点详情"
                  onClick={() => setSelectedId(null)}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>

            {/* Degree Telemetry */}
            <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-border bg-canvas/80 px-2 py-1.5 text-center">
              <div>
                <div className="font-mono text-[0.86rem] font-semibold text-foreground tabular-nums">
                  {inspectedNode.degree}
                </div>
                <div className="text-[12px] text-muted-foreground">总连接</div>
              </div>
              <div>
                <div className="font-mono text-[0.86rem] font-semibold text-foreground tabular-nums">
                  {inspectedNode.in_degree}
                </div>
                <div className="text-[12px] text-muted-foreground">入度 (反链)</div>
              </div>
              <div>
                <div className="font-mono text-[0.86rem] font-semibold text-foreground tabular-nums">
                  {inspectedNode.out_degree}
                </div>
                <div className="text-[12px] text-muted-foreground">出度 (外链)</div>
              </div>
            </div>

            {/* Incident Edges / Wikilink Context Snippets */}
            {inspectedEdges.length > 0 && (
              <div className="max-h-36 overflow-y-auto space-y-1.5 pr-0.5">
                <div className="text-[12px] font-semibold tracking-wider text-muted-foreground">
                  关联上下文 ({inspectedEdges.length})
                </div>
                {inspectedEdges.slice(0, 6).map((edge) => {
                  const isOut = edge.source === inspectedNode.id;
                  const peerId = isOut ? edge.target : edge.source;
                  const peer = visibleNodeMap.get(peerId);
                  if (!peer) return null;
                  return (
                    <div
                      key={edge.id}
                      className="rounded-md border border-border/80 bg-canvas/70 px-2 py-1.5 text-[12px] space-y-0.5"
                    >
                      <button
                        type="button"
                        onClick={() => focusOnNode(peer.id)}
                        className="flex w-full items-center gap-1 text-left font-medium text-foreground hover:text-accent cursor-pointer"
                      >
                        <span className="shrink-0 font-mono text-[12px] text-muted-foreground">
                          {isOut ? '→' : '←'}
                        </span>
                        <span className="truncate flex-1">{peer.label}</span>
                        <span className="shrink-0 text-[12px] text-muted-foreground">
                          {EDGE_KIND_META[edge.kind].label.split(' ')[0]}
                        </span>
                      </button>
                      {edge.context_snippet && (
                        <p className="line-clamp-2 text-[12px] leading-snug text-muted-foreground">
                          {edge.context_snippet}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Primary Action: Direct Open or One-Click Create Unresolved Note */}
            <div className="flex items-center gap-1.5 pt-0.5">
              {inspectedNode.kind === 'unresolved' || !inspectedNode.exists ? (
                <Button
                  size="xs"
                  data-testid="graph-create-unresolved-btn"
                  disabled={createNoteMutation.isPending}
                  onClick={() => createNoteMutation.mutate(inspectedNode.label)}
                  className="flex-1"
                >
                  {createNoteMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  一键创建 notes/{inspectedNode.label}.md
                </Button>
              ) : (
                <>
                  <Button
                    size="xs"
                    data-testid="graph-open-node-btn"
                    onClick={() => openNodeInCanvas(inspectedNode, false)}
                    className="flex-1"
                  >
                    {inspectedNode.kind === 'note' ? (
                      <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : inspectedNode.kind === 'studio' ? (
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    打开{KIND_META[inspectedNode.kind].shortLabel}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    title="在右侧分屏打开，保持图谱对照"
                    onClick={() => openNodeInCanvas(inspectedNode, true)}
                  >
                    <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                    分屏
                  </Button>
                </>
              )}
            </div>
            {inspectedNode.exists && (
              <div className="flex items-center justify-between text-[12px] text-muted-foreground">
                <span>拖动可手动定位，点击图钉可释放</span>
                <span className="inline-flex items-center gap-0.5">
                  <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                  双击节点直达
                </span>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
