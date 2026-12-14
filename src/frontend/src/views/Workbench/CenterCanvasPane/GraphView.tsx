import { useEffect, useMemo, useRef, useState } from 'react';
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
  const base = node.kind === 'unresolved' ? 8 : node.kind === 'studio' ? 10 : 9;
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
 * Deterministic pre-warmed Fruchterman-Reingold layout:
 * opens calmly settled with crisp spacing and zero violent bounce.
 */
function computeStableLayout(
  nodes: GraphNode[],
  edges: GraphEdge[],
  prevPositions: Record<string, SimNode>
): Record<string, SimNode> {
  if (nodes.length === 0) return {};

  const kindAngleOffset: Record<GraphNodeKind, number> = {
    note: 0,
    source: Math.PI * 0.5,
    studio: Math.PI,
    unresolved: Math.PI * 1.5,
  };

  const simList: SimNode[] = nodes.map((n, idx) => {
    const existing = prevPositions[n.id];
    const r = nodeRadius(n);
    if (existing) {
      return { ...existing, radius: r, vx: 0, vy: 0 };
    }
    const seed = stableHash(n.id);
    const angle =
      kindAngleOffset[n.kind] +
      ((idx / Math.max(1, nodes.length)) * Math.PI * 1.85) +
      (seed - 0.5) * 0.45;
    const ring = n.degree > 0 ? 110 + (idx % 3) * 44 : 210 + (idx % 4) * 34;
    return {
      id: n.id,
      x: Math.cos(angle) * ring,
      y: Math.sin(angle) * ring,
      vx: 0,
      vy: 0,
      radius: r,
      pinned: false,
    };
  });

  const byId = new Map<string, SimNode>(simList.map((s) => [s.id, s]));
  const area = Math.max(420 * 320, nodes.length * 16500);
  const k = Math.sqrt(area / Math.max(1, nodes.length));
  const iterations = Math.min(140, Math.max(60, 150 - Math.floor(nodes.length * 0.4)));

  for (let step = 0; step < iterations; step++) {
    const temp = (1 - step / iterations) * 18 + 0.8;

    // Pairwise Coulomb repulsion + collision guard
    for (let i = 0; i < simList.length; i++) {
      const a = simList[i];
      for (let j = i + 1; j < simList.length; j++) {
        const b = simList[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 0.01) {
          dx = (stableHash(a.id + b.id) - 0.5) * 2;
          dy = (stableHash(b.id + a.id) - 0.5) * 2;
          distSq = dx * dx + dy * dy + 0.01;
        }
        const dist = Math.sqrt(distSq);
        const minGap = a.radius + b.radius + 34;
        let force = (k * k) / Math.max(dist, 18);
        if (dist < minGap) {
          force += (minGap - dist) * 1.8;
        }
        const fx = (dx / dist) * force * 0.06;
        const fy = (dy / dist) * force * 0.06;
        if (!a.pinned) {
          a.vx += fx;
          a.vy += fy;
        }
        if (!b.pinned) {
          b.vx -= fx;
          b.vy -= fy;
        }
      }
    }

    // Hooke spring attraction along edges
    for (const edge of edges) {
      const a = byId.get(edge.source);
      const b = byId.get(edge.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const desired = edge.kind === 'wikilink' ? 115 : 145;
      const spring = (dist - desired) * 0.085;
      const fx = (dx / dist) * spring;
      const fy = (dy / dist) * spring;
      if (!a.pinned) {
        a.vx += fx;
        a.vy += fy;
      }
      if (!b.pinned) {
        b.vx -= fx;
        b.vy -= fy;
      }
    }

    // Soft centering gravity & damped integration
    for (const n of simList) {
      if (n.pinned) {
        n.vx = 0;
        n.vy = 0;
        continue;
      }
      n.vx += -n.x * 0.025;
      n.vy += -n.y * 0.025;

      const speed = Math.sqrt(n.vx * n.vx + n.vy * n.vy) || 1;
      const clamped = Math.min(speed, temp);
      n.x += (n.vx / speed) * clamped;
      n.y += (n.vy / speed) * clamped;
      n.vx *= 0.45;
      n.vy *= 0.45;
    }
  }

  const out: Record<string, SimNode> = {};
  for (const s of simList) {
    out[s.id] = { ...s, vx: 0, vy: 0 };
  }
  return out;
}

const EMPTY_GRAPH_NODES: GraphNode[] = [];
const EMPTY_GRAPH_EDGES: GraphEdge[] = [];

export function GraphView({ notebookId }: GraphViewProps) {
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

  const [positions, setPositions] = useState<Record<string, SimNode>>({});
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const dragStateRef = useRef<
    | {
        mode: 'pan';
        startClientX: number;
        startClientY: number;
        originPanX: number;
        originPanY: number;
      }
    | {
        mode: 'node';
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

  useEffect(() => {
    return () => {
      if (panRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(panRafRef.current);
      }
    };
  }, []);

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

  // Compute settled layout only when full notebook graph topology changes (never on filter toggle)
  useEffect(() => {
    setPositions((prev) => computeStableLayout(allNodes, allEdges, prev));
  }, [allNodes, allEdges]);

  // Apply client-side filters uniformly across all 4 node types while preserving positions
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

  // Fit graph into viewport nicely
  const fitToViewport = (posMap: Record<string, SimNode> = positions) => {
    const vals = Object.values(posMap);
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
      minX = Math.min(minX, p.x - 60);
      maxX = Math.max(maxX, p.x + 60);
      minY = Math.min(minY, p.y - 45);
      maxY = Math.max(maxY, p.y + 45);
    }
    const spanX = Math.max(220, maxX - minX);
    const spanY = Math.max(180, maxY - minY);
    const nextZoom = Math.min(1.45, Math.max(0.45, Math.min((w - 80) / spanX, (h - 80) / spanY)));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({ x: -centerX * nextZoom, y: -centerY * nextZoom });
  };

  // Initial auto-fit once first layout settles
  const didInitialFitRef = useRef(false);
  useEffect(() => {
    if (!didInitialFitRef.current && Object.keys(positions).length > 0) {
      didInitialFitRef.current = true;
      fitToViewport(positions);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positions]);

  useEffect(() => {
    didInitialFitRef.current = false;
    setSelectedId(null);
    setHoveredId(null);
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

  const activeFocusId =
    (hoveredId && visibleNodeMap.has(hoveredId) ? hoveredId : null) ||
    (selectedId && visibleNodeMap.has(selectedId) ? selectedId : null);

  const { neighborIds, incidentEdges } = useMemo(() => {
    const nSet = new Set<string>();
    const eList: GraphEdge[] = [];
    if (!activeFocusId) return { neighborIds: nSet, incidentEdges: eList };
    nSet.add(activeFocusId);
    for (const e of visibleEdges) {
      if (e.source === activeFocusId) {
        nSet.add(e.target);
        eList.push(e);
      } else if (e.target === activeFocusId) {
        nSet.add(e.source);
        eList.push(e);
      }
    }
    return { neighborIds: nSet, incidentEdges: eList };
  }, [activeFocusId, visibleEdges]);

  const activeNode = activeFocusId ? visibleNodeMap.get(activeFocusId) ?? null : null;

  const createNoteMutation = useMutation({
    mutationFn: async (targetLabel: string) => {
      const cleanName = targetLabel.replace(/[\\/:*?"<>|]+/g, '_').trim() || '新建双链笔记';
      const filename = cleanName.toLowerCase().endsWith('.md') ? cleanName : `${cleanName}.md`;
      const titleStem = filename.replace(/\.md$/i, '');
      return createNote(notebookId, {
        rel_path: `notes/${filename}`,
        content: `# ${titleStem}\n\n> 由关系图谱从孤立双链 \`[[${targetLabel}]]\` 一键创建。\n\n`,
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
      pushToast('创建孤立双链笔记失败', 'error', err.message);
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
    const pos = positions[nodeId];
    setSelectedId(nodeId);
    if (pos) {
      const targetZoom = Math.max(zoom, 1.05);
      setZoom(targetZoom);
      setPan({ x: -pos.x * targetZoom, y: -pos.y * targetZoom });
    }
  };

  const handleResetView = () => {
    const fresh = computeStableLayout(visibleNodes, visibleEdges, {});
    setPositions(fresh);
    fitToViewport(fresh);
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Number(Math.min(2.6, Math.max(0.35, z * factor)).toFixed(2)));
  };

  const pointerClickHandledRef = useRef(false);
  const lastNodeDraggedRef = useRef(false);

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (typeof e.button === 'number' && e.button !== 0) return;
    if ((e.target as Element).closest('[data-graph-node="true"]')) return;
    const cx = Number.isFinite(e.clientX) ? e.clientX : 0;
    const cy = Number.isFinite(e.clientY) ? e.clientY : 0;
    dragStateRef.current = {
      mode: 'pan',
      startClientX: cx,
      startClientY: cy,
      originPanX: pan.x,
      originPanY: pan.y,
    };
  };

  const handleNodePointerDown = (e: React.PointerEvent, node: GraphNode) => {
    if (typeof e.button === 'number' && e.button !== 0) return;
    e.stopPropagation();
    const pos = positions[node.id];
    if (!pos) return;
    const cx = Number.isFinite(e.clientX) ? e.clientX : 0;
    const cy = Number.isFinite(e.clientY) ? e.clientY : 0;
    pointerClickHandledRef.current = false;
    lastNodeDraggedRef.current = false;
    dragStateRef.current = {
      mode: 'node',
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
      if (Math.hypot(dx, dy) >= 4) {
        drag.moved = true;
        lastNodeDraggedRef.current = true;
      }
      if (drag.moved) {
        const nextX = drag.originX + dx / zoom;
        const nextY = drag.originY + dy / zoom;
        setPositions((prev) => {
          const cur = prev[drag.nodeId];
          if (!cur) return prev;
          return {
            ...prev,
            [drag.nodeId]: { ...cur, x: nextX, y: nextY, pinned: true },
          };
        });
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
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
    if (!drag) return;
    if (drag.mode === 'node' && !drag.moved) {
      const node = visibleNodeMap.get(drag.nodeId);
      if (node) {
        pointerClickHandledRef.current = true;
        handleNodeClick(node, e.shiftKey);
      }
    }
  };

  const unpinNode = (nodeId: string) => {
    setPositions((prev) => {
      const cur = prev[nodeId];
      if (!cur) return prev;
      return { ...prev, [nodeId]: { ...cur, pinned: false } };
    });
  };

  const summary = graphQuery.data?.summary;
  const compactToolbar = containerWidth < 680;
  const svgW = svgWrapRef.current?.clientWidth || containerWidth || 720;
  const svgH = svgWrapRef.current?.clientHeight || 500;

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
              className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label="搜索图谱节点"
              placeholder="定位节点..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matchedIds.size > 0) {
                  const first = Array.from(matchedIds)[0];
                  focusOnNode(first);
                }
              }}
              className="h-7 pl-6 pr-6 text-[12.5px]"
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
              return (
                <button
                  key={item.kind}
                  type="button"
                  data-testid={`graph-filter-${item.kind}`}
                  aria-pressed={item.checked}
                  onClick={item.toggle}
                  className={cn(
                    'inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap',
                    item.checked
                      ? meta.badgeClass
                      : 'border-border bg-canvas text-muted-foreground opacity-60 hover:opacity-90'
                  )}
                >
                  <span className={cn('h-2 w-2 rounded-full shrink-0', meta.dotClass)} />
                  <span>{meta.shortLabel}</span>
                  <span className="font-mono text-[12px] opacity-80 tabular-nums">{item.count}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Zoom / Mode / Refresh Controls */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setClickMode((m) => (m === 'open' ? 'inspect' : 'open'))}
            title={
              clickMode === 'open'
                ? '当前：单击已有节点直接打开文档（点击切换为仅选中检视）'
                : '当前：单击节点驻留详情卡检视邻居（点击切换为单击直达）'
            }
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap',
              clickMode === 'inspect'
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-border bg-canvas text-secondary-foreground hover:bg-muted'
            )}
          >
            <Focus className="h-3 w-3" aria-hidden="true" />
            {!compactToolbar && (clickMode === 'open' ? '单击直达' : '检视详情')}
          </button>

          <div className="flex items-center rounded-md border border-border bg-canvas">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="缩小图谱"
              title="缩小"
              onClick={() => setZoom((z) => Number(Math.max(0.35, z - 0.15).toFixed(2)))}
            >
              <ZoomOut className="h-3 w-3" aria-hidden="true" />
            </Button>
            <span className="min-w-[38px] text-center font-mono text-[12px] text-secondary-foreground tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="放大图谱"
              title="放大"
              onClick={() => setZoom((z) => Number(Math.min(2.6, z + 0.15).toFixed(2)))}
            >
              <ZoomIn className="h-3 w-3" aria-hidden="true" />
            </Button>
          </div>

          <Button
            size="xs"
            variant="outline"
            onClick={handleResetView}
            title="重置布局与视野"
          >
            <Maximize2 className="h-3 w-3" aria-hidden="true" />
            {!compactToolbar && '重置视图'}
          </Button>

          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="刷新图谱数据"
            title="刷新图谱数据"
            onClick={() => void graphQuery.refetch()}
          >
            <RefreshCw
              className={cn('h-3 w-3', graphQuery.isFetching && 'animate-spin')}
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
            'radial-gradient(circle, hsl(var(--border-strong) / 0.45) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        {graphQuery.isLoading ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            正在构建知识双链与溯源关系图谱...
          </div>
        ) : visibleNodes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-elevated text-accent shadow-subtle">
              <Network className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
            </div>
            <h3 className="text-sm font-semibold text-foreground">当前视图暂无可展示节点</h3>
            <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-muted-foreground">
              在笔记中使用 <code className="font-mono text-accent">[[双链]]</code> 连接主题，或导入来源文档、生成 Studio 产物后，图谱将自动呈现完整知识网络。
            </p>
          </div>
        ) : (
          <svg
            data-testid="graph-svg-canvas"
            className="h-full w-full cursor-grab active:cursor-grabbing"
            onWheel={handleWheel}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              dragStateRef.current = null;
              setHoveredId(null);
            }}
            onClick={(e) => {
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
                  const x1 = s.x + (dx / dist) * (s.radius + 2);
                  const y1 = s.y + (dy / dist) * (s.radius + 2);
                  const x2 = t.x - (dx / dist) * (t.radius + 6);
                  const y2 = t.y - (dy / dist) * (t.radius + 6);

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
                      strokeWidth={isIncident ? 2.1 : 1.25}
                      strokeDasharray={eMeta.dashArray}
                      opacity={dimmed ? 0.14 : isIncident ? 0.92 : 0.48}
                      markerEnd={`url(#arrow-${edge.kind})`}
                      className="transition-opacity duration-150"
                    />
                  );
                })}
              </g>

              {/* Nodes Layer */}
              <g>
                {visibleNodes.map((node) => {
                  const pos = positions[node.id];
                  if (!pos) return null;
                  const meta = KIND_META[node.kind];
                  const isFocused = activeFocusId === node.id;
                  const isNeighbor = activeFocusId !== null && neighborIds.has(node.id);
                  const isSearchHit = matchedIds.has(node.id);
                  const dimmed =
                    (activeFocusId !== null && !isNeighbor) ||
                    (searchLower.length > 0 && !isSearchHit && !isFocused);

                  const showLabel =
                    zoom >= 0.62 || isFocused || isNeighbor || isSearchHit || node.degree >= 2;
                  const displayLabel =
                    node.label.length > 22 ? `${node.label.slice(0, 21)}…` : node.label;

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
                      onMouseEnter={() => setHoveredId(node.id)}
                      onMouseLeave={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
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
                      {/* Focus or Search Halo */}
                      {(isFocused || isSearchHit) && (
                        <circle
                          r={pos.radius + 6}
                          fill="none"
                          stroke={isSearchHit && !isFocused ? '#F59E0B' : meta.strokeVar}
                          strokeWidth={1.8}
                          opacity={0.75}
                        />
                      )}

                      {/* Distinct Swiss Geometric Shapes by Node Kind */}
                      {node.kind === 'studio' ? (
                        <rect
                          x={-pos.radius * 0.92}
                          y={-pos.radius * 0.92}
                          width={pos.radius * 1.84}
                          height={pos.radius * 1.84}
                          rx={3}
                          transform="rotate(45)"
                          fill={meta.fillVar}
                          stroke="hsl(var(--surface-elevated))"
                          strokeWidth={1.6}
                        />
                      ) : node.kind === 'source' ? (
                        <rect
                          x={-pos.radius}
                          y={-pos.radius}
                          width={pos.radius * 2}
                          height={pos.radius * 2}
                          rx={4.5}
                          fill={meta.fillVar}
                          stroke="hsl(var(--surface-elevated))"
                          strokeWidth={1.6}
                        />
                      ) : node.kind === 'unresolved' ? (
                        <circle
                          r={pos.radius}
                          fill={meta.fillVar}
                          stroke={meta.strokeVar}
                          strokeWidth={1.7}
                          strokeDasharray="3 2.5"
                        />
                      ) : (
                        <circle
                          r={pos.radius}
                          fill={meta.fillVar}
                          stroke="hsl(var(--surface-elevated))"
                          strokeWidth={1.6}
                        />
                      )}

                      {/* Pinned dot indicator */}
                      {pos.pinned && (
                        <circle
                          cx={pos.radius * 0.72}
                          cy={-pos.radius * 0.72}
                          r={2.8}
                          fill="hsl(var(--status-warning))"
                          stroke="hsl(var(--surface-elevated))"
                          strokeWidth={1}
                        />
                      )}

                      {showLabel && (
                        <text
                          y={pos.radius + 14}
                          textAnchor="middle"
                          fill="hsl(var(--text-primary))"
                          fontSize={isFocused ? 12 : 11}
                          fontWeight={isFocused || isSearchHit ? 600 : 500}
                          style={{
                            paintOrder: 'stroke',
                            stroke: 'hsl(var(--surface-canvas))',
                            strokeWidth: 3,
                            strokeLinejoin: 'round',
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

        {/* Bottom-Left Compact Legend & Telemetry Pill */}
        <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-elevated/90 px-2.5 py-1.5 text-[12px] text-secondary-foreground shadow-subtle backdrop-blur-sm">
          <span className="font-mono tabular-nums">
            {visibleNodes.length} 节点 · {visibleEdges.length} 连线
          </span>
          <span className="h-3 w-px bg-border" aria-hidden="true" />
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 bg-accent" />
            双链
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 border-t border-dashed border-warning" />
            Studio溯源
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 border-t border-dotted border-grounding-zeroloss" />
            出处引用
          </span>
        </div>

        {/* Bottom-Right Lightweight Node Inspector Card (Hover or Selected) */}
        {activeNode && (
          <aside
            data-testid="graph-node-detail-card"
            aria-label="图谱节点详情卡"
            className="absolute bottom-3 right-3 z-10 w-[290px] max-w-[calc(100%-24px)] rounded-xl border border-border bg-elevated/95 p-3 shadow-popover backdrop-blur-md space-y-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-1.5">
                  <Badge
                    variant="neutral"
                    className={cn('text-[12px] py-0', KIND_META[activeNode.kind].badgeClass)}
                  >
                    {KIND_META[activeNode.kind].shortLabel}
                  </Badge>
                  {activeNode.artifact_type && (
                    <Badge variant="neutral" className="font-mono text-[12px] py-0">
                      {activeNode.artifact_type}
                    </Badge>
                  )}
                  {!activeNode.exists && (
                    <Badge variant="warning" className="text-[12px] py-0">
                      未创建
                    </Badge>
                  )}
                </div>
                <h4 className="truncate text-xs font-semibold text-foreground" title={activeNode.title}>
                  {activeNode.label}
                </h4>
                {activeNode.rel_path && (
                  <p className="truncate font-mono text-[12px] text-muted-foreground" title={activeNode.rel_path}>
                    {activeNode.rel_path}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                {positions[activeNode.id]?.pinned && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    title="解除节点位置固定"
                    aria-label="解除节点位置固定"
                    onClick={() => unpinNode(activeNode.id)}
                  >
                    <PinOff className="h-3 w-3 text-warning" aria-hidden="true" />
                  </Button>
                )}
                {selectedId === activeNode.id && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="关闭节点详情"
                    onClick={() => setSelectedId(null)}
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </Button>
                )}
              </div>
            </div>

            {/* Degree Telemetry */}
            <div className="grid grid-cols-3 gap-1.5 rounded-md border border-border bg-canvas/80 px-2 py-1.5 text-center">
              <div>
                <div className="font-mono text-xs font-semibold text-foreground tabular-nums">
                  {activeNode.degree}
                </div>
                <div className="text-[12px] text-muted-foreground">总连接</div>
              </div>
              <div>
                <div className="font-mono text-xs font-semibold text-foreground tabular-nums">
                  {activeNode.in_degree}
                </div>
                <div className="text-[12px] text-muted-foreground">入度 (反链)</div>
              </div>
              <div>
                <div className="font-mono text-xs font-semibold text-foreground tabular-nums">
                  {activeNode.out_degree}
                </div>
                <div className="text-[12px] text-muted-foreground">出度 (外链)</div>
              </div>
            </div>

            {/* Incident Edges / Wikilink Context Snippets */}
            {incidentEdges.length > 0 && (
              <div className="max-h-36 overflow-y-auto space-y-1.5 pr-0.5">
                <div className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">
                  关联上下文 ({incidentEdges.length})
                </div>
                {incidentEdges.slice(0, 6).map((edge) => {
                  const isOut = edge.source === activeNode.id;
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
              {activeNode.kind === 'unresolved' || !activeNode.exists ? (
                <Button
                  size="xs"
                  data-testid="graph-create-unresolved-btn"
                  disabled={createNoteMutation.isPending}
                  onClick={() => createNoteMutation.mutate(activeNode.label)}
                  className="flex-1"
                >
                  {createNoteMutation.isPending ? (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <FilePlus2 className="h-3 w-3" aria-hidden="true" />
                  )}
                  一键创建 notes/{activeNode.label}.md
                </Button>
              ) : (
                <>
                  <Button
                    size="xs"
                    data-testid="graph-open-node-btn"
                    onClick={() => openNodeInCanvas(activeNode, false)}
                    className="flex-1"
                  >
                    {activeNode.kind === 'note' ? (
                      <FileCode2 className="h-3 w-3" aria-hidden="true" />
                    ) : activeNode.kind === 'studio' ? (
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <FileText className="h-3 w-3" aria-hidden="true" />
                    )}
                    打开{KIND_META[activeNode.kind].shortLabel}
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    title="在右侧分屏打开，保持图谱对照"
                    onClick={() => openNodeInCanvas(activeNode, true)}
                  >
                    <Columns2 className="h-3 w-3" aria-hidden="true" />
                    分屏
                  </Button>
                </>
              )}
              {positions[activeNode.id] && !positions[activeNode.id].pinned && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  title="固定节点坐标"
                  aria-label="固定节点坐标"
                  onClick={() =>
                    setPositions((prev) => ({
                      ...prev,
                      [activeNode.id]: { ...prev[activeNode.id], pinned: true },
                    }))
                  }
                >
                  <Pin className="h-3 w-3" aria-hidden="true" />
                </Button>
              )}
            </div>
            {activeNode.exists && (
              <div className="flex items-center justify-between text-[12px] text-muted-foreground">
                <span>拖拽节点可固定位置</span>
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
