import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  PackagePlus,
  Search,
  Send,
} from 'lucide-react';
import { RESOURCE_KEYS, RESOURCE_META } from '../types';
import type {
  AllocationResult,
  DispatchBatch,
  ResourceInventory,
  ResourceKey,
} from '../types';
import { formatNumber, formatPct, formatTimestamp } from '../utils/format';
import { EmptyState, GlassPanel, ModalShell, ThresholdBar, useToast } from './ui';

interface InventoryViewProps {
  inventory: ResourceInventory;
  allocation: AllocationResult;
  dispatchHistory: DispatchBatch[];
  onAdjustInventory: (key: ResourceKey, newAvailable: number) => void;
  onCommitAllocation: (note: string) => void;
  onNavigateToAllocation?: () => void;
}

const RESTOCK_PRESETS: Record<ResourceKey, number[]> = {
  food: [1000, 2500, 5000],
  water: [10000, 25000, 50000],
  medicine: [200, 500, 1000],
  rescue: [50, 100, 200],
};

function escapeCsv(value: string | number): string {
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function InventoryView({
  inventory,
  allocation,
  dispatchHistory,
  onAdjustInventory,
  onCommitAllocation,
  onNavigateToAllocation,
}: InventoryViewProps) {
  const { showToast } = useToast();

  const [draftValues, setDraftValues] = useState<Partial<Record<ResourceKey, string>>>({});
  const [dispatchNote, setDispatchNote] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [historySearch, setHistorySearch] = useState('');
  const [historyResourceFilter, setHistoryResourceFilter] = useState<'all' | ResourceKey>('all');

  // Mirror exact pending commit values from App.tsx / allocator output (never recalculate)
  const pendingDeductions = useMemo(
    () =>
      RESOURCE_KEYS.map((key) => {
        const totals = allocation.summary.resourceTotals[key];
        const currentAvailable = inventory[key].available;
        const deducted = Math.min(currentAvailable, totals.totalAllocated);
        const resultingStock = Math.max(0, currentAvailable - deducted);
        const minReserve = inventory[key].minReserve;
        return {
          key,
          label: RESOURCE_META[key].label,
          shortLabel: RESOURCE_META[key].shortLabel,
          unit: RESOURCE_META[key].unit,
          currentAvailable,
          deducted,
          resultingStock,
          minReserve,
          belowReserveAfter: resultingStock < minReserve,
          alreadyBelowReserve: currentAvailable < minReserve,
        };
      }),
    [allocation, inventory],
  );

  const totalToDispatch = pendingDeductions.reduce((sum, row) => sum + row.deducted, 0);

  const zonesToServe = useMemo(
    () =>
      allocation.allocations.filter((a) =>
        RESOURCE_KEYS.some((k) => a.allocated[k] > 0),
      ).length,
    [allocation.allocations],
  );

  const pendingReserveWarnings = pendingDeductions.filter((row) => row.belowReserveAfter);

  const effectiveNote =
    dispatchNote.trim() ||
    `Allocated to ${allocation.allocations.length} affected zones under ${allocation.algorithmVersion}.`;

  const currentBreachKeys = RESOURCE_KEYS.filter(
    (k) => inventory[k].available < inventory[k].minReserve,
  );

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return dispatchHistory.filter((batch) => {
      if (historyResourceFilter !== 'all' && batch.totals[historyResourceFilter] <= 0) {
        return false;
      }
      if (!q) return true;
      return (
        batch.id.toLowerCase().includes(q) ||
        batch.note.toLowerCase().includes(q)
      );
    });
  }, [dispatchHistory, historySearch, historyResourceFilter]);

  const handleSaveDraft = (key: ResourceKey) => {
    const raw = draftValues[key];
    if (raw === undefined) return;
    const parsed = Math.max(0, Math.round(Number(raw) || 0));
    onAdjustInventory(key, parsed);
    setDraftValues((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    const belowReserve = parsed < inventory[key].minReserve;
    showToast({
      message: belowReserve
        ? `${RESOURCE_META[key].shortLabel} updated to ${formatNumber(parsed)} ${RESOURCE_META[key].unit} (below minimum reserve).`
        : `${RESOURCE_META[key].shortLabel} updated to ${formatNumber(parsed)} ${RESOURCE_META[key].unit}.`,
      tone: belowReserve ? 'warning' : 'success',
    });
  };

  const handleQuickRestock = (key: ResourceKey, amount: number) => {
    const nextVal = inventory[key].available + amount;
    onAdjustInventory(key, nextVal);
    showToast({
      message: `Added +${formatNumber(amount)} ${RESOURCE_META[key].unit} to ${RESOURCE_META[key].shortLabel}.`,
      tone: 'success',
    });
  };

  const handleConfirmCommit = () => {
    if (totalToDispatch <= 0 || !allocation.summary.invariantsValid) return;
    onCommitAllocation(effectiveNote);
    setDispatchNote('');
    setConfirmOpen(false);
    showToast({
      message: `Dispatch committed for ${zonesToServe} ${zonesToServe === 1 ? 'zone' : 'zones'}. Inventory quantities updated.`,
      tone: 'success',
    });
  };

  const handleExportHistoryCsv = () => {
    if (filteredHistory.length === 0) return;
    const headers = [
      'Batch ID',
      'Timestamp',
      'Locations Served',
      'Notes',
      'Food Allocated',
      'Water Allocated',
      'Medicines Allocated',
      'Rescue Allocated',
    ];
    const rows = filteredHistory.map((batch) => [
      batch.id,
      batch.timestamp,
      batch.locationsServed,
      batch.note,
      batch.totals.food,
      batch.totals.water,
      batch.totals.medicine,
      batch.totals.rescue,
    ]);
    const csv = [
      headers.map(escapeCsv).join(','),
      ...rows.map((r) => r.map(escapeCsv).join(',')),
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `reliefflow-dispatch-history-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast({
      message: `Exported ${filteredHistory.length} dispatch ${filteredHistory.length === 1 ? 'batch' : 'batches'} to CSV.`,
      tone: 'info',
    });
  };

  return (
    <div className="space-y-6">
      {/* Supply Vault Dispatch Command Bar */}
      <GlassPanel
        as="section"
        variant="elevated"
        padding="md"
        aria-label="Supply vault dispatch controls"
        className="space-y-4"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-medium text-sky-300/90">
              Supply Vault & Dispatch Control
            </p>
            <h2 className="font-display text-base sm:text-lg font-semibold text-slate-50">
              Apply Planned Allocation to Live Inventory
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed tabular-nums">
              {totalToDispatch > 0
                ? `Pending dispatch serves ${zonesToServe} ${zonesToServe === 1 ? 'zone' : 'zones'} under ${allocation.algorithmVersion}. Review exact deductions before committing.`
                : 'No pending allocation deductions are currently queued.'}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <input
              type="text"
              value={dispatchNote}
              onChange={(e) => setDispatchNote(e.target.value)}
              placeholder="Dispatch note (optional)"
              aria-label="Dispatch batch note"
              className="h-10 px-3 rounded-lg bg-[#060d19]/90 border border-slate-700/70 text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400 sm:w-64"
            />
            <button
              type="button"
              disabled={totalToDispatch <= 0 || !allocation.summary.invariantsValid}
              onClick={() => setConfirmOpen(true)}
              className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-sky-500 text-slate-950 font-medium text-sm hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              Review & Commit Dispatch
            </button>
          </div>
        </div>

        {/* Live Reserve Summary Bar */}
        <div className="pt-3 border-t border-[var(--border-subtle)] flex items-start gap-2.5 text-xs">
          {currentBreachKeys.length > 0 ? (
            <>
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
              <p className="text-red-200 leading-relaxed tabular-nums">
                <span className="font-semibold">Below minimum reserve now:</span>{' '}
                {currentBreachKeys
                  .map(
                    (k) =>
                      `${RESOURCE_META[k].shortLabel} (${formatNumber(inventory[k].available)} / ${formatNumber(inventory[k].minReserve)} ${RESOURCE_META[k].unit})`,
                  )
                  .join(' · ')}
              </p>
            </>
          ) : pendingReserveWarnings.length > 0 ? (
            <>
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
              <p className="text-amber-200 leading-relaxed tabular-nums">
                <span className="font-semibold">Post-dispatch reserve warning:</span>{' '}
                {pendingReserveWarnings
                  .map(
                    (r) =>
                      `${r.shortLabel} (${formatNumber(r.resultingStock)} / ${formatNumber(r.minReserve)} ${r.unit} left)`,
                  )
                  .join(' · ')}
              </p>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" aria-hidden="true" />
              <p className="text-slate-300">
                All four resource categories are above their minimum reserve threshold.
              </p>
            </>
          )}
        </div>
      </GlassPanel>

      {/* Supply Vault Resource Panels */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {pendingDeductions.map((row) => {
          const meta = RESOURCE_META[row.key];
          const item = inventory[row.key];
          const totals = allocation.summary.resourceTotals[row.key];
          const draft = draftValues[row.key] ?? String(item.available);
          const draftNum = Number(draft);
          const isDirty = draftValues[row.key] !== undefined && Number.isFinite(draftNum) && Math.round(draftNum) !== item.available;
          const draftBelowReserve = isDirty && draftNum >= 0 && Math.round(draftNum) < item.minReserve;
          const draftBelowPlanned = isDirty && draftNum >= 0 && Math.round(draftNum) < totals.totalAllocated;

          const scaleRef = Math.max(1, item.available, item.minReserve);
          const availablePct = (item.available / scaleRef) * 100;
          const remainingPct = (row.resultingStock / scaleRef) * 100;
          const thresholdPct = (item.minReserve / scaleRef) * 100;

          const statusInfo = row.alreadyBelowReserve
            ? {
                label: 'Below Reserve Now',
                className: 'text-red-300',
                barColor: '#f87171',
                Icon: AlertTriangle,
              }
            : row.belowReserveAfter
              ? {
                  label: 'Projected Below Reserve',
                  className: 'text-amber-300',
                  barColor: '#fbbf24',
                  Icon: AlertTriangle,
                }
              : {
                  label: 'Above Reserve',
                  className: 'text-emerald-300',
                  barColor: meta.color,
                  Icon: CheckCircle2,
                };
          const StatusIcon = statusInfo.Icon;

          return (
            <GlassPanel
              key={row.key}
              as="article"
              variant="glass"
              padding="md"
              className={`space-y-4 transition-colors ${
                row.alreadyBelowReserve
                  ? '!border-red-400/50'
                  : row.belowReserveAfter
                    ? '!border-amber-400/45'
                    : 'hover:border-slate-500/45'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-50">
                    {meta.label}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                    Minimum reserve threshold: {formatNumber(item.minReserve)} {meta.unit}
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${statusInfo.className}`}
                >
                  <StatusIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  {statusInfo.label}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                <div className="rounded-lg bg-[#060d19]/80 border border-slate-800/80 p-3">
                  <p className="text-[11px] text-slate-400">Available</p>
                  <p className="font-mono text-base sm:text-lg font-semibold text-slate-50 tabular-nums mt-0.5">
                    {formatNumber(item.available)}
                  </p>
                </div>
                <div className="rounded-lg bg-[#060d19]/80 border border-slate-800/80 p-3">
                  <p className="text-[11px] text-slate-400">Distributed</p>
                  <p className="font-mono text-base sm:text-lg font-semibold text-emerald-400 tabular-nums mt-0.5">
                    {formatNumber(item.distributed)}
                  </p>
                </div>
                <div className="rounded-lg bg-[#060d19]/80 border border-slate-800/80 p-3">
                  <p className="text-[11px] text-slate-400">Planned Out</p>
                  <p className="font-mono text-base sm:text-lg font-semibold text-sky-400 tabular-nums mt-0.5">
                    {formatNumber(row.deducted)}
                  </p>
                </div>
                <div className="rounded-lg bg-[#060d19]/80 border border-slate-800/80 p-3">
                  <p className="text-[11px] text-slate-400">Post-Dispatch</p>
                  <p
                    className={`font-mono text-base sm:text-lg font-semibold tabular-nums mt-0.5 ${
                      row.belowReserveAfter ? 'text-amber-300' : 'text-slate-200'
                    }`}
                  >
                    {formatNumber(row.resultingStock)}
                  </p>
                </div>
              </div>

              {/* ThresholdBar showing post-dispatch stock vs available stock & min-reserve marker */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 tabular-nums">
                  <span>Post-dispatch stock (amber tick = min reserve)</span>
                  <span className="font-mono text-slate-200">
                    {formatPct(totals.coveragePct)} demand met
                  </span>
                </div>
                <ThresholdBar
                  valuePct={remainingPct}
                  secondaryPct={availablePct}
                  thresholdPct={thresholdPct}
                  color={statusInfo.barColor}
                  ariaLabel={`${meta.label} post-dispatch stock versus minimum reserve`}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 tabular-nums">
                  <span>
                    Planned: {formatNumber(row.deducted)} / {formatNumber(totals.totalRequested)}{' '}
                    {meta.unit}
                  </span>
                  {totals.totalShortfall > 0 ? (
                    <span className="text-amber-300">
                      Shortfall: {formatNumber(totals.totalShortfall)} {meta.unit}
                    </span>
                  ) : (
                    <span className="text-emerald-300">Full demand covered</span>
                  )}
                </div>
              </div>

              {/* Stock Adjustments */}
              <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-400 mr-1">Quick restock:</span>
                  {RESTOCK_PRESETS[row.key].map((amount) => (
                    <button
                      key={amount}
                      type="button"
                      onClick={() => handleQuickRestock(row.key, amount)}
                      className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-mono text-sky-300 bg-sky-500/10 border border-sky-400/25 hover:bg-sky-500/20 transition-colors tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      <PackagePlus className="w-3 h-3" aria-hidden="true" />+{formatNumber(amount)}
                    </button>
                  ))}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <label className="sr-only" htmlFor={`stock-${row.key}`}>
                      Set exact available stock for {meta.label}
                    </label>
                    <input
                      id={`stock-${row.key}`}
                      type="number"
                      min={0}
                      value={draft}
                      onChange={(e) =>
                        setDraftValues((prev) => ({ ...prev, [row.key]: e.target.value }))
                      }
                      className="flex-1 h-9 px-3 rounded-lg bg-[#060d19]/90 border border-slate-700/70 font-mono text-sm text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-400"
                    />
                    <button
                      type="button"
                      disabled={!isDirty}
                      onClick={() => handleSaveDraft(row.key)}
                      className="h-9 px-3.5 rounded-lg text-xs font-medium bg-slate-800 border border-slate-700/60 text-slate-100 hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      Set Stock
                    </button>
                  </div>
                  {(draftBelowReserve || draftBelowPlanned) && (
                    <p className="text-xs text-amber-300 tabular-nums">
                      {draftBelowReserve
                        ? `Warning: ${formatNumber(Math.round(draftNum))} is below minimum reserve (${formatNumber(item.minReserve)}).`
                        : `Note: ${formatNumber(Math.round(draftNum))} is below current requested allocation (${formatNumber(totals.totalAllocated)}).`}
                    </p>
                  )}
                </div>
              </div>
            </GlassPanel>
          );
        })}
      </section>

      {/* Dispatch History */}
      <GlassPanel as="section" variant="glass" padding="none" className="overflow-hidden">
        <div className="p-5 pb-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-50">
              Dispatch History
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              {dispatchHistory.length === 0
                ? 'Committed allocation batches deducted from live inventory appear here.'
                : `Showing ${filteredHistory.length} of ${dispatchHistory.length} committed ${dispatchHistory.length === 1 ? 'batch' : 'batches'}`}
            </p>
          </div>

          {dispatchHistory.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 sm:flex-initial min-w-[200px]">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search batch ID or note..."
                  aria-label="Search dispatch history"
                  className="w-full h-9 pl-8 pr-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </div>

              <select
                value={historyResourceFilter}
                onChange={(e) =>
                  setHistoryResourceFilter(e.target.value as 'all' | ResourceKey)
                }
                aria-label="Filter dispatch history by resource"
                className="h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <option value="all">All resources</option>
                {RESOURCE_KEYS.map((key) => (
                  <option key={key} value={key}>
                    Includes {RESOURCE_META[key].shortLabel}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={filteredHistory.length === 0}
                onClick={handleExportHistoryCsv}
                className="h-9 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium bg-slate-800 border border-slate-700/60 text-slate-100 hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Export CSV
              </button>
            </div>
          )}
        </div>

        {dispatchHistory.length === 0 ? (
          <div className="px-5 pb-6">
            <EmptyState
              title="No dispatches committed yet"
              description="Review the planned deterministic allocation, then use Review & Commit Dispatch above to deduct stock and record your first verified batch."
              className="border-0 bg-[var(--bg-canvas)]/50"
              action={
                onNavigateToAllocation ? (
                  <button
                    type="button"
                    onClick={onNavigateToAllocation}
                    className="min-h-[38px] px-4 py-2 rounded-lg text-xs font-medium bg-slate-800 border border-slate-700/70 text-slate-100 hover:bg-slate-700 transition-colors"
                  >
                    Review Allocation Plan
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : filteredHistory.length === 0 ? (
          <div className="px-5 pb-6">
            <EmptyState
              title="No dispatch batches match your filter"
              description="Clear the search text or change the resource filter to view other committed batches."
              className="border-0 bg-[var(--bg-canvas)]/50"
              action={
                <button
                  type="button"
                  onClick={() => {
                    setHistorySearch('');
                    setHistoryResourceFilter('all');
                  }}
                  className="min-h-[38px] px-4 py-2 rounded-lg text-xs font-medium bg-slate-800 border border-slate-700/70 text-slate-100 hover:bg-slate-700 transition-colors"
                >
                  Clear Filters
                </button>
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-y border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/70 text-slate-400">
                  <th className="py-2.5 pl-5 pr-3 font-medium whitespace-nowrap">Batch ID</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Timestamp</th>
                  <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Zones</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Notes</th>
                  <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Food</th>
                  <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Water</th>
                  <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">
                    Medicines
                  </th>
                  <th className="py-2.5 pl-3 pr-5 font-medium text-right whitespace-nowrap">
                    Rescue
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredHistory.map((batch) => (
                  <tr key={batch.id} className="hover:bg-slate-800/35 transition-colors">
                    <td className="py-3 pl-5 pr-3 font-mono text-sky-300 whitespace-nowrap">
                      {batch.id}
                    </td>
                    <td className="py-3 px-3 text-slate-400 whitespace-nowrap tabular-nums">
                      {formatTimestamp(batch.timestamp)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                      {batch.locationsServed}
                    </td>
                    <td className="py-3 px-3 text-slate-200 max-w-xs truncate">
                      {batch.note}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                      {formatNumber(batch.totals.food)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                      {formatNumber(batch.totals.water)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                      {formatNumber(batch.totals.medicine)}
                    </td>
                    <td className="py-3 pl-3 pr-5 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                      {formatNumber(batch.totals.rescue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassPanel>

      {/* Pre-Commit Dispatch Confirmation Modal */}
      <ModalShell
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        size="lg"
        title="Confirm Dispatch Commit"
        subtitle="Review the exact stock deductions from the current deterministic allocation before updating inventory."
        footer={
          <>
            <button
              type="button"
              onClick={() => setConfirmOpen(false)}
              className="min-h-[40px] px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmCommit}
              className="min-h-[40px] inline-flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              Confirm & Commit Dispatch
            </button>
          </>
        }
      >
        <div className="space-y-5">
          {/* Dispatch Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-4 text-xs">
            <div>
              <p className="text-slate-400">Zones to be served</p>
              <p className="font-mono text-xl font-semibold text-slate-50 tabular-nums mt-0.5">
                {zonesToServe}
              </p>
              <p className="text-slate-400 mt-0.5 tabular-nums">
                Engine: {allocation.algorithmVersion}
              </p>
            </div>
            <div>
              <p className="text-slate-400">Batch note</p>
              <p className="text-slate-200 mt-1 leading-relaxed break-words">{effectiveNote}</p>
            </div>
          </div>

          {/* Reserve Warnings */}
          {pendingReserveWarnings.length > 0 && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg bg-amber-500/10 border border-amber-500/40 p-3.5 text-xs text-amber-200"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold text-amber-200">
                  Minimum reserve warning ({pendingReserveWarnings.length}{' '}
                  {pendingReserveWarnings.length === 1 ? 'resource' : 'resources'})
                </p>
                <p className="leading-relaxed tabular-nums">
                  After this dispatch,{' '}
                  {pendingReserveWarnings
                    .map(
                      (r) =>
                        `${r.shortLabel} will drop to ${formatNumber(r.resultingStock)} ${r.unit} (reserve: ${formatNumber(r.minReserve)})`,
                    )
                    .join(' · ')}
                  .
                </p>
              </div>
            </div>
          )}

          {/* Exact Deduction Preview Table */}
          <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-slate-400">
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Resource</th>
                  <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">
                    Current Stock
                  </th>
                  <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">
                    Deduction
                  </th>
                  <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">
                    After Dispatch
                  </th>
                  <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">
                    Min Reserve
                  </th>
                  <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {pendingDeductions.map((row) => (
                  <tr key={row.key}>
                    <td className="py-2.5 px-3 text-slate-100 whitespace-nowrap">
                      {row.shortLabel}{' '}
                      <span className="text-slate-400">({row.unit})</span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      {formatNumber(row.currentAvailable)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                        row.deducted > 0 ? 'text-sky-300 font-medium' : 'text-slate-400'
                      }`}
                    >
                      {row.deducted > 0 ? `-${formatNumber(row.deducted)}` : '0'}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                        row.belowReserveAfter ? 'text-amber-300 font-medium' : 'text-slate-100'
                      }`}
                    >
                      {formatNumber(row.resultingStock)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {formatNumber(row.minReserve)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      {row.deducted === 0 ? (
                        <span className="text-slate-400">No deduction</span>
                      ) : row.belowReserveAfter ? (
                        <span className="text-amber-300 font-medium">Below reserve</span>
                      ) : (
                        <span className="text-emerald-300 font-medium">Adequate</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </ModalShell>
    </div>
  );
}
