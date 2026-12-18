import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutGrid, Plus, RotateCcw } from 'lucide-react';
import { ContextSwitchModal } from './components/ContextSwitchModal';
import { McpChatWindow } from './components/McpChatWindow';
import { McpInputModal } from './components/McpInputModal';
import { PodTelemetryWindow } from './components/PodTelemetryWindow';
import {
  Sidebar,
  type OpenPanesState,
  type ThemeMode,
  type WorkbenchPaneKey,
  type WorkspaceFocus,
} from './components/Sidebar';
import { TopologyGraph } from './components/TopologyGraph';
import { TopBar } from './components/TopBar';
import type {
  ChatMessage,
  K8sClusterState,
  K8sClusterSummary,
  McpElicitationRequest,
  PodLogEntry,
} from './types/k8s';

function pickInitialPodId(cluster: K8sClusterState | null, namespace: string): string | null {
  const pods = cluster?.namespaces[namespace]?.pods ?? [];
  if (pods.length === 0) return null;
  const unhealthy = pods.find((p) => p.status !== 'Running');
  return unhealthy?.id ?? pods[0].id;
}

type ChatDock = 'right' | 'left' | 'bottom';
type ResizeDragKind = 'workspace-vertical' | 'chat-horizontal' | 'chat-vertical';

