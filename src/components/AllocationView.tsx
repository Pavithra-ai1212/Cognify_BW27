import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  GitCompareArrows,
  MapPin,
  Printer,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { RESOURCE_KEYS, RESOURCE_META, SEVERITY_ORDER } from '../types';
import type { AllocationResult, Severity } from '../types';
import { SEVERITY_STYLES, formatNumber, formatPct, formatTimestamp } from '../utils/format';
import { SeverityLabel } from './SeverityLabel';
import { EmptyState, GlassPanel, ThresholdBar, useToast } from './ui';

interface AllocationViewProps {
  allocation: AllocationResult;
  onOpenOnMap: (locationId: string) => void;
  onNavigateToInventory: () => void;
  onNavigateToSimulation?: () => void;
}

type SortOption = 'rank' | 'coverage' | 'population' | 'distance';

function escapeCsv(value: string | number): string {
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function AllocationView({
  allocation,
  onOpenOnMap,
  onNavigateToInventory,
  onNavigateToSimulation,
}: AllocationViewProps) {
  const { showToast } = useToast();

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>(() => {
    const firstId = allocation.allocations[0]?.locationId;
    return firstId ? { [firstId]: true } : {};
  });
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'All' | Severity>('All');
  const [sortBy, setSortBy] = useState<SortOption>('rank');

  const priorityData = useMemo(
    () =>
      allocation.allocations.map((a) => ({
        name: a.locationName.split(' ').slice(0, 2).join(' '),
        fullName: a.locationName,
        score: a.breakdown.priorityScore,
        severity: a.severity,
        color: SEVERITY_STYLES[a.severity].color,
      })),
    [allocation.allocations],
  );

  const filteredAllocations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allocation.allocations
      .filter((item) => {
        if (severityFilter !== 'All' && item.severity !== severityFilter) return false;
        if (!q) return true;
        return (
          item.locationName.toLowerCase().includes(q) ||
          item.region.toLowerCase().includes(q) ||
          item.breakdown.nearestCenterName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sortBy === 'coverage') {
          return a.overallFulfillmentPct - b.overallFulfillmentPct;
        }
        if (sortBy === 'population') {
          return b.population - a.population;
        }
        if (sortBy === 'distance') {
          return a.breakdown.distanceKm - b.breakdown.distanceKm;
        }
        return a.breakdown.priorityRank - b.breakdown.priorityRank;
      });
  }, [allocation.allocations, search, severityFilter, sortBy]);

  const toggleRow = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleExpandAll = () => {
    const next: Record<string, boolean> = {};
    for (const item of filteredAllocations) {
      next[item.locationId] = true;
    }
    setExpandedIds(next);
  };

  const handleCollapseAll = () => {
    setExpandedIds({});
  };

  const handleExportCsv = () => {
    if (allocation.allocations.length === 0) return;
    const headers = [
      'Rank',
      'Location',
      'Region',
      'Severity',
      'Population',
      'Priority Score',
      'Nearest Hub',
      'Distance (km)',
      'Food Allocated',
      'Food Requested',
      'Water Allocated',
      'Water Requested',
      'Medicine Allocated',
      'Medicine Requested',
      'Rescue Allocated',
      'Rescue Requested',
      'Overall Fulfillment (%)',
      'Rationale',
    ];
    const rows = allocation.allocations.map((a) => [
      a.breakdown.priorityRank,
      a.locationName,
      a.region,
      a.severity,
      a.population,
      a.breakdown.priorityScore,
      a.breakdown.nearestCenterName,
      a.breakdown.distanceKm,
      a.allocated.food,
      a.requested.food,
      a.allocated.water,
      a.requested.water,
      a.allocated.medicine,
      a.requested.medicine,
      a.allocated.rescue,
      a.requested.rescue,
      a.overallFulfillmentPct,
      a.explanation,
    ]);

    const csv = [
      headers.map(escapeCsv).join(','),
      ...rows.map((r) => r.map(escapeCsv).join(',')),
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `reliefflow-allocation-plan-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast({
      message: `Exported allocation plan for ${allocation.allocations.length} zones to CSV.`,
      tone: 'info',
    });
  };

  const handlePrint = () => {
    if (allocation.allocations.length === 0) return;
    window.print();
  };

  const criticalFloorZonesCount = allocation.allocations.filter(
    (a) => a.usedCriticalFloor.length > 0,
  ).length;

  return (
    <>
      {/* Interactive Screen Workspace (hidden during print) */}
      <div className="space-y-6 rf-no-print">
        {/* Visual 2-Pass Pipeline & Conservation Verification */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <GlassPanel variant="elevated" padding="md" className="lg:col-span-2 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-sky-300/90">
                  Allocation Intelligence
                </p>
                <h2 className="font-display text-base sm:text-lg font-semibold text-slate-50 mt-0.5">
                  Deterministic 2-Pass Allocation Pipeline
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Pure mathematical engine ({allocation.algorithmVersion}) — decoupled from AI
                  text triage
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onNavigateToSimulation && (
                  <button
                    type="button"
                    onClick={onNavigateToSimulation}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 border border-slate-700/60 text-slate-100 hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  >
                    <GitCompareArrows className="w-3.5 h-3.5" aria-hidden="true" />
                    Test in Simulation
                  </button>
                )}
                <button
                  type="button"
                  disabled={allocation.allocations.length === 0}
                  onClick={handlePrint}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 border border-slate-700/60 text-slate-100 hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                  Print Brief
                </button>
                <button
                  type="button"
                  disabled={allocation.allocations.length === 0}
                  onClick={handleExportCsv}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 border border-slate-700/60 text-slate-100 hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={onNavigateToInventory}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
                >
                  Commit in Inventory
                </button>
              </div>
            </div>

            {/* Scoring Formula */}
            <div className="rounded-lg bg-[#060d19]/90 border border-slate-800/90 p-3.5 font-mono text-xs text-sky-300 overflow-x-auto whitespace-nowrap">
              PriorityScore = (SeverityWeight × 25) × (0.60 + 0.40 × PopNorm) × (0.75 + 0.25 ×
              Proximity)
            </div>

            {/* Visual Pass A -> Pass B -> Verified Output Pipeline */}
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_auto_1fr] items-stretch gap-3">
              <div className="rounded-lg bg-[#060d19]/85 border border-red-400/25 p-3.5 space-y-1.5">
                <p className="font-mono text-xs text-red-300">Pass A</p>
                <p className="text-xs font-semibold text-slate-100">
                  Critical Survival Floor
                </p>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Protects up to 55% of demand for Critical-tier zones before general pooling.
                </p>
                <p className="text-xs font-mono text-slate-200 tabular-nums pt-1">
                  {criticalFloorZonesCount} {criticalFloorZonesCount === 1 ? 'zone' : 'zones'} used
                  floor
                </p>
              </div>

              <div className="hidden md:flex items-center justify-center text-sky-400/70">
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </div>

              <div className="rounded-lg bg-[#060d19]/85 border border-sky-400/25 p-3.5 space-y-1.5">
                <p className="font-mono text-xs text-sky-300">Pass B</p>
                <p className="text-xs font-semibold text-slate-100">
                  Remaining Pool Allocation
                </p>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Weighted distribution with largest-remainder integer rounding capped at demand.
                </p>
                <p className="text-xs font-mono text-slate-200 tabular-nums pt-1">
                  {formatPct(allocation.summary.overallCoveragePct)} overall coverage
                </p>
              </div>

              <div className="hidden md:flex items-center justify-center text-sky-400/70">
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </div>

              <div className="rounded-lg bg-[#060d19]/85 border border-teal-400/25 p-3.5 space-y-1.5">
                <p
                  className={`font-mono text-xs ${
                    allocation.summary.invariantsValid ? 'text-emerald-300' : 'text-red-300'
                  }`}
                >
                  Weights
                </p>
                <p className="text-xs font-semibold text-slate-100">
                  Severity Multipliers
                </p>
                <p className="text-xs text-slate-400 leading-relaxed tabular-nums">
                  Critical 4.0 · High 2.6 · Medium 1.5 · Low 1.0
                </p>
                <p className="text-xs font-mono text-slate-200 tabular-nums pt-1">
                  {allocation.summary.fullyServedLocations} full ·{' '}
                  {allocation.summary.partiallyServedLocations} partial
                </p>
              </div>
            </div>
          </GlassPanel>

          {/* Stock Conservation Check Card */}
          <GlassPanel variant="glass" padding="md" className="flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck
                    className={`w-5 h-5 shrink-0 ${
                      allocation.summary.invariantsValid ? 'text-emerald-400' : 'text-red-400'
                    }`}
                    aria-hidden="true"
                  />
                  <h2 className="font-display text-base font-semibold text-slate-50">
                    Stock Conservation
                  </h2>
                </div>
                <span
                  className={`font-mono text-xs font-medium ${
                    allocation.summary.invariantsValid ? 'text-emerald-300' : 'text-red-300'
                  }`}
                >
                  {allocation.summary.invariantsValid ? 'Verified' : 'Check Needed'}
                </span>
              </div>

              <ul className="space-y-2 text-xs text-slate-300">
                {allocation.summary.invariantChecks.map((check, i) => (
                  <li key={i} className="flex items-start gap-2 leading-relaxed tabular-nums">
                    {allocation.summary.invariantsValid ? (
                      <CheckCircle2
                        className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertTriangle
                        className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}
                    <span>{check}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs text-slate-400 tabular-nums">
              <span>
                Full: <strong className="text-slate-100">{allocation.summary.fullyServedLocations}</strong>{' '}
                · Partial:{' '}
                <strong className="text-slate-100">{allocation.summary.partiallyServedLocations}</strong>
              </span>
              <span>
                Unserved:{' '}
                <strong className="text-slate-100">{allocation.summary.unservedLocations}</strong>
              </span>
            </div>
          </GlassPanel>
        </section>

        {/* Priority Score Ranking Chart */}
        <GlassPanel as="section" variant="glass" padding="md">
          <div className="mb-4">
            <h2 className="font-display text-base font-semibold text-slate-50">
              Calculated Priority Score Ranking
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Higher score determines earlier access to Critical floor and larger share of
              constrained inventory
            </p>
          </div>

          {priorityData.length === 0 ? (
            <EmptyState
              title="No locations to rank yet"
              description="Add affected locations in Emergencies to compute deterministic priority scores."
              className="border-0 bg-[var(--bg-canvas)]/50"
            />
          ) : (
            <div className="h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={priorityData} margin={{ top: 8, right: 12, left: -16, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e2d47" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    axisLine={{ stroke: '#1e2d47' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(148, 163, 184, 0.06)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const row = payload[0].payload as (typeof priorityData)[number];
                      return (
                        <div className="bg-[var(--bg-sidebar)] border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-100">
                          <p className="font-semibold">{row.fullName}</p>
                          <p className="text-slate-300 mt-0.5 tabular-nums">
                            {row.severity} · Priority Score{' '}
                            <span className="font-mono text-sky-300">{row.score.toFixed(2)}</span>
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="score" radius={[4, 4, 0, 0]} maxBarSize={42}>
                    {priorityData.map((entry) => (
                      <Cell key={entry.fullName} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </GlassPanel>

        {/* Expandable Allocation Table with Controls */}
        <GlassPanel as="section" variant="glass" padding="none" className="overflow-hidden">
          <div className="p-5 pb-4 flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-50">
                  Allocation Breakdown & Rationale
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Expand any row to inspect visual priority-score factors and per-resource
                  fulfillment bars
                </p>
              </div>
              {filteredAllocations.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExpandAll}
                    className="min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium bg-slate-800/80 border border-slate-700/60 text-slate-200 hover:bg-slate-700 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  >
                    Expand All
                  </button>
                  <button
                    type="button"
                    onClick={handleCollapseAll}
                    className="min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium bg-slate-800/80 border border-slate-700/60 text-slate-200 hover:bg-slate-700 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  >
                    Collapse All
                  </button>
                </div>
              )}
            </div>

            {allocation.allocations.length > 0 && (
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search location, region, or hub..."
                    aria-label="Search allocation table"
                    className="w-full h-9 pl-8 pr-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-400">
                    <span className="whitespace-nowrap">Severity</span>
                    <select
                      value={severityFilter}
                      onChange={(e) => setSeverityFilter(e.target.value as 'All' | Severity)}
                      className="h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
                    >
                      <option value="All">All tiers</option>
                      {SEVERITY_ORDER.map((sev) => (
                        <option key={sev} value={sev}>
                          {sev}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-400">
                    <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    <span className="whitespace-nowrap">Sort</span>
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as SortOption)}
                      className="h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
                    >
                      <option value="rank">Priority rank</option>
                      <option value="coverage">Coverage (lowest first)</option>
                      <option value="population">Affected population</option>
                      <option value="distance">Nearest hub distance</option>
                    </select>
                  </label>
                </div>
              </div>
            )}
          </div>

          {allocation.allocations.length === 0 ? (
            <div className="p-5 pt-0">
              <EmptyState
                title="No allocation plan generated"
                description="Add at least one emergency location to view the deterministic breakdown and rationale."
                className="border-0 bg-[var(--bg-canvas)]/50"
              />
            </div>
          ) : filteredAllocations.length === 0 ? (
            <div className="p-5 pt-0">
              <EmptyState
                title="No locations match your filters"
                description="Clear the search term or severity filter to view all allocated zones."
                className="border-0 bg-[var(--bg-canvas)]/50"
                action={
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setSeverityFilter('All');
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
                    <th className="py-2.5 pl-4 pr-2 w-8" />
                    <th className="py-2.5 px-2 font-medium whitespace-nowrap">Rank</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">Location</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">Severity</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Score</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Food</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Water</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">
                      Medicines
                    </th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">
                      Rescue
                    </th>
                    <th className="py-2.5 pl-3 pr-5 font-medium text-right whitespace-nowrap">
                      Coverage
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredAllocations.map((item) => (
                    <AllocationRow
                      key={item.locationId}
                      item={item}
                      expanded={Boolean(expandedIds[item.locationId])}
                      onToggle={() => toggleRow(item.locationId)}
                      onOpenOnMap={onOpenOnMap}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </GlassPanel>
      </div>

      {/* Dedicated Black-on-White Printable Allocation Brief */}
      <article className="hidden rf-print-brief space-y-5 text-slate-900">
        <div className="border-b-2 border-slate-900 pb-3 flex items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              ReliefFlow AI — Allocation Brief
            </h1>
            <p className="text-xs text-slate-600 mt-1">
              Deterministic Engine: {allocation.algorithmVersion} · Computed{' '}
              {formatTimestamp(allocation.computedAt)}
            </p>
          </div>
          <div className="text-right text-xs text-slate-700 tabular-nums">
            <p className="font-semibold">
              Overall Coverage: {formatPct(allocation.summary.overallCoveragePct)}
            </p>
            <p>
              Full: {allocation.summary.fullyServedLocations} · Partial:{' '}
              {allocation.summary.partiallyServedLocations} · Unserved:{' '}
              {allocation.summary.unservedLocations}
            </p>
          </div>
        </div>

        <section className="space-y-2">
          <h2 className="text-sm font-bold text-slate-900">Resource Totals Summary</h2>
          <table className="w-full text-left text-xs border-collapse border border-slate-300">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-slate-300 py-1.5 px-2.5">Resource</th>
                <th className="border border-slate-300 py-1.5 px-2.5 text-right">Starting Stock</th>
                <th className="border border-slate-300 py-1.5 px-2.5 text-right">Requested</th>
                <th className="border border-slate-300 py-1.5 px-2.5 text-right">Allocated</th>
                <th className="border border-slate-300 py-1.5 px-2.5 text-right">Shortfall</th>
                <th className="border border-slate-300 py-1.5 px-2.5 text-right">Remaining</th>
                <th className="border border-slate-300 py-1.5 px-2.5 text-right">Coverage</th>
              </tr>
            </thead>
            <tbody>
              {RESOURCE_KEYS.map((key) => {
                const t = allocation.summary.resourceTotals[key];
                return (
                  <tr key={key}>
                    <td className="border border-slate-300 py-1.5 px-2.5 font-medium">
                      {RESOURCE_META[key].label} ({RESOURCE_META[key].unit})
                    </td>
                    <td className="border border-slate-300 py-1.5 px-2.5 text-right font-mono tabular-nums">
                      {formatNumber(t.startingStock)}
                    </td>
                    <td className="border border-slate-300 py-1.5 px-2.5 text-right font-mono tabular-nums">
                      {formatNumber(t.totalRequested)}
                    </td>
                    <td className="border border-slate-300 py-1.5 px-2.5 text-right font-mono tabular-nums">
                      {formatNumber(t.totalAllocated)}
                    </td>
                    <td className="border border-slate-300 py-1.5 px-2.5 text-right font-mono tabular-nums">
                      {formatNumber(t.totalShortfall)}
                    </td>
                    <td className="border border-slate-300 py-1.5 px-2.5 text-right font-mono tabular-nums">
                      {formatNumber(t.remainingStock)}
                    </td>
                    <td className="border border-slate-300 py-1.5 px-2.5 text-right font-mono tabular-nums">
                      {formatPct(t.coveragePct)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-bold text-slate-900">Zone-by-Zone Dispatch Schedule</h2>
          <table className="w-full text-left text-[11px] border-collapse border border-slate-300">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-slate-300 py-1.5 px-2">Rank</th>
                <th className="border border-slate-300 py-1.5 px-2">Location / Nearest Hub</th>
                <th className="border border-slate-300 py-1.5 px-2">Severity</th>
                <th className="border border-slate-300 py-1.5 px-2 text-right">Pop.</th>
                <th className="border border-slate-300 py-1.5 px-2 text-right">Score</th>
                <th className="border border-slate-300 py-1.5 px-2 text-right">Food</th>
                <th className="border border-slate-300 py-1.5 px-2 text-right">Water</th>
                <th className="border border-slate-300 py-1.5 px-2 text-right">Med.</th>
                <th className="border border-slate-300 py-1.5 px-2 text-right">Rescue</th>
                <th className="border border-slate-300 py-1.5 px-2 text-right">Coverage</th>
              </tr>
            </thead>
            <tbody>
              {allocation.allocations.map((a) => (
                <tr key={a.locationId}>
                  <td className="border border-slate-300 py-1 px-2 font-mono tabular-nums">
                    #{a.breakdown.priorityRank}
                  </td>
                  <td className="border border-slate-300 py-1 px-2">
                    <span className="font-semibold">{a.locationName}</span> ({a.region}) ·{' '}
                    {a.breakdown.nearestCenterName} ({a.breakdown.distanceKm.toFixed(1)} km)
                  </td>
                  <td className="border border-slate-300 py-1 px-2">{a.severity}</td>
                  <td className="border border-slate-300 py-1 px-2 text-right font-mono tabular-nums">
                    {formatNumber(a.population)}
                  </td>
                  <td className="border border-slate-300 py-1 px-2 text-right font-mono tabular-nums">
                    {a.breakdown.priorityScore.toFixed(1)}
                  </td>
                  {RESOURCE_KEYS.map((k) => (
                    <td
                      key={k}
                      className="border border-slate-300 py-1 px-2 text-right font-mono tabular-nums"
                    >
                      {formatNumber(a.allocated[k])} / {formatNumber(a.requested[k])}
                    </td>
                  ))}
                  <td className="border border-slate-300 py-1 px-2 text-right font-mono tabular-nums">
                    {formatPct(a.overallFulfillmentPct)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="pt-2 border-t border-slate-300 flex items-center justify-between text-[11px] text-slate-600">
          <span>
            Stock Conservation Check:{' '}
            <strong>{allocation.summary.invariantsValid ? 'VALID' : 'CHECK NEEDED'}</strong>
          </span>
          <span>Prepared by: ________________________ &nbsp;&nbsp; Date: ______________</span>
        </section>
      </article>
    </>
  );
}

function AllocationRow({
  item,
  expanded,
  onToggle,
  onOpenOnMap,
}: {
  item: AllocationResult['allocations'][number];
  expanded: boolean;
  onToggle: () => void;
  onOpenOnMap: (id: string) => void;
}) {
  const severityPct = (item.breakdown.severityWeight / 4.0) * 100;
  const populationPct = item.breakdown.populationFactor * 100;
  const proximityPct = item.breakdown.proximityFactor * 100;

  return (
    <>
      <tr
        onClick={onToggle}
        className={`cursor-pointer transition-colors ${
          expanded ? 'bg-slate-800/45' : 'hover:bg-slate-800/30'
        }`}
      >
        <td className="py-3 pl-4 pr-2 text-slate-400">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            aria-expanded={expanded}
            aria-label={expanded ? `Collapse ${item.locationName}` : `Expand ${item.locationName}`}
            className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            {expanded ? (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </td>
        <td className="py-3 px-2 font-mono text-slate-300 tabular-nums whitespace-nowrap">
          #{item.breakdown.priorityRank}
        </td>
        <td className="py-3 px-3 min-w-[160px]">
          <p className="font-medium text-slate-100">{item.locationName}</p>
          <p className="text-slate-400 tabular-nums">
            {item.breakdown.nearestCenterName} · {item.breakdown.distanceKm.toFixed(1)} km
          </p>
        </td>
        <td className="py-3 px-3 whitespace-nowrap">
          <SeverityLabel severity={item.severity} />
        </td>
        <td className="py-3 px-3 text-right font-mono text-sky-300 tabular-nums whitespace-nowrap">
          {item.breakdown.priorityScore.toFixed(1)}
        </td>
        {RESOURCE_KEYS.map((k) => (
          <td key={k} className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
            <span className="text-slate-100">{formatNumber(item.allocated[k])}</span>
            <span className="block text-[11px] text-slate-400">
              / {formatNumber(item.requested[k])}
            </span>
          </td>
        ))}
        <td className="py-3 pl-3 pr-5 text-right font-mono tabular-nums whitespace-nowrap">
          <span
            className={
              item.overallFulfillmentPct >= 99.9
                ? 'text-emerald-300'
                : item.overallFulfillmentPct >= 55
                  ? 'text-sky-300'
                  : 'text-amber-300'
            }
          >
            {formatPct(item.overallFulfillmentPct)}
          </span>
        </td>
      </tr>

      {expanded && (
        <tr className="bg-[var(--bg-sidebar)]/85">
          <td colSpan={10} className="px-5 sm:px-6 py-5">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Column 1: Rationale & Per-Resource Fulfillment Bars */}
              <div className="lg:col-span-2 space-y-5">
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-100">Allocation Rationale</p>
                  <p className="text-xs text-slate-300 leading-relaxed">{item.explanation}</p>
                  <ul className="space-y-1 text-xs text-slate-400 list-disc pl-4">
                    {item.rationalePoints.map((pt, i) => (
                      <li key={i} className="leading-relaxed">
                        {pt}
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Per-Resource Fulfillment Progress Bars */}
                <div className="space-y-2.5 pt-3 border-t border-[var(--border-subtle)]">
                  <p className="text-xs font-semibold text-slate-100">
                    Per-Resource Fulfillment
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {RESOURCE_KEYS.map((key) => {
                      const pct = item.fulfillmentPct[key];
                      const floorUsed = item.usedCriticalFloor.includes(key);
                      const barColor =
                        pct >= 99.9 ? '#34d399' : pct >= 55 ? RESOURCE_META[key].color : '#fbbf24';
                      return (
                        <div key={key} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                            <span className="text-slate-200 font-medium">
                              {RESOURCE_META[key].shortLabel}
                              {floorUsed && (
                                <span className="text-red-300 font-normal"> · Floor used</span>
                              )}
                            </span>
                            <span className="font-mono text-slate-300">
                              {formatPct(pct)}
                            </span>
                          </div>
                          <ThresholdBar
                            size="sm"
                            valuePct={pct}
                            color={barColor}
                            ariaLabel={`${item.locationName} ${RESOURCE_META[key].label} fulfillment`}
                          />
                          <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                            {formatNumber(item.allocated[key])} /{' '}
                            {formatNumber(item.requested[key])} {RESOURCE_META[key].unit}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Column 2: Visual Priority-Score Factor Breakdown */}
              <div className="space-y-4">
                <div className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-4 space-y-3">
                  <p className="text-xs font-semibold text-slate-100">
                    Priority Score Factors ({item.breakdown.priorityScore.toFixed(1)})
                  </p>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="text-slate-300">Severity Weight</span>
                      <span className="font-mono text-slate-100">
                        {item.breakdown.severityWeight.toFixed(1)} / 4.0
                      </span>
                    </div>
                    <ThresholdBar
                      size="sm"
                      valuePct={severityPct}
                      color={SEVERITY_STYLES[item.severity].color}
                      ariaLabel={`${item.locationName} severity weight factor`}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="text-slate-300">Population Factor</span>
                      <span className="font-mono text-slate-100">
                        {item.breakdown.populationFactor.toFixed(3)}
                      </span>
                    </div>
                    <ThresholdBar
                      size="sm"
                      valuePct={populationPct}
                      color="#38bdf8"
                      ariaLabel={`${item.locationName} population factor`}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="text-slate-300">
                        Proximity ({item.breakdown.distanceKm.toFixed(1)} km)
                      </span>
                      <span className="font-mono text-slate-100">
                        {item.breakdown.proximityFactor.toFixed(3)}
                      </span>
                    </div>
                    <ThresholdBar
                      size="sm"
                      valuePct={proximityPct}
                      color="#2dd4bf"
                      ariaLabel={`${item.locationName} proximity factor`}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenOnMap(item.locationId);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
                >
                  <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                  Inspect route on Live Map
                </button>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
