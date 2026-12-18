import { ArrowLeftRight, Menu } from 'lucide-react';
import type { WorkspaceFocus } from './Sidebar';

interface TopBarProps {
  activeClusterId: string;
  activeNamespace: string;
  activeFocus: WorkspaceFocus;
  onOpenMobileSidebar: () => void;
  onOpenContextModal: () => void;
}

const FOCUS_TITLES: Record<WorkspaceFocus, string> = {
  split: 'Workbench Overview',
  topology: 'Cluster Topology',
  telemetry: 'Pod Telemetry',
  chat: 'MCP Console',
};

export function TopBar({
  activeClusterId,
  activeNamespace,
  activeFocus,
  onOpenMobileSidebar,
  onOpenContextModal,
}: TopBarProps) {
  return (
    <header className="h-14 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1624] px-5 flex items-center justify-between gap-8">
      {/* Zone 1: Contextual Breadcrumb */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          aria-label="Open navigation sidebar"
          className="lg:hidden p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <Menu className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 text-xs min-w-0 whitespace-nowrap">
          <span className="font-mono text-slate-500 dark:text-slate-400 truncate">
            {activeClusterId}
          </span>
          <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
            /
          </span>
          <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-400 truncate">
            {activeNamespace}
          </span>
        </div>
      </div>

      {/* Zone 2: Active Workspace Title */}
      <div className="hidden sm:block text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
        {FOCUS_TITLES[activeFocus]}
      </div>

      {/* Zone 3: Single Primary Action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onOpenContextModal}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md border border-blue-200 dark:border-blue-800/80 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-xs font-semibold text-blue-700 dark:text-blue-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
          Switch Context
        </button>
      </div>
    </header>
  );
}
