import {
  Check,
  ChevronDown,
  LayoutGrid,
  MessageSquare,
  Moon,
  Network,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import type { K8sClusterState, K8sClusterSummary } from '../types/k8s';
import { getStatusTone } from '../utils/format';

export type WorkspaceFocus = 'split' | 'topology' | 'telemetry' | 'chat';
export type WorkbenchPaneKey = 'topology' | 'telemetry' | 'chat';
export type ThemeMode = 'light' | 'dark';

export interface OpenPanesState {
  topology: boolean;
  telemetry: boolean;
  chat: boolean;
}

interface SidebarProps {
  clusters: K8sClusterSummary[];
  activeCluster: K8sClusterState | null;
  activeClusterId: string;
  activeNamespace: string;
  activeFocus: WorkspaceFocus;
  openPanes: OpenPanesState;
  theme: ThemeMode;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectCluster: (clusterId: string) => void;
  onSelectNamespace: (namespace: string) => void;
  onSelectFocus: (focus: WorkspaceFocus) => void;
  onTogglePane: (pane: WorkbenchPaneKey) => void;
  onChangeTheme: (theme: ThemeMode) => void;
}

const WORKSPACE_OPTIONS: Array<{
  id: WorkspaceFocus;
  label: string;
  description: string;
  icon: typeof LayoutGrid;
  accentClass: string;
}> = [
  {
    id: 'split',
    label: 'Workbench Overview',
    description: 'Multi-pane split layout',
    icon: LayoutGrid,
    accentClass: 'text-blue-600 dark:text-blue-400',
  },
  {
    id: 'topology',
    label: 'Cluster Topology',
    description: 'Interactive component graph',
    icon: Network,
    accentClass: 'text-indigo-600 dark:text-indigo-400',
  },
  {
    id: 'telemetry',
    label: 'Pod Telemetry',
    description: 'Live logs & resource metrics',
    icon: Terminal,
    accentClass: 'text-emerald-600 dark:text-emerald-400',
  },
  {
    id: 'chat',
    label: 'MCP Console',
    description: 'Kubernetes MCP assistant',
    icon: MessageSquare,
    accentClass: 'text-violet-600 dark:text-violet-400',
  },
];

const SPLIT_PANELS: Array<{
  key: WorkbenchPaneKey;
  label: string;
  accentBg: string;
}> = [
  {
    key: 'topology',
    label: 'Cluster Topology',
    accentBg: 'bg-indigo-600 border-indigo-600',
  },
  {
    key: 'telemetry',
    label: 'Pod Logs & Metrics',
    accentBg: 'bg-emerald-600 border-emerald-600',
  },
  {
    key: 'chat',
    label: 'Kubernetes MCP Chat',
    accentBg: 'bg-violet-600 border-violet-600',
  },
];

export function Sidebar({
  clusters,
  activeCluster,
  activeClusterId,
  activeNamespace,
  activeFocus,
  openPanes,
  theme,
  mobileOpen,
  onCloseMobile,
  onSelectCluster,
  onSelectNamespace,
  onSelectFocus,
  onTogglePane,
  onChangeTheme,
}: SidebarProps) {
  const namespaces = activeCluster ? Object.keys(activeCluster.namespaces) : [];
  const activeNsSnapshot = activeCluster?.namespaces[activeNamespace];
  const clusterTone = activeCluster ? getStatusTone(activeCluster.status) : null;

  const sidebarBody = (
    <div className="flex flex-col h-full w-64 bg-white dark:bg-[#0F1624] border-r border-slate-200 dark:border-slate-800 select-none">
      {/* Brand Header */}
      <div className="h-14 shrink-0 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
          KubeContext
        </span>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close sidebar"
          className="lg:hidden p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Context Selectors: Cluster & Namespace Dropdowns */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3.5">
        <div className="text-[11px] font-semibold tracking-wider text-slate-500 dark:text-slate-400">
          Context Scope
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="sidebar-cluster-select"
            className="block text-xs font-medium text-slate-600 dark:text-slate-400"
          >
            Cluster
          </label>
          <div className="relative">
            <select
              id="sidebar-cluster-select"
              value={activeClusterId}
              onChange={(e) => onSelectCluster(e.target.value)}
              className="w-full appearance-none bg-slate-50 dark:bg-[#0A0F1A] border border-slate-300 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500 rounded-md pl-3 pr-8 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 cursor-pointer"
            >
              {clusters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.provider})
                </option>
              ))}
            </select>
            <ChevronDown
              className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="sidebar-namespace-select"
            className="block text-xs font-medium text-slate-600 dark:text-slate-400"
          >
            Namespace
          </label>
          <div className="relative">
            <select
              id="sidebar-namespace-select"
              value={activeNamespace}
              onChange={(e) => onSelectNamespace(e.target.value)}
              className="w-full appearance-none bg-slate-50 dark:bg-[#0A0F1A] border border-slate-300 dark:border-slate-700 hover:border-indigo-400 dark:hover:border-indigo-500 rounded-md pl-3 pr-8 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 cursor-pointer"
            >
              {namespaces.map((ns) => {
                const count = activeCluster?.namespaces[ns]?.pods.length ?? 0;
                return (
                  <option key={ns} value={ns}>
                    {ns} ({count} pods)
                  </option>
                );
              })}
            </select>
            <ChevronDown
              className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
          </div>
        </div>
      </div>

      {/* Workspace Navigation & Split Panel Toggles */}
      <nav aria-label="Workspace Views" className="flex-1 overflow-y-auto p-3 space-y-4">
        <div className="space-y-1">
          <div className="px-2 pb-1 text-[11px] font-semibold tracking-wider text-slate-500 dark:text-slate-400">
            Workspace Views
          </div>
          {WORKSPACE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = activeFocus === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onSelectFocus(opt.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-start gap-3 px-3 py-2 rounded-md text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-950 dark:text-blue-100 border border-blue-200 dark:border-blue-800/80'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 border border-transparent'
                }`}
              >
                <Icon
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    active ? opt.accentClass : 'text-slate-400 dark:text-slate-500'
                  }`}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{opt.label}</div>
                  <div
                    className={`text-[11px] truncate mt-0.5 ${
                      active
                        ? 'text-blue-700/80 dark:text-blue-300/80'
                        : 'text-slate-500 dark:text-slate-500'
                    }`}
                  >
                    {opt.description}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Open Split-View Windows Control */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1">
          <div className="px-2 pb-1 text-[11px] font-semibold tracking-wider text-slate-500 dark:text-slate-400">
            Split View Tabs
          </div>
          {SPLIT_PANELS.map((panel) => {
            const isOpen = openPanes[panel.key];
            return (
              <button
                key={panel.key}
                type="button"
                onClick={() => {
                  if (activeFocus !== 'split') {
                    onSelectFocus('split');
                  }
                  onTogglePane(panel.key);
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 rounded-md text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
              >
                <span
                  className={
                    isOpen
                      ? 'font-medium text-slate-900 dark:text-slate-100'
                      : 'text-slate-400 dark:text-slate-500'
                  }
                >
                  {panel.label}
                </span>
                <span
                  className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                    isOpen
                      ? `${panel.accentBg} text-white`
                      : 'bg-white dark:bg-[#0A0F1A] border-slate-300 dark:border-slate-700 text-transparent'
                  }`}
                >
                  <Check className="w-3 h-3" aria-hidden="true" />
                </span>
              </button>
            );
          })}
        </div>

        {/* Appearance Mode Toggle */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className="px-2 text-[11px] font-semibold tracking-wider text-slate-500 dark:text-slate-400">
            Appearance
          </div>
          <div
            role="group"
            aria-label="Color theme"
            className="grid grid-cols-2 gap-1 p-1 rounded-md bg-slate-100 dark:bg-[#0A0F1A] border border-slate-200 dark:border-slate-800"
          >
            <button
              type="button"
              onClick={() => onChangeTheme('light')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                theme === 'light'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Sun className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
              Light
            </button>
            <button
              type="button"
              onClick={() => onChangeTheme('dark')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                theme === 'dark'
                  ? 'bg-[#162033] text-slate-100 shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Moon className="w-3.5 h-3.5 text-indigo-400" aria-hidden="true" />
              Dark
            </button>
          </div>
        </div>
      </nav>

      {/* Formal Cluster Details Footer */}
      {activeCluster && (
        <div className="shrink-0 p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B111E] space-y-2 text-xs">
          <div className="text-[11px] font-semibold tracking-wider text-slate-500 dark:text-slate-400">
            Cluster Summary
          </div>
          <div className="space-y-1.5 tabular-nums">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Status</span>
              <span className={`font-semibold ${clusterTone?.textClass ?? 'text-slate-800 dark:text-slate-200'}`}>
                {activeCluster.status}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Provider</span>
              <span className="font-mono text-slate-700 dark:text-slate-300">
                {activeCluster.provider} · {activeCluster.region}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Version</span>
              <span className="font-mono text-slate-700 dark:text-slate-300">{activeCluster.k8sVersion}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Inventory</span>
              <span className="font-mono text-slate-700 dark:text-slate-300">
                {activeCluster.nodes.length} nodes · {activeNsSnapshot?.pods.length ?? 0} pods
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <aside aria-label="Primary Sidebar" className="hidden lg:block shrink-0 h-full">
        {sidebarBody}
      </aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden flex bg-slate-900/40 dark:bg-black/60 backdrop-blur-xs"
          onClick={onCloseMobile}
        >
          <aside
            aria-label="Mobile Sidebar"
            className="h-full shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarBody}
          </aside>
        </div>
      )}
    </>
  );
}
