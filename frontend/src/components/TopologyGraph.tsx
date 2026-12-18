import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Cpu,
  Database,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  Maximize2,
  MessageSquare,
  Minus,
  Network,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type { K8sClusterState, ResourceKind, ResourceStatus, TopologyNode } from '../types/k8s';
import { buildTopologyGraph, getStatusTone } from '../utils/format';

interface TopologyGraphProps {
  cluster: K8sClusterState | null;
  namespace: string;
  selectedPodId: string | null;
  isDark?: boolean;
  onSelectPod: (podId: string) => void;
  onAskMcp: (prompt: string) => void;
  onClose?: () => void;
}

const NODE_WIDTH = 204;
const NODE_HEIGHT = 70;
const COL_GAP = 268;
const ROW_GAP = 96;
const PADDING_X = 48;
const PADDING_Y = 64;

const COLUMN_TITLES = [
  'Ingress',
  'Services',
  'Workloads',
  'Pods',
  'Configs & Nodes',
];

function KindIcon({ kind }: { kind: ResourceKind }) {
  const cls = 'w-3.5 h-3.5 shrink-0';
  switch (kind) {
    case 'Ingress':
      return <Globe className={`${cls} text-sky-600 dark:text-sky-400`} aria-hidden="true" />;
    case 'Service':
      return <Network className={`${cls} text-indigo-600 dark:text-indigo-400`} aria-hidden="true" />;
    case 'Deployment':
    case 'StatefulSet':
      return <Layers className={`${cls} text-blue-600 dark:text-blue-400`} aria-hidden="true" />;
    case 'Pod':
      return <Box className={`${cls} text-emerald-600 dark:text-emerald-400`} aria-hidden="true" />;
    case 'ConfigMap':
      return <Database className={`${cls} text-slate-600 dark:text-slate-400`} aria-hidden="true" />;
    case 'Secret':
      return <KeyRound className={`${cls} text-amber-600 dark:text-amber-400`} aria-hidden="true" />;
    case 'PVC':
      return <HardDrive className={`${cls} text-teal-600 dark:text-teal-400`} aria-hidden="true" />;
    case 'Node':
      return <Cpu className={`${cls} text-violet-600 dark:text-violet-400`} aria-hidden="true" />;
  }
}

function getKindTopAccent(kind: ResourceKind, status: ResourceStatus): string {
  if (kind === 'Pod') {
    if (status === 'CrashLoopBackOff' || status === 'Terminating') {
      return 'border-t-2 border-t-rose-500';
    }
    if (status === 'Pending' || status === 'Degraded') {
      return 'border-t-2 border-t-amber-500';
    }
    return 'border-t-2 border-t-emerald-500';
  }
  switch (kind) {
    case 'Ingress':
      return 'border-t-2 border-t-sky-500';
    case 'Service':
      return 'border-t-2 border-t-indigo-500';
    case 'Deployment':
    case 'StatefulSet':
      return 'border-t-2 border-t-blue-600';
    case 'Secret':
      return 'border-t-2 border-t-amber-500';
    case 'PVC':
      return 'border-t-2 border-t-teal-500';
    case 'Node':
      return 'border-t-2 border-t-violet-500';
    default:
      return 'border-t-2 border-t-slate-400 dark:border-t-slate-500';
  }
}

