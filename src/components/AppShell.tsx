import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  Boxes,
  ChevronDown,
  ChevronUp,
  Compass,
  GitCompareArrows,
  LayoutDashboard,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import type { NavView } from '../types';
import { ModalShell, useToast } from './ui';

interface AppShellProps {
  activeView: NavView;
  onSelectView: (view: NavView) => void;
  onResetData: () => void;
  criticalCount: number;
  headerAction?: ReactNode;
  /** Reserved slot for future authenticated user/role control (renders nothing when omitted). */
  accountSlot?: ReactNode;
  children: ReactNode;
}

const NAV_ITEMS: Array<{
  id: NavView;
  label: string;
  mobileLabel: string;
  description: string;
  icon: typeof LayoutDashboard;
}> = [
  {
    id: 'dashboard',
    label: 'Overview',
    mobileLabel: 'Overview',
    description: 'Situation metrics and distribution charts',
    icon: LayoutDashboard,
  },
  {
    id: 'emergencies',
    label: 'Emergencies',
    mobileLabel: 'Alerts',
    description: 'Affected zones and Gemini triage analysis',
    icon: AlertTriangle,
  },
  {
    id: 'inventory',
    label: 'Inventory',
    mobileLabel: 'Stock',
    description: 'Supply stock levels and dispatch history',
    icon: Boxes,
  },
  {
    id: 'allocation',
    label: 'Allocation',
    mobileLabel: 'Plan',
    description: 'Deterministic priority plan and rationale',
    icon: ShieldCheck,
  },
  {
    id: 'map',
    label: 'Live Map',
    mobileLabel: 'Map',
    description: 'Regional locations, hubs, and convoy routes',
    icon: Compass,
  },
  {
    id: 'simulation',
    label: 'Simulation',
    mobileLabel: 'Sim',
    description: 'What-if stock reductions and comparisons',
    icon: GitCompareArrows,
  },
];