export default function App() {
  const sessionIdRef = useRef(`sess-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);

  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem('kubecontext-theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('kubecontext-theme', theme);
    } catch {
      // ignore storage failure
    }
  }, [theme]);

  const [clusters, setClusters] = useState<K8sClusterSummary[]>([]);
  const [activeClusterId, setActiveClusterId] = useState<string>('prod-us-east-1');
  const [activeNamespace, setActiveNamespace] = useState<string>('production');
  const [clusterState, setClusterState] = useState<K8sClusterState | null>(null);

  const [selectedPodId, setSelectedPodId] = useState<string | null>('pod-checkout-3');
  const [podLogs, setPodLogs] = useState<PodLogEntry[]>([]);

  const [activeFocus, setActiveFocus] = useState<WorkspaceFocus>('split');
  const [openPanes, setOpenPanes] = useState<OpenPanesState>({
    topology: true,
    telemetry: true,
    chat: true,
  });

  // Drag-resizable split dimensions & MCP Chat dock position
  const [topPanePct, setTopPanePct] = useState<number>(54);
  const [chatWidthPx, setChatWidthPx] = useState<number>(400);
  const [chatHeightPx, setChatHeightPx] = useState<number>(320);
  const [chatDock, setChatDock] = useState<ChatDock>('right');
  const [activeDrag, setActiveDrag] = useState<ResizeDragKind | null>(null);
  const [dockDrag, setDockDrag] = useState<{
    active: boolean;
    startX: number;
    startY: number;
    target: ChatDock;
  } | null>(null);
  const [mainWidth, setMainWidth] = useState<number>(1000);

  const mainAreaRef = useRef<HTMLElement | null>(null);
  const leftColumnRef = useRef<HTMLDivElement | null>(null);

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [contextModalOpen, setContextModalOpen] = useState(false);

  const [chatLoading, setChatLoading] = useState(false);
  const [elicitationSubmitting, setElicitationSubmitting] = useState(false);
  const [activeElicitation, setActiveElicitation] = useState<McpElicitationRequest | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome-1',
      role: 'assistant',
      content:
        'Connected to `kubernetes-mcp-server`. Ask me to inspect workloads, analyze pod logs, or execute cluster operations. Any state-changing or ambiguous action will open an explicit confirmation popup.',
      timestamp: new Date().toISOString(),
      clusterContext: 'prod-us-east-1',
      namespaceContext: 'production',
    },
  ]);

  // Track <main> container width so split-view resizing works smoothly at any viewport size
  useEffect(() => {
    const el = mainAreaRef.current;
    if (!el) return;
    const updateSize = () => {
      setMainWidth(el.getBoundingClientRect().width);
    };
    updateSize();
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setMainWidth(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const canSideBySide = mainWidth >= 680;
  const isChatStacked = !canSideBySide || chatDock === 'bottom';
  const effectiveHorizontalDock: 'left' | 'right' = chatDock === 'left' ? 'left' : 'right';

  // Global pointer handlers for resizing split pane dividers
  useEffect(() => {
    if (!activeDrag) return;
    const onPointerMove = (e: PointerEvent) => {
      if (activeDrag === 'workspace-vertical' && leftColumnRef.current) {
        const rect = leftColumnRef.current.getBoundingClientRect();
        if (rect.height > 0) {
          const rawPct = ((e.clientY - rect.top) / rect.height) * 100;
          setTopPanePct(Math.max(22, Math.min(78, Math.round(rawPct * 10) / 10)));
        }
      } else if (activeDrag === 'chat-horizontal' && mainAreaRef.current) {
        const rect = mainAreaRef.current.getBoundingClientRect();
        const rawWidth =
          effectiveHorizontalDock === 'left'
            ? e.clientX - rect.left - 12
            : rect.right - e.clientX - 12;
        const maxAllowed = Math.max(320, Math.min(760, rect.width - 260));
        setChatWidthPx(Math.max(260, Math.min(maxAllowed, Math.round(rawWidth))));
      } else if (activeDrag === 'chat-vertical' && mainAreaRef.current) {
        const rect = mainAreaRef.current.getBoundingClientRect();
        const rawHeight = rect.bottom - e.clientY - 12;
        const maxAllowed = Math.max(240, rect.height - 200);
        setChatHeightPx(Math.max(190, Math.min(maxAllowed, Math.round(rawHeight))));
      }
    };
    const onPointerUp = () => {
      setActiveDrag(null);
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [activeDrag, effectiveHorizontalDock]);

  // Global pointer handlers for dragging MCP Chat to dock Left, Right, or Bottom in Split View
  useEffect(() => {
    if (!dockDrag) return;
    const onPointerMove = (e: PointerEvent) => {
      const dx = e.clientX - dockDrag.startX;
      const dy = e.clientY - dockDrag.startY;
      const movedEnough = dockDrag.active || Math.hypot(dx, dy) > 8;
      if (!movedEnough) return;

      let nextTarget: ChatDock = dockDrag.target;
      if (mainAreaRef.current) {
        const rect = mainAreaRef.current.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
        const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
        if (relY > 0.65 || !canSideBySide) {
          nextTarget = 'bottom';
        } else if (relX < 0.45) {
          nextTarget = 'left';
        } else {
          nextTarget = 'right';
        }
      }
      setDockDrag((prev) => (prev ? { ...prev, active: true, target: nextTarget } : null));
    };
    const onPointerUp = () => {
      setDockDrag((prev) => {
        if (prev?.active) {
          setChatDock(prev.target);
        }
        return null;
      });
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [dockDrag, canSideBySide]);

  const fetchClusterSummaries = useCallback(async () => {
    try {
      const res = await fetch('/api/clusters');
      if (!res.ok) return;
      const data = await res.json();
      const list = (data.clusters ?? []) as K8sClusterSummary[];
      setClusters(list);
      if (list.length > 0 && !list.some((c) => c.id === activeClusterId)) {
        const first = list[0];
        setActiveClusterId(first.id);
        setActiveNamespace(first.namespaces.includes('default') ? 'default' : (first.namespaces[0] ?? 'default'));
      }
    } catch {
      // ignore transient network errors on background poll
    }
  }, [activeClusterId]);

  const fetchClusterState = useCallback(async (clusterId: string, namespace?: string) => {
    try {
      const nsQuery = namespace ? `?namespace=${encodeURIComponent(namespace)}` : '';
      const res = await fetch(`/api/clusters/${encodeURIComponent(clusterId)}${nsQuery}`);
      if (!res.ok) return null;
      const data = await res.json();
      const cluster = data.cluster as K8sClusterState;
      setClusterState(cluster);
      return cluster;
    } catch {
      return null;
    }
  }, []);

  const fetchPodTelemetry = useCallback(
    async (clusterId: string, namespace: string, podId: string) => {
      try {
        const res = await fetch(
          `/api/clusters/${encodeURIComponent(clusterId)}/namespaces/${encodeURIComponent(
            namespace
          )}/pods/${encodeURIComponent(podId)}/telemetry`
        );
        if (!res.ok) return;
        const data = await res.json();
        setPodLogs(data.logs ?? []);
      } catch {
        // ignore transient poll error
      }
    },
    []
  );

  useEffect(() => {
    fetchClusterSummaries();
  }, [fetchClusterSummaries]);

  useEffect(() => {
    let cancelled = false;
    const sync = async () => {
      const cluster = await fetchClusterState(activeClusterId, activeNamespace);
      if (cancelled || !cluster) return;
      const nsPods = cluster.namespaces[activeNamespace]?.pods ?? [];
      if (selectedPodId && nsPods.some((p) => p.id === selectedPodId)) {
        await fetchPodTelemetry(activeClusterId, activeNamespace, selectedPodId);
      } else {
        const nextPodId = pickInitialPodId(cluster, activeNamespace);
        setSelectedPodId(nextPodId);
        if (nextPodId) {
          await fetchPodTelemetry(activeClusterId, activeNamespace, nextPodId);
        } else {
          setPodLogs([]);
        }
      }
    };

    sync();
    const timer = setInterval(() => {
      fetchClusterSummaries();
      sync();
    }, 2000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeClusterId, activeNamespace, selectedPodId, fetchClusterState, fetchClusterSummaries, fetchPodTelemetry]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setContextModalOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSelectCluster = async (clusterId: string) => {
    if (clusterId === activeClusterId) return;
    setActiveClusterId(clusterId);
    const summary = clusters.find((c) => c.id === clusterId);
    const defaultNs = summary?.namespaces[0] ?? 'default';
    setActiveNamespace(defaultNs);
    setSelectedPodId(null);
    const cluster = await fetchClusterState(clusterId, defaultNs);
    if (cluster) {
      const validNs = cluster.namespaces[defaultNs]
        ? defaultNs
        : Object.keys(cluster.namespaces)[0] ?? 'default';
      setActiveNamespace(validNs);
      setSelectedPodId(pickInitialPodId(cluster, validNs));
    }
  };

  const handleSelectNamespace = (ns: string) => {
    if (ns === activeNamespace) return;
    setActiveNamespace(ns);
    const nextPod = pickInitialPodId(clusterState, ns);
    setSelectedPodId(nextPod);
  };

  const handleSelectContext = async (clusterId: string, namespace: string) => {
    setActiveClusterId(clusterId);
    setActiveNamespace(namespace);
    const cluster = await fetchClusterState(clusterId, namespace);
    if (cluster) {
      setSelectedPodId(pickInitialPodId(cluster, namespace));
    } else {
      setSelectedPodId(null);
    }
  };

  const handleClosePane = (pane: WorkbenchPaneKey) => {
    setOpenPanes((prev) => ({ ...prev, [pane]: false }));
    if (activeFocus !== 'split') {
      setActiveFocus('split');
    }
  };

  const handleTogglePane = (pane: WorkbenchPaneKey) => {
    setOpenPanes((prev) => ({ ...prev, [pane]: !prev[pane] }));
  };

  const handleReopenPane = (pane: WorkbenchPaneKey) => {
    setActiveFocus('split');
    setOpenPanes((prev) => ({ ...prev, [pane]: true }));
  };

  const handleRestoreAllPanes = () => {
    setActiveFocus('split');
    setOpenPanes({ topology: true, telemetry: true, chat: true });
    setTopPanePct(54);
    setChatWidthPx(400);
    setChatHeightPx(320);
    setChatDock('right');
  };

  const handleSelectFocus = (focus: WorkspaceFocus) => {
    setActiveFocus(focus);
    if (focus === 'split' && !openPanes.topology && !openPanes.telemetry && !openPanes.chat) {
      setOpenPanes({ topology: true, telemetry: true, chat: true });
    }
  };

  const handleSendMessage = async (text: string) => {
    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
      clusterContext: activeClusterId,
      namespaceContext: activeNamespace,
    };
    setMessages((prev) => [...prev, userMsg]);
    setChatLoading(true);

    try {
      const res = await fetch('/api/mcp/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          clusterId: activeClusterId,
          namespace: activeNamespace,
          selectedPodId,
          message: text,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'MCP server request failed.');
      }

      const assistantMsg: ChatMessage = {
        id: `msg-${Date.now()}-a`,
        role: 'assistant',
        content: data.reply,
        timestamp: new Date().toISOString(),
        clusterContext: activeClusterId,
        namespaceContext: activeNamespace,
        toolTraces: data.toolTraces,
        elicitation: data.elicitation,
        elicitationStatus: data.elicitation ? 'pending' : undefined,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (data.elicitation) {
        setActiveElicitation(data.elicitation);
      }
    } catch (err: unknown) {
      const errText = err instanceof Error ? err.message : 'Unable to reach Kubernetes MCP server.';
      setMessages((prev) => [
        ...prev,
        {
          id: `msg-${Date.now()}-err`,
          role: 'assistant',
          content: errText,
          timestamp: new Date().toISOString(),
          clusterContext: activeClusterId,
          namespaceContext: activeNamespace,
          error: true,
        },
      ]);
    } finally {
      setChatLoading(false);
    }
  };

  const handleRespondElicitation = async (
    requestId: string,
    submitted: boolean,
    values?: Record<string, unknown>
  ) => {
    setElicitationSubmitting(true);
    try {
      const res = await fetch('/api/mcp/respond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          requestId,
          submitted,
          values,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to submit input to MCP server.');
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.elicitation?.requestId === requestId
            ? { ...m, elicitationStatus: submitted ? 'submitted' : 'cancelled' }
            : m
        )
      );

      setActiveElicitation(null);

      setMessages((prev) => [
        ...prev,
        {
          id: `msg-${Date.now()}-res`,
          role: 'assistant',
          content: data.reply,
          timestamp: new Date().toISOString(),
          clusterContext: activeClusterId,
          namespaceContext: activeNamespace,
          toolTraces: data.toolTraces,
          elicitation: data.elicitation,
          elicitationStatus: data.elicitation ? 'pending' : undefined,
        },
      ]);

      if (data.elicitation) {
        setActiveElicitation(data.elicitation);
      }

      if (data.clusterMutated) {
        await Promise.all([fetchClusterSummaries(), fetchClusterState(activeClusterId)]);
      }
    } catch (err: unknown) {
      const errText = err instanceof Error ? err.message : 'Failed to process MCP input.';
      setActiveElicitation(null);
      setMessages((prev) => [
        ...prev,
        {
          id: `msg-${Date.now()}-rerr`,
          role: 'assistant',
          content: errText,
          timestamp: new Date().toISOString(),
          clusterContext: activeClusterId,
          namespaceContext: activeNamespace,
          error: true,
        },
      ]);
    } finally {
      setElicitationSubmitting(false);
    }
  };

  const activeNsPods = useMemo(
    () => clusterState?.namespaces[activeNamespace]?.pods ?? [],
    [clusterState, activeNamespace]
  );

  const selectedPod = useMemo(
    () => activeNsPods.find((p) => p.id === selectedPodId) ?? null,
    [activeNsPods, selectedPodId]
  );

  const handleAskMcpFromWorkspace = (prompt: string) => {
    setOpenPanes((prev) => ({ ...prev, chat: true }));
    if (activeFocus === 'topology' || activeFocus === 'telemetry') {
      setActiveFocus('split');
    }
    handleSendMessage(prompt);
  };

  const showTopology =
    activeFocus === 'topology' || (activeFocus === 'split' && openPanes.topology);
  const showTelemetry =
    activeFocus === 'telemetry' || (activeFocus === 'split' && openPanes.telemetry);
  const showChat =
    activeFocus === 'chat' || (activeFocus === 'split' && openPanes.chat);

  const showLeftColumn = showTopology || showTelemetry;
  const bothLeftOpen = showTopology && showTelemetry;
  const hasClosedSplitPanes =
    activeFocus === 'split' && (!openPanes.topology || !openPanes.telemetry || !openPanes.chat);

  const closedPanesList: Array<{ key: WorkbenchPaneKey; label: string; toneClass: string }> = [];
  if (activeFocus === 'split') {
    if (!openPanes.topology) {
      closedPanesList.push({
        key: 'topology',
        label: 'Cluster Topology',
        toneClass:
          'border-indigo-200 dark:border-indigo-800 bg-indigo-50/80 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60',
      });
    }
    if (!openPanes.telemetry) {
      closedPanesList.push({
        key: 'telemetry',
        label: 'Pod Logs & Metrics',
        toneClass:
          'border-emerald-200 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60',
      });
    }
    if (!openPanes.chat) {
      closedPanesList.push({
        key: 'chat',
        label: 'Kubernetes MCP Chat',
        toneClass:
          'border-violet-200 dark:border-violet-800 bg-violet-50/80 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-900/60',
      });
    }
  }

  const handleStartChatDockDrag = (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    setDockDrag({
      active: false,
      startX: e.clientX,
      startY: e.clientY,
      target: chatDock,
    });
  };

  return (
    <div
      className={`h-screen w-screen flex bg-[#F8FAFC] dark:bg-[#090E1A] text-slate-900 dark:text-slate-100 overflow-hidden ${
        activeDrag === 'chat-horizontal'
          ? 'cursor-col-resize select-none'
          : activeDrag === 'workspace-vertical' || activeDrag === 'chat-vertical'
          ? 'cursor-row-resize select-none'
          : dockDrag?.active
          ? 'cursor-grabbing select-none'
          : ''
      }`}
    >
      {/* Left Navigation & Context Sidebar */}
      <Sidebar
        clusters={clusters}
        activeCluster={clusterState}
        activeClusterId={activeClusterId}
        activeNamespace={activeNamespace}
        activeFocus={activeFocus}
        openPanes={openPanes}
        theme={theme}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onSelectCluster={handleSelectCluster}
        onSelectNamespace={handleSelectNamespace}
        onSelectFocus={handleSelectFocus}
        onTogglePane={handleTogglePane}
        onChangeTheme={setTheme}
      />

      {/* Right Content Column */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <TopBar
          activeClusterId={activeClusterId}
          activeNamespace={activeNamespace}
          activeFocus={activeFocus}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
          onOpenContextModal={() => setContextModalOpen(true)}
        />

        {/* Instant Restore Bar for Closed Split-View Tabs */}
        {hasClosedSplitPanes && (showTopology || showTelemetry || showChat) && (
          <div className="shrink-0 px-3 pt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Closed tabs:
              </span>
              {closedPanesList.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleReopenPane(item.key)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors cursor-pointer ${item.toneClass}`}
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  {item.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleRestoreAllPanes}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F1624] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              Restore All
            </button>
          </div>
        )}

        <main
          ref={mainAreaRef}
          className={`relative flex-1 min-h-0 p-3 flex overflow-hidden ${
            showLeftColumn && showChat
              ? isChatStacked
                ? 'flex-col'
                : effectiveHorizontalDock === 'left'
                ? 'flex-row-reverse'
                : 'flex-row'
              : 'flex-col'
          }`}
        >
          {/* Drop zones overlay while dragging MCP Chat header in Split View */}
          {dockDrag?.active && showLeftColumn && showChat && (
            <div className="pointer-events-none absolute inset-3 z-30 flex flex-col gap-2">
              {canSideBySide && (
                <div className="flex-1 flex gap-2">
                  <div
                    className={`flex-1 rounded-lg border-2 border-dashed flex items-center justify-center text-xs font-semibold transition-colors ${
                      dockDrag.target === 'left'
                        ? 'border-violet-500 bg-violet-500/15 text-violet-700 dark:text-violet-300'
                        : 'border-slate-300/80 dark:border-slate-700/80 bg-slate-900/5 dark:bg-slate-950/30 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Dock MCP Chat Left
                  </div>
                  <div
                    className={`flex-1 rounded-lg border-2 border-dashed flex items-center justify-center text-xs font-semibold transition-colors ${
                      dockDrag.target === 'right'
                        ? 'border-violet-500 bg-violet-500/15 text-violet-700 dark:text-violet-300'
                        : 'border-slate-300/80 dark:border-slate-700/80 bg-slate-900/5 dark:bg-slate-950/30 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Dock MCP Chat Right
                  </div>
                </div>
              )}
              <div
                className={`h-24 rounded-lg border-2 border-dashed flex items-center justify-center text-xs font-semibold transition-colors ${
                  dockDrag.target === 'bottom'
                    ? 'border-violet-500 bg-violet-500/15 text-violet-700 dark:text-violet-300'
                    : 'border-slate-300/80 dark:border-slate-700/80 bg-slate-900/5 dark:bg-slate-950/30 text-slate-500 dark:text-slate-400'
                }`}
              >
                Dock MCP Chat Bottom
              </div>
            </div>
          )}

          {!showTopology && !showTelemetry && !showChat ? (
            <div className="flex-1 bg-white dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col items-center justify-center p-8 text-center">
              <LayoutGrid className="w-8 h-8 text-slate-400 dark:text-slate-500 mb-3" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                All Split View Tabs Closed
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                Reopen individual panels below or restore the full workbench layout.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {closedPanesList.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleReopenPane(item.key)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium transition-colors cursor-pointer ${item.toneClass}`}
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    {item.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleRestoreAllPanes}
                  className="px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white transition-colors cursor-pointer"
                >
                  Restore All Tabs
                </button>
              </div>
            </div>
          ) : (
            <>
              {showLeftColumn && (
                <div
                  ref={leftColumnRef}
                  className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden"
                >
                  {showTopology && (
                    <div
                      style={bothLeftOpen ? { height: `${topPanePct}%` } : undefined}
                      className={`${bothLeftOpen ? 'shrink-0 min-h-[140px]' : 'flex-1'} min-h-0`}
                    >
                      <TopologyGraph
                        cluster={clusterState}
                        namespace={activeNamespace}
                        selectedPodId={selectedPodId}
                        isDark={theme === 'dark'}
                        onSelectPod={(podId) => setSelectedPodId(podId)}
                        onAskMcp={handleAskMcpFromWorkspace}
                        onClose={() => handleClosePane('topology')}
                      />
                    </div>
                  )}

                  {/* Vertical Resize Handle between Topology & Telemetry */}
                  {bothLeftOpen && (
                    <div
                      role="separator"
                      aria-orientation="horizontal"
                      aria-label="Resize topology and telemetry panes"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        setActiveDrag('workspace-vertical');
                      }}
                      className="h-3.5 shrink-0 flex items-center justify-center cursor-row-resize touch-none group"
                    >
                      <div
                        className={`h-1 w-16 rounded-full transition-colors ${
                          activeDrag === 'workspace-vertical'
                            ? 'bg-blue-600 dark:bg-blue-400'
                            : 'bg-slate-300 dark:bg-slate-700 group-hover:bg-blue-500 dark:group-hover:bg-blue-400'
                        }`}
                      />
                    </div>
                  )}

                  {showTelemetry && (
                    <div className="flex-1 min-h-[140px]">
                      <PodTelemetryWindow
                        pods={activeNsPods}
                        selectedPod={selectedPod}
                        logs={podLogs}
                        isDark={theme === 'dark'}
                        onSelectPod={(podId) => setSelectedPodId(podId)}
                        onAskMcp={handleAskMcpFromWorkspace}
                        onClose={() => handleClosePane('telemetry')}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Resize Handle between Workspace & MCP Chat (works in BOTH side-by-side & stacked layouts) */}
              {showLeftColumn && showChat && (
                <div
                  role="separator"
                  aria-orientation={isChatStacked ? 'horizontal' : 'vertical'}
                  aria-label="Resize MCP chat window"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    setActiveDrag(isChatStacked ? 'chat-vertical' : 'chat-horizontal');
                  }}
                  className={
                    isChatStacked
                      ? 'h-3.5 w-full shrink-0 flex items-center justify-center cursor-row-resize touch-none group'
                      : 'w-3.5 h-full shrink-0 flex items-center justify-center cursor-col-resize touch-none group'
                  }
                >
                  <div
                    className={`rounded-full transition-colors ${
                      isChatStacked ? 'h-1 w-16' : 'w-1 h-16'
                    } ${
                      activeDrag === 'chat-horizontal' || activeDrag === 'chat-vertical'
                        ? 'bg-violet-600 dark:bg-violet-400'
                        : 'bg-slate-300 dark:bg-slate-600 group-hover:bg-violet-500 dark:group-hover:bg-violet-400'
                    }`}
                  />
                </div>
              )}

              {showChat && (
                <div
                  style={
                    showLeftColumn
                      ? isChatStacked
                        ? { height: `${chatHeightPx}px` }
                        : { width: `${chatWidthPx}px` }
                      : undefined
                  }
                  className={
                    showLeftColumn
                      ? isChatStacked
                        ? 'w-full shrink-0 min-h-[190px]'
                        : 'h-full shrink-0 min-w-[260px]'
                      : 'flex-1 h-full w-full min-h-0'
                  }
                >
                  <McpChatWindow
                    clusterId={activeClusterId}
                    namespace={activeNamespace}
                    messages={messages}
                    loading={chatLoading}
                    canDragDock={showLeftColumn && activeFocus === 'split'}
                    isDraggingDock={Boolean(dockDrag?.active)}
                    onStartDragDock={handleStartChatDockDrag}
                    onSendMessage={handleSendMessage}
                    onClearChat={() =>
                      setMessages([
                        {
                          id: `welcome-${Date.now()}`,
                          role: 'assistant',
                          content: `Started a fresh MCP session scoped to \`${activeClusterId}\` / \`${activeNamespace}\`.`,
                          timestamp: new Date().toISOString(),
                          clusterContext: activeClusterId,
                          namespaceContext: activeNamespace,
                        },
                      ])
                    }
                    onReopenElicitation={(req) => setActiveElicitation(req)}
                    onClose={() => handleClosePane('chat')}
                  />
                </div>
              )}
            </>
          )}
        </main>
      </div>

      <McpInputModal
        request={activeElicitation}
        submitting={elicitationSubmitting}
        onSubmit={(reqId, vals) => handleRespondElicitation(reqId, true, vals)}
        onCancel={(reqId) => handleRespondElicitation(reqId, false)}
        onMinimize={() => setActiveElicitation(null)}
      />

      <ContextSwitchModal
        open={contextModalOpen}
        clusters={clusters}
        activeClusterId={activeClusterId}
        activeNamespace={activeNamespace}
        onSelectContext={handleSelectContext}
        onClose={() => setContextModalOpen(false)}
      />
    </div>
  );
}