export function TopologyGraph({
  cluster,
  namespace,
  selectedPodId,
  isDark = false,
  onSelectPod,
  onAskMcp,
  onClose,
}: TopologyGraphProps) {
  const [showNodes, setShowNodes] = useState(true);
  const [showConfigs, setShowConfigs] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const [zoom, setZoom] = useState(0.86);
  const [pan, setPan] = useState({ x: 16, y: 12 });
  const [customPositions, setCustomPositions] = useState<Record<string, { x: number; y: number }>>({});

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    type: 'pan' | 'node';
    nodeId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    setCustomPositions({});
    setSelectedNodeId(null);
    setHoveredNodeId(null);
    setPan({ x: 16, y: 12 });
    setZoom(0.86);
  }, [cluster?.id, namespace]);

  useEffect(() => {
    if (selectedPodId) {
      setSelectedNodeId(selectedPodId);
    }
  }, [selectedPodId]);

  const { nodes, edges } = useMemo(() => {
    if (!cluster) return { nodes: [], edges: [] };
    return buildTopologyGraph(cluster, namespace, { showNodes, showConfigs });
  }, [cluster, namespace, showNodes, showConfigs]);

  const nodePositions = useMemo(() => {
    const map: Record<string, { x: number; y: number }> = {};
    const colCounts: Record<number, number> = {};
    for (const n of nodes) {
      colCounts[n.column] = Math.max(colCounts[n.column] ?? 0, n.row + 1);
    }
    const maxRows = Math.max(1, ...Object.values(colCounts));
    const totalH = maxRows * ROW_GAP;

    for (const n of nodes) {
      if (customPositions[n.id]) {
        map[n.id] = customPositions[n.id];
      } else {
        const count = colCounts[n.column] ?? 1;
        const colH = count * ROW_GAP;
        const offsetY = Math.max(0, (totalH - colH) / 2);
        map[n.id] = {
          x: PADDING_X + n.column * COL_GAP,
          y: PADDING_Y + offsetY + n.row * ROW_GAP,
        };
      }
    }
    return map;
  }, [nodes, customPositions]);

  const activeId = hoveredNodeId ?? selectedNodeId;
  const { highlightedNodes, highlightedEdges } = useMemo(() => {
    const nodeSet = new Set<string>();
    const edgeSet = new Set<string>();
    if (!activeId) return { highlightedNodes: nodeSet, highlightedEdges: edgeSet };

    nodeSet.add(activeId);

    const upQueue = [activeId];
    const upVisited = new Set([activeId]);
    while (upQueue.length > 0) {
      const curr = upQueue.shift()!;
      for (const e of edges) {
        if (e.target === curr) {
          edgeSet.add(e.id);
          nodeSet.add(e.source);
          if (!upVisited.has(e.source)) {
            upVisited.add(e.source);
            upQueue.push(e.source);
          }
        }
      }
    }

    const downQueue = [activeId];
    const downVisited = new Set([activeId]);
    while (downQueue.length > 0) {
      const curr = downQueue.shift()!;
      for (const e of edges) {
        if (e.source === curr) {
          edgeSet.add(e.id);
          nodeSet.add(e.target);
          if (!downVisited.has(e.target)) {
            downVisited.add(e.target);
            downQueue.push(e.target);
          }
        }
      }
    }

    return { highlightedNodes: nodeSet, highlightedEdges: edgeSet };
  }, [activeId, edges]);

  const matchingSearchIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;
    const set = new Set<string>();
    for (const n of nodes) {
      if (
        n.name.toLowerCase().includes(q) ||
        n.kind.toLowerCase().includes(q) ||
        n.status.toLowerCase().includes(q)
      ) {
        set.add(n.id);
      }
    }
    return set;
  }, [nodes, searchQuery]);

  const selectedNode: TopologyNode | undefined = nodes.find((n) => n.id === selectedNodeId);

  const handleFitView = () => {
    if (!containerRef.current || nodes.length === 0) return;
    const rect = containerRef.current.getBoundingClientRect();
    let maxX = 0;
    let maxY = 0;
    for (const n of nodes) {
      const p = nodePositions[n.id];
      if (p) {
        maxX = Math.max(maxX, p.x + NODE_WIDTH + 48);
        maxY = Math.max(maxY, p.y + NODE_HEIGHT + 48);
      }
    }
    const scaleX = rect.width / Math.max(1, maxX);
    const scaleY = (rect.height - 48) / Math.max(1, maxY);
    const nextZoom = Math.max(0.45, Math.min(1.05, Math.min(scaleX, scaleY)));
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({ x: 16, y: 12 });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const d = dragStateRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      d.moved = true;
    }
    if (d.type === 'pan') {
      setPan({ x: d.origX + dx, y: d.origY + dy });
    } else if (d.type === 'node' && d.nodeId) {
      setCustomPositions((prev) => ({
        ...prev,
        [d.nodeId!]: {
          x: d.origX + dx / zoom,
          y: d.origY + dy / zoom,
        },
      }));
    }
  };

  const handleMouseUp = () => {
    dragStateRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
      const factor = e.deltaY < 0 ? 0.06 : -0.06;
      setZoom((z) => Math.max(0.4, Math.min(1.5, Number((z + factor).toFixed(2)))));
    }
  };

  const canvasWidth = 1480;
  const canvasHeight = Math.max(540, nodes.length * 46 + 140);

  return (
    <section
      aria-label="Cluster Topology Graph"
      className="flex flex-col h-full bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden shadow-xs"
    >
      {/* Window Header */}
      <div className="shrink-0 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-[#121A2B] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Network className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Cluster Topology
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
            {nodes.length} components · {edges.length} links
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter component..."
              className="w-36 sm:w-44 bg-white dark:bg-[#0A0F1A] border border-slate-300 dark:border-slate-700 rounded-md pl-7 pr-2.5 py-1 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus-visible:ring-1 focus-visible:ring-indigo-600"
            />
          </div>

          <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-[#0A0F1A] border border-slate-200 dark:border-slate-800 rounded-md">
            <button
              type="button"
              onClick={() => setShowNodes((v) => !v)}
              className={`px-2 py-1 rounded text-xs transition-colors whitespace-nowrap cursor-pointer ${
                showNodes
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Nodes
            </button>
            <button
              type="button"
              onClick={() => setShowConfigs((v) => !v)}
              className={`px-2 py-1 rounded text-xs transition-colors whitespace-nowrap cursor-pointer ${
                showConfigs
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Configs
            </button>
          </div>

          <div className="flex items-center gap-1 bg-white dark:bg-[#0A0F1A] border border-slate-300 dark:border-slate-700 rounded-md px-1 py-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.1).toFixed(2))))}
              aria-label="Zoom out"
              className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300 w-10 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))}
              aria-label="Zoom in"
              className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFitView}
              title="Fit graph to window"
              aria-label="Fit graph to window"
              className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setCustomPositions({});
                setPan({ x: 16, y: 12 });
                setZoom(0.86);
              }}
              title="Reset layout"
              aria-label="Reset layout"
              className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close Cluster Topology tab"
              aria-label="Close Cluster Topology tab"
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Pan/Zoom Canvas */}
      <div
        ref={containerRef}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.canvasBg === 'true') {
            dragStateRef.current = {
              type: 'pan',
              startX: e.clientX,
              startY: e.clientY,
              origX: pan.x,
              origY: pan.y,
              moved: false,
            };
          }
        }}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
        className="relative flex-1 overflow-hidden bg-[#F8FAFC] dark:bg-[#0A0F1A] select-none cursor-grab active:cursor-grabbing"
        style={{
          backgroundImage: isDark
            ? 'radial-gradient(rgba(148, 163, 184, 0.13) 1px, transparent 1px)'
            : 'radial-gradient(rgba(148, 163, 184, 0.36) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        <div
          data-canvas-bg="true"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
            width: canvasWidth,
            height: canvasHeight,
          }}
          className="relative"
        >
          {/* Column Headers */}
          {COLUMN_TITLES.map((title, colIdx) => (
            <div
              key={title}
              style={{
                left: PADDING_X + colIdx * COL_GAP,
                top: 18,
                width: NODE_WIDTH,
              }}
              className="absolute text-xs font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 pb-1.5 pointer-events-none"
            >
              {title}
            </div>
          ))}

          {/* Edges SVG */}
          <svg
            width={canvasWidth}
            height={canvasHeight}
            className="absolute inset-0 pointer-events-none"
          >
            <defs>
              <marker
                id="arrow-muted"
                markerWidth="6"
                markerHeight="6"
                refX="5"
                refY="3"
                orient="auto"
              >
                <path d="M0,0 L6,3 L0,6 Z" fill={isDark ? '#475569' : '#94A3B8'} />
              </marker>
              <marker
                id="arrow-active"
                markerWidth="6"
                markerHeight="6"
                refX="5"
                refY="3"
                orient="auto"
              >
                <path d="M0,0 L6,3 L0,6 Z" fill={isDark ? '#60A5FA' : '#2563EB'} />
              </marker>
            </defs>

            {edges.map((edge) => {
              const src = nodePositions[edge.source];
              const dst = nodePositions[edge.target];
              if (!src || !dst) return null;

              const x1 = src.x + NODE_WIDTH;
              const y1 = src.y + NODE_HEIGHT / 2;
              const x2 = dst.x;
              const y2 = dst.y + NODE_HEIGHT / 2;
              const cpx = Math.abs(x2 - x1) * 0.48;
              const d = `M ${x1} ${y1} C ${x1 + cpx} ${y1}, ${x2 - cpx} ${y2}, ${x2} ${y2}`;

              const isHighlighted = activeId ? highlightedEdges.has(edge.id) : false;
              const isDimmed = activeId ? !isHighlighted : false;

              return (
                <path
                  key={edge.id}
                  d={d}
                  fill="none"
                  stroke={
                    isHighlighted
                      ? isDark
                        ? '#60A5FA'
                        : '#2563EB'
                      : isDark
                      ? '#334155'
                      : '#94A3B8'
                  }
                  strokeWidth={isHighlighted ? 2 : 1.25}
                  strokeDasharray={edge.relation === 'mounts' ? '4 4' : undefined}
                  opacity={isDimmed ? 0.22 : isHighlighted ? 1 : 0.75}
                  markerEnd={isHighlighted ? 'url(#arrow-active)' : 'url(#arrow-muted)'}
                />
              );
            })}
          </svg>

          {/* Interactive Component Nodes */}
          {nodes.map((node) => {
            const pos = nodePositions[node.id];
            if (!pos) return null;
            const tone = getStatusTone(node.status);
            const isSelected = selectedNodeId === node.id || selectedPodId === node.id;
            const isConnected = activeId ? highlightedNodes.has(node.id) : true;
            const matchesSearch = matchingSearchIds ? matchingSearchIds.has(node.id) : true;
            const dimmed = (!isConnected || !matchesSearch) && !isSelected;
            const topAccent = getKindTopAccent(node.kind, node.status);

            return (
              <div
                key={node.id}
                role="button"
                tabIndex={0}
                onMouseEnter={() => setHoveredNodeId(node.id)}
                onMouseLeave={() => setHoveredNodeId(null)}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  dragStateRef.current = {
                    type: 'node',
                    nodeId: node.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: pos.x,
                    origY: pos.y,
                    moved: false,
                  };
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (dragStateRef.current?.moved) return;
                  setSelectedNodeId(node.id);
                  if (node.podId) {
                    onSelectPod(node.podId);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedNodeId(node.id);
                    if (node.podId) onSelectPod(node.podId);
                  }
                }}
                style={{
                  left: pos.x,
                  top: pos.y,
                  width: NODE_WIDTH,
                  height: NODE_HEIGHT,
                  opacity: dimmed ? 0.32 : 1,
                }}
                className={`absolute rounded-lg border ${topAccent} px-3 py-2 flex flex-col justify-between transition-opacity duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  isSelected
                    ? 'bg-blue-50/95 dark:bg-[#16233D] border-blue-600 dark:border-blue-500 shadow-sm'
                    : 'bg-white dark:bg-[#121A2B] border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600 shadow-2xs'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <KindIcon kind={node.kind} />
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                      {node.kind}
                    </span>
                  </div>
                  <span className={`text-[11px] font-semibold shrink-0 ${tone.textClass}`}>
                    {node.status}
                  </span>
                </div>

                <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {node.name}
                </div>

                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate tabular-nums">
                  {node.subtitle}
                </div>
              </div>
            );
          })}
        </div>

        {/* Selected Component Inspector Strip */}
        {selectedNode && (
          <div className="absolute bottom-3 left-3 right-3 bg-white/95 dark:bg-[#0F1624]/95 backdrop-blur-xs border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <KindIcon kind={selectedNode.kind} />
                <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {selectedNode.kind}/{selectedNode.name}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {Object.entries(selectedNode.meta).map(([k, v]) => (
                  <span key={k} className="truncate max-w-[220px]">
                    <span className="text-slate-400 dark:text-slate-500">{k}:</span>{' '}
                    <span className="font-mono text-slate-800 dark:text-slate-200">{String(v)}</span>
                  </span>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  onAskMcp(
                    `Inspect ${selectedNode.kind} "${selectedNode.name}" in namespace "${namespace}" and summarize its health and dependencies.`
                  )
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200 dark:border-indigo-700 text-xs font-medium text-indigo-700 dark:text-indigo-300 transition-colors cursor-pointer whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                Inspect in MCP
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