export function AppShell({
  activeView,
  onSelectView,
  onResetData,
  criticalCount,
  headerAction,
  accountSlot,
  children,
}: AppShellProps) {
  const { showToast } = useToast();
  const [dockHidden, setDockHidden] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const navButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeIndex = Math.max(
    0,
    NAV_ITEMS.findIndex((item) => item.id === activeView),
  );
  const currentItem = NAV_ITEMS[activeIndex] ?? NAV_ITEMS[0];

  const closeResetModal = useCallback(() => {
    setResetModalOpen(false);
  }, []);

  const handleConfirmReset = () => {
    onResetData();
    setResetModalOpen(false);
    showToast({
      message: 'Default Kerala Basin scenario restored.',
      tone: 'info',
    });
  };

  const handleDockKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const count = NAV_ITEMS.length;
    const focusedIdx = navButtonRefs.current.findIndex(
      (btn) => btn === document.activeElement,
    );
    const currentIdx = focusedIdx >= 0 ? focusedIdx : activeIndex;

    let targetIdx: number | null = null;
    if (event.key === 'ArrowRight') {
      targetIdx = (currentIdx + 1) % count;
    } else if (event.key === 'ArrowLeft') {
      targetIdx = (currentIdx - 1 + count) % count;
    } else if (event.key === 'Home') {
      targetIdx = 0;
    } else if (event.key === 'End') {
      targetIdx = count - 1;
    }

    if (targetIdx !== null) {
      event.preventDefault();
      const targetItem = NAV_ITEMS[targetIdx];
      onSelectView(targetItem.id);
      navButtonRefs.current[targetIdx]?.focus();
    }
  };

  return (
    <div className="rf-app-shell rf-orbital-backdrop min-h-screen text-[var(--text-primary)] flex flex-col">
      {/* Keyboard skip link */}
      <a
        href="#rf-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[80] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-sky-500 focus:text-slate-950 focus:text-xs focus:font-semibold focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Top Command Bar */}
      <header className="sticky top-0 z-30 h-14 sm:h-16 rf-glass border-x-0 border-t-0 rounded-none px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onSelectView('dashboard')}
            className="flex items-center gap-2.5 min-w-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            aria-label="ReliefFlow AI overview"
          >
            <span className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-400/35 flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4 text-sky-400" aria-hidden="true" />
            </span>
            <span className="font-display font-bold text-[15px] sm:text-[17px] tracking-tight text-slate-50 whitespace-nowrap shrink-0">
              ReliefFlow AI
            </span>
          </button>

          <span className="hidden sm:inline text-xs text-slate-400 shrink-0" aria-hidden="true">
            /
          </span>

          <div className="hidden sm:block min-w-0">
            <h1 className="font-display text-sm sm:text-[15px] font-semibold tracking-tight text-slate-100 truncate">
              {currentItem.label}
            </h1>
            <p className="hidden md:block text-[11px] text-slate-400 truncate leading-tight">
              {currentItem.description}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setResetModalOpen(true)}
            aria-label="Reset sample data"
            title="Reset sample data"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium text-slate-200 bg-slate-800/60 border border-slate-700/60 hover:bg-slate-800 hover:text-white transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Reset</span>
          </button>
          {headerAction}
          {accountSlot}
        </div>
      </header>

      {/* Main Content Viewport */}
      <main
        id="rf-main-content"
        className={`flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-6 transition-[padding] duration-200 ${
          dockHidden ? 'pb-16' : 'pb-24 sm:pb-28'
        }`}
      >
        <div key={activeView} className="rf-view-enter">
          {children}
        </div>
      </main>

      {/* Floating Bottom Command Dock */}
      <div
        data-shell-dock="true"
        className={`fixed bottom-2 sm:bottom-5 left-1/2 -translate-x-1/2 z-40 flex flex-col items-center w-[min(96vw,780px)] pointer-events-none transition-transform duration-200 ease-[var(--ease-settle)] ${
          dockHidden ? 'lg:translate-y-[68px]' : 'translate-y-0'
        }`}
      >
        {/* Desktop Dock Collapse / Show Handle */}
        <button
          type="button"
          onClick={() => setDockHidden((prev) => !prev)}
          aria-expanded={!dockHidden}
          aria-controls="rf-command-dock-nav"
          className="hidden lg:inline-flex pointer-events-auto items-center gap-1 px-3 py-1 mb-1 rounded-t-lg rounded-b-sm text-[11px] font-medium text-slate-300 hover:text-slate-50 bg-[#091322]/90 border border-slate-700/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          {dockHidden ? (
            <>
              <ChevronUp className="w-3 h-3" aria-hidden="true" />
              Show Dock
            </>
          ) : (
            <>
              <ChevronDown className="w-3 h-3" aria-hidden="true" />
              Hide Dock
            </>
          )}
        </button>

        <nav
          id="rf-command-dock-nav"
          aria-label="Primary workspace navigation"
          onKeyDown={handleDockKeyDown}
          className={`pointer-events-auto w-full rf-dock-surface border border-slate-400/20 rounded-2xl p-1 sm:p-1.5 transition-opacity duration-200 ease-[var(--ease-settle)] ${
            dockHidden ? 'lg:opacity-0 lg:pointer-events-none lg:invisible' : 'opacity-100'
          }`}
        >
          <div className="relative grid grid-cols-6 items-stretch">
            {/* Compositor-only sliding active indicator */}
            <div
              aria-hidden="true"
              className="absolute top-0 bottom-0 left-0 rounded-xl bg-sky-500/16 border border-sky-400/35 shadow-[inset_0_1px_0_rgba(186,230,253,0.18)] transition-transform duration-200 ease-[var(--ease-settle)] pointer-events-none"
              style={{
                width: `${100 / NAV_ITEMS.length}%`,
                transform: `translateX(${activeIndex * 100}%)`,
              }}
            />

            {NAV_ITEMS.map((item, idx) => {
              const Icon = item.icon;
              const active = item.id === activeView;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    navButtonRefs.current[idx] = el;
                  }}
                  type="button"
                  onClick={() => onSelectView(item.id)}
                  aria-current={active ? 'page' : undefined}
                  aria-label={
                    item.id === 'emergencies' && criticalCount > 0
                      ? `${item.label} (${criticalCount} critical)`
                      : item.label
                  }
                  title={item.label}
                  className={`relative z-10 min-h-[48px] sm:min-h-[44px] px-1 sm:px-2.5 py-1.5 rounded-xl flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-2 transition-colors active:scale-[0.97] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-1 focus-visible:ring-offset-[#091322] ${
                    active
                      ? 'text-sky-100'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      active ? 'text-sky-300' : 'text-slate-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline text-xs font-medium leading-none truncate">
                    {item.label}
                  </span>
                  <span className="sm:hidden text-[10px] font-medium leading-none truncate max-w-full">
                    {item.mobileLabel}
                  </span>
                  {item.id === 'emergencies' && criticalCount > 0 && (
                    <span
                      className="hidden sm:inline font-mono text-[11px] font-semibold tabular-nums text-red-400 leading-none"
                      aria-hidden="true"
                    >
                      {criticalCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Reset Sample Data Confirmation Modal (uses focus-trapped ModalShell) */}
      <ModalShell
        open={resetModalOpen}
        onClose={closeResetModal}
        size="sm"
        title="Restore Default Scenario?"
        subtitle="Local browser changes to emergencies, inventory adjustments, and dispatch history will be replaced with the default Kerala Basin sample dataset."
        footer={
          <>
            <button
              type="button"
              onClick={closeResetModal}
              className="min-h-[40px] px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmReset}
              className="min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold bg-red-600 text-white hover:bg-red-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
            >
              Restore Sample Data
            </button>
          </>
        }
      >
        <p className="text-xs text-slate-300 leading-relaxed">
          Use this only if you want to clear your current browser session and start again with the
          initial 9 emergency zones, 3 relief hubs, and starting supply stock.
        </p>
      </ModalShell>
    </div>
  );
}
