import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  MapPin,
  ShieldCheck,
} from 'lucide-react';
import { RESOURCE_KEYS, RESOURCE_META, SEVERITY_ORDER } from '../types';
import type {
  AllocationResult,
  DispatchBatch,
  EmergencyLocation,
  NavView,
  ReliefCenter,
  ResourceInventory,
} from '../types';
import { SEVERITY_STYLES, formatCompact, formatNumber, formatPct } from '../utils/format';
import { SeverityLabel } from './SeverityLabel';
import { SpatialOverviewPanel } from './spatial/SpatialOverviewPanel';
import { EmptyState, GlassPanel, ThresholdBar, useToast } from './ui';

interface DashboardViewProps {
  locations: EmergencyLocation[];
  centers: ReliefCenter[];
  inventory: ResourceInventory;
  allocation: AllocationResult;
  dispatchHistory: DispatchBatch[];
  onNavigate: (view: NavView) => void;
  onSelectLocationForMap: (locationId: string) => void;
}

const CHART_SERIES_COLORS = {
  coverage: '#38bdf8',
  utilization: '#2dd4bf',
} as const;

export function DashboardView({
  locations,
  centers,
  inventory,
  allocation,
  dispatchHistory,
  onNavigate,
  onSelectLocationForMap,
}: DashboardViewProps) {
  const { showToast } = useToast();

  const totalPopulation = locations.reduce((sum, loc) => sum + loc.population, 0);
  const criticalCount = locations.filter((loc) => loc.severity === 'Critical').length;
  const highCount = locations.filter((loc) => loc.severity === 'High').length;
  const medLowCount = Math.max(0, locations.length - criticalCount - highCount);

  const totalAvailableUnits = RESOURCE_KEYS.reduce(
    (sum, k) => sum + inventory[k].available,
    0,
  );
  const totalDistributedUnits = RESOURCE_KEYS.reduce(
    (sum, k) => sum + inventory[k].distributed,
    0,
  );

  // Detect live and projected post-dispatch reserve breaches strictly from existing data
  const currentReserveBreaches = RESOURCE_KEYS.filter(
    (k) => inventory[k].available < inventory[k].minReserve,
  ).map((k) => ({
    key: k,
    label: RESOURCE_META[k].shortLabel,
    unit: RESOURCE_META[k].unit,
    current: inventory[k].available,
    minReserve: inventory[k].minReserve,
    deficit: inventory[k].minReserve - inventory[k].available,
  }));

  const projectedReserveBreaches = RESOURCE_KEYS.filter((k) => {
    const remaining = allocation.summary.resourceTotals[k].remainingStock;
    return (
      inventory[k].available >= inventory[k].minReserve &&
      remaining < inventory[k].minReserve
    );
  }).map((k) => ({
    key: k,
    label: RESOURCE_META[k].shortLabel,
    unit: RESOURCE_META[k].unit,
    projected: allocation.summary.resourceTotals[k].remainingStock,
    minReserve: inventory[k].minReserve,
    deficit: inventory[k].minReserve - allocation.summary.resourceTotals[k].remainingStock,
  }));

  const hasCurrentBreach = currentReserveBreaches.length > 0;
  const hasProjectedBreach = projectedReserveBreaches.length > 0;
  const hasAnyReserveAlert = hasCurrentBreach || hasProjectedBreach;

  // Normalized demand coverage chart data (percentage avoids liters dwarfing rescue units)
  const resourceChartData = RESOURCE_KEYS.map((key) => {
    const totals = allocation.summary.resourceTotals[key];
    return {
      key,
      name: RESOURCE_META[key].shortLabel,
      unit: RESOURCE_META[key].unit,
      coveragePct: totals.coveragePct,
      utilizationPct: totals.utilizationPct,
      requested: totals.totalRequested,
      allocated: totals.totalAllocated,
      available: totals.startingStock,
      shortfall: totals.totalShortfall,
    };
  });

  const severityChartData = SEVERITY_ORDER.map((severity) => ({
    name: severity,
    value: locations.filter((l) => l.severity === severity).length,
    color: SEVERITY_STYLES[severity].color,
  })).filter((entry) => entry.value > 0);

  const locationFulfillmentData = allocation.allocations.slice(0, 7).map((a) => ({
    name: a.locationName.split(' ').slice(0, 2).join(' '),
    fullName: a.locationName,
    fulfillment: a.overallFulfillmentPct,
    severity: a.severity,
    color: SEVERITY_STYLES[a.severity].color,
  }));

  const handleInspectInventoryAlert = () => {
    const count = currentReserveBreaches.length + projectedReserveBreaches.length;
    showToast({
      message: `Opened Inventory — ${count} resource ${count === 1 ? 'category is' : 'categories are'} below or approaching reserve threshold.`,
      tone: 'warning',
    });
    onNavigate('inventory');
  };

  return (
    <div className="space-y-6 lg:space-y-7">
      {/* Situation Summary & Reserve Alert Strip */}
      <GlassPanel
        as="section"
        variant="elevated"
        padding="md"
        aria-label="Situation summary and reserve status"
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <p className="text-xs font-medium text-sky-300/90">
              Current Operational Posture
            </p>
            <h2 className="font-display text-lg sm:text-xl font-semibold text-slate-50 leading-snug">
              {locations.length === 0
                ? 'No active emergency zones reported yet'
                : `${formatPct(allocation.summary.overallCoveragePct)} overall demand coverage across ${locations.length} active ${locations.length === 1 ? 'zone' : 'zones'}`}
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed tabular-nums">
              {locations.length === 0
                ? 'Add an affected location in Emergencies to compute priority rankings and supply distribution.'
                : `${allocation.summary.fullyServedLocations} fully served · ${allocation.summary.partiallyServedLocations} partially served · ${allocation.summary.unservedLocations} unserved · ${formatNumber(totalPopulation)} people affected`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {locations.length === 0 ? (
              <button
                type="button"
                onClick={() => onNavigate('emergencies')}
                className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
              >
                Report First Emergency
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('inventory')}
                  className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-medium bg-slate-900/75 border border-slate-700/70 text-slate-100 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  Open Inventory
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('allocation')}
                  className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
                >
                  Review Allocation Plan
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Reserve Alert Strip (explicitly paired icon + text, never hue-only) */}
        <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {hasAnyReserveAlert ? (
            <>
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    hasCurrentBreach ? 'text-red-400' : 'text-amber-400'
                  }`}
                  aria-hidden="true"
                />
                <div className="text-xs leading-relaxed text-slate-200 tabular-nums space-y-1 min-w-0">
                  {hasCurrentBreach && (
                    <p>
                      <span className="font-semibold text-red-300">
                        Below minimum reserve now:
                      </span>{' '}
                      {currentReserveBreaches
                        .map(
                          (b) =>
                            `${b.label} (${formatNumber(b.current)} / ${formatNumber(b.minReserve)} ${b.unit}, short ${formatNumber(b.deficit)})`,
                        )
                        .join(' · ')}
                    </p>
                  )}
                  {hasProjectedBreach && (
                    <p>
                      <span className="font-semibold text-amber-300">
                        Projected below reserve after dispatch:
                      </span>{' '}
                      {projectedReserveBreaches
                        .map(
                          (b) =>
                            `${b.label} (${formatNumber(b.projected)} / ${formatNumber(b.minReserve)} ${b.unit} left)`,
                        )
                        .join(' · ')}
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={handleInspectInventoryAlert}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300 hover:text-amber-200 underline underline-offset-2 whitespace-nowrap shrink-0 self-start sm:self-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
              >
                Restock in Inventory
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <CheckCircle2
                className="w-4 h-4 shrink-0 text-emerald-400"
                aria-hidden="true"
              />
              <span>
                All four resource categories remain above minimum reserve thresholds
                {locations.length > 0 ? ' after planned dispatch.' : '.'}
              </span>
            </div>
          )}
        </div>
      </GlassPanel>

      {/* Centerpiece: 3D Regional Relief Corridor Twin with 2D Fallback */}
      <SpatialOverviewPanel
        centers={centers}
        locations={locations}
        allocation={allocation}
        dispatchHistory={dispatchHistory}
        onNavigate={onNavigate}
        onSelectLocationForMap={onSelectLocationForMap}
      />

      {/* Interactive KPI Row */}
      <section
        aria-label="Key emergency indicators"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4"
      >
        <button
          type="button"
          onClick={() => onNavigate('emergencies')}
          className="group rf-glass hover:border-sky-400/50 hover:bg-[var(--bg-surface-hover)] rounded-xl p-5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">Affected Population</span>
            <ArrowUpRight
              className="w-3.5 h-3.5 text-slate-400 opacity-70 group-hover:opacity-100 group-hover:text-sky-300 transition-opacity shrink-0"
              aria-hidden="true"
            />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-50 tabular-nums">
            {formatNumber(totalPopulation)}
          </p>
          <p className="mt-1 text-xs text-slate-400 tabular-nums">
            Across {locations.length} active {locations.length === 1 ? 'zone' : 'zones'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('emergencies')}
          className="group rf-glass hover:border-sky-400/50 hover:bg-[var(--bg-surface-hover)] rounded-xl p-5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">Active Emergencies</span>
            <ArrowUpRight
              className="w-3.5 h-3.5 text-slate-400 opacity-70 group-hover:opacity-100 group-hover:text-sky-300 transition-opacity shrink-0"
              aria-hidden="true"
            />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-50 tabular-nums">
            {locations.length}
          </p>
          <p className="mt-1 text-xs text-slate-400 tabular-nums">
            {highCount} High · {medLowCount} Med/Low
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('emergencies')}
          className="group rf-glass hover:border-red-400/50 hover:bg-[var(--bg-surface-hover)] rounded-xl p-5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">Critical Locations</span>
            <ArrowUpRight
              className="w-3.5 h-3.5 text-slate-400 opacity-70 group-hover:opacity-100 group-hover:text-red-300 transition-opacity shrink-0"
              aria-hidden="true"
            />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-red-400 tabular-nums">
            {criticalCount}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            55% survival floor active
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className={`group rf-glass hover:bg-[var(--bg-surface-hover)] rounded-xl p-5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
            hasCurrentBreach
              ? '!border-red-400/45 hover:!border-red-400/75'
              : hasProjectedBreach
                ? '!border-amber-400/45 hover:!border-amber-400/75'
                : 'hover:border-sky-400/50'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">Available Resources</span>
            <ArrowUpRight
              className="w-3.5 h-3.5 text-slate-400 opacity-70 group-hover:opacity-100 group-hover:text-sky-300 transition-opacity shrink-0"
              aria-hidden="true"
            />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-sky-400 tabular-nums">
            {formatCompact(totalAvailableUnits)}
          </p>
          <p
            className={`mt-1 text-xs tabular-nums ${
              hasCurrentBreach
                ? 'text-red-300'
                : hasProjectedBreach
                  ? 'text-amber-300'
                  : 'text-slate-400'
            }`}
          >
            {hasCurrentBreach
              ? `${currentReserveBreaches.length} below reserve`
              : `${formatPct(allocation.summary.overallCoveragePct)} demand coverage`}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="group rf-glass hover:border-emerald-400/50 hover:bg-[var(--bg-surface-hover)] rounded-xl p-5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">Resources Distributed</span>
            <ArrowUpRight
              className="w-3.5 h-3.5 text-slate-400 opacity-70 group-hover:opacity-100 group-hover:text-emerald-300 transition-opacity shrink-0"
              aria-hidden="true"
            />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-emerald-400 tabular-nums">
            {formatCompact(totalDistributedUnits)}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Committed across dispatches
          </p>
        </button>
      </section>

      {/* Primary Charts Row */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Resource Coverage vs Utilization */}
        <GlassPanel variant="glass" padding="md" className="lg:col-span-2 flex flex-col">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div className="space-y-0.5">
              <h2 className="font-display text-base font-semibold text-slate-50">
                Demand Coverage & Stock Utilization
              </h2>
              <p className="text-xs text-slate-400">
                Planned deterministic allocation normalized to percentage by resource category
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('allocation')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
            >
              Inspect plan
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Visible Chart Legend */}
          <div
            className="flex flex-wrap items-center gap-5 mb-3 text-xs text-slate-300"
            aria-label="Chart legend"
          >
            <span className="inline-flex items-center gap-2">
              <span
                className="w-3 h-3 rounded-sm shrink-0"
                style={{ backgroundColor: CHART_SERIES_COLORS.coverage }}
                aria-hidden="true"
              />
              Demand Coverage (% of requested)
            </span>
            <span className="inline-flex items-center gap-2">
              <span
                className="w-3 h-3 rounded-sm shrink-0"
                style={{ backgroundColor: CHART_SERIES_COLORS.utilization }}
                aria-hidden="true"
              />
              Stock Utilization (% of available)
            </span>
          </div>

          {locations.length === 0 ? (
            <EmptyState
              title="No demand to chart yet"
              description="Add at least one emergency location to compare demand coverage against available stock."
              icon={<ShieldCheck className="w-5 h-5" aria-hidden="true" />}
              className="my-auto border-0 bg-[var(--bg-canvas)]/50"
              action={
                <button
                  type="button"
                  onClick={() => onNavigate('emergencies')}
                  className="px-4 py-2 rounded-lg text-xs font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors"
                >
                  Add Location
                </button>
              }
            />
          ) : (
            <div className="h-[250px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={resourceChartData}
                  margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e2d47" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: '#94a3b8', fontSize: 12 }}
                    axisLine={{ stroke: '#1e2d47' }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(56, 189, 248, 0.06)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const row = payload[0].payload as (typeof resourceChartData)[number];
                      return (
                        <div className="bg-[var(--bg-sidebar)] border border-slate-700/80 rounded-lg p-3 shadow-xl text-xs space-y-1.5">
                          <p className="font-semibold text-slate-100">{row.name}</p>
                          <p className="text-slate-300 tabular-nums">
                            Planned:{' '}
                            <span className="font-mono text-sky-300">
                              {formatNumber(row.allocated)}
                            </span>{' '}
                            / {formatNumber(row.requested)} {row.unit} ({formatPct(row.coveragePct)})
                          </p>
                          <p className="text-slate-300 tabular-nums">
                            Stock used:{' '}
                            <span className="font-mono text-teal-300">
                              {formatNumber(row.allocated)}
                            </span>{' '}
                            / {formatNumber(row.available)} {row.unit} (
                            {formatPct(row.utilizationPct)})
                          </p>
                          {row.shortfall > 0 && (
                            <p className="text-amber-300 tabular-nums">
                              Shortfall: {formatNumber(row.shortfall)} {row.unit}
                            </p>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey="coveragePct"
                    name="Demand Coverage"
                    fill={CHART_SERIES_COLORS.coverage}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                  <Bar
                    dataKey="utilizationPct"
                    name="Stock Utilization"
                    fill={CHART_SERIES_COLORS.utilization}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Resource Snapshot with Reserve Threshold Indicators */}
          <div className="mt-4 pt-4 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {RESOURCE_KEYS.map((key) => {
              const item = inventory[key];
              const totals = allocation.summary.resourceTotals[key];
              const belowNow = item.available < item.minReserve;
              const projectedLow = totals.remainingStock < item.minReserve;
              const scaleRef = Math.max(1, item.available, item.minReserve);
              const availablePct = (item.available / scaleRef) * 100;
              const remainingPct = (Math.max(0, totals.remainingStock) / scaleRef) * 100;
              const thresholdPct = (item.minReserve / scaleRef) * 100;
              return (
                <div key={key} className="min-w-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-300 font-medium truncate">
                      {RESOURCE_META[key].shortLabel}
                    </span>
                    <span
                      className={`font-mono tabular-nums shrink-0 ${
                        belowNow
                          ? 'text-red-300'
                          : projectedLow
                            ? 'text-amber-300'
                            : 'text-slate-400'
                      }`}
                    >
                      {formatPct(totals.coveragePct)} met
                    </span>
                  </div>
                  <ThresholdBar
                    size="sm"
                    valuePct={remainingPct}
                    secondaryPct={availablePct}
                    thresholdPct={thresholdPct}
                    color={
                      belowNow
                        ? '#f87171'
                        : projectedLow
                          ? '#fbbf24'
                          : CHART_SERIES_COLORS.coverage
                    }
                    ariaLabel={`${RESOURCE_META[key].label} post-dispatch stock versus minimum reserve`}
                  />
                  <p className="font-mono text-xs text-slate-100 tabular-nums">
                    {formatNumber(item.available)}{' '}
                    <span className="font-sans text-slate-400">{RESOURCE_META[key].unit}</span>
                  </p>
                  <p
                    className={`text-xs tabular-nums ${
                      belowNow
                        ? 'text-red-300'
                        : totals.totalShortfall > 0
                          ? 'text-amber-300'
                          : 'text-slate-400'
                    }`}
                  >
                    {belowNow
                      ? 'Below reserve now'
                      : totals.totalShortfall > 0
                        ? `Short ${formatNumber(totals.totalShortfall)} ${RESOURCE_META[key].unit}`
                        : projectedLow
                          ? 'Post-dispatch below reserve'
                          : 'Demand met'}
                  </p>
                </div>
              );
            })}
          </div>
        </GlassPanel>

        {/* Severity Mix Donut */}
        <GlassPanel variant="glass" padding="md" className="flex flex-col">
          <div className="mb-4">
            <h2 className="font-display text-base font-semibold text-slate-50">
              Severity Distribution
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Active locations grouped by triage tier
            </p>
          </div>

          {severityChartData.length === 0 ? (
            <EmptyState
              title="No active zones"
              description="Severity distribution appears once locations are reported."
              className="my-auto border-0 bg-[var(--bg-canvas)]/50 py-8"
            />
          ) : (
            <>
              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={severityChartData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={3}
                      stroke="#0f1b2e"
                      strokeWidth={2}
                    >
                      {severityChartData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const entry = payload[0].payload as (typeof severityChartData)[number];
                        return (
                          <div className="bg-[var(--bg-sidebar)] border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-100 tabular-nums">
                            {entry.name}: {entry.value} {entry.value === 1 ? 'zone' : 'zones'}
                          </div>
                        );
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-auto space-y-2 pt-3 border-t border-[var(--border-subtle)]">
                {SEVERITY_ORDER.map((sev) => {
                  const count = locations.filter((l) => l.severity === sev).length;
                  const pct =
                    locations.length > 0 ? Math.round((count / locations.length) * 100) : 0;
                  return (
                    <div key={sev} className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 text-slate-300">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: SEVERITY_STYLES[sev].color }}
                          aria-hidden="true"
                        />
                        {sev}
                      </span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {count} <span className="text-slate-400">({pct}%)</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </GlassPanel>
      </section>

      {/* Bottom Row: Fulfillment by Location + Priority Dispatch Queue */}
      <section className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <GlassPanel variant="glass" padding="md" className="lg:col-span-2 flex flex-col">
          <div className="mb-4">
            <h2 className="font-display text-base font-semibold text-slate-50">
              Fulfillment by Priority Zone
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Top 7 locations ordered by deterministic priority rank
            </p>
          </div>

          {locationFulfillmentData.length === 0 ? (
            <EmptyState
              title="No priority zones ranked"
              description="Fulfillment percentages appear as soon as emergencies are logged."
              className="my-auto border-0 bg-[var(--bg-canvas)]/50 py-8"
            />
          ) : (
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={locationFulfillmentData}
                  layout="vertical"
                  margin={{ top: 0, right: 16, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e2d47" horizontal={false} />
                  <XAxis
                    type="number"
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={106}
                    tick={{ fill: '#cbd5e1', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(148, 163, 184, 0.06)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const row = payload[0].payload as (typeof locationFulfillmentData)[number];
                      return (
                        <div className="bg-[var(--bg-sidebar)] border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-100">
                          <p className="font-semibold">{row.fullName}</p>
                          <p className="text-slate-300 mt-0.5 tabular-nums">
                            {row.severity} · {formatPct(row.fulfillment)} fulfilled
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="fulfillment" radius={[0, 4, 4, 0]} maxBarSize={18}>
                    {locationFulfillmentData.map((entry) => (
                      <Cell key={entry.fullName} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </GlassPanel>

        <GlassPanel variant="glass" padding="none" className="lg:col-span-3 overflow-hidden flex flex-col">
          <div className="p-5 pb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-50">
                Priority Dispatch Queue
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Select any row to inspect its route and supply status on the Live Map
              </p>
            </div>
            <div className="flex items-center gap-4 shrink-0">
              {allocation.allocations.length > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate('allocation')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-slate-50 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
                >
                  View all ({allocation.allocations.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('map')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
              >
                <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                Open map
              </button>
            </div>
          </div>

          {allocation.allocations.length === 0 ? (
            <div className="p-5 pt-2 flex-1 flex">
              <EmptyState
                title="Dispatch queue is empty"
                description="Once emergency locations are reported, they are automatically ranked here by severity, population, and hub distance."
                className="w-full my-auto border-0 bg-[var(--bg-canvas)]/50"
                action={
                  <button
                    type="button"
                    onClick={() => onNavigate('emergencies')}
                    className="px-4 py-2 rounded-lg text-xs font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors"
                  >
                    Report Emergency
                  </button>
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-y border-[var(--border-subtle)] text-slate-400 bg-[var(--bg-sidebar)]/70">
                    <th className="py-2.5 pl-5 pr-3 font-medium whitespace-nowrap">Rank</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">Location</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">Severity</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">
                      Population
                    </th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Score</th>
                    <th className="py-2.5 pl-3 pr-5 font-medium text-right whitespace-nowrap">
                      Fulfillment
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {allocation.allocations.slice(0, 6).map((item) => {
                    const barColor =
                      item.overallFulfillmentPct >= 99.9
                        ? '#34d399'
                        : item.overallFulfillmentPct >= 55
                          ? '#38bdf8'
                          : '#fbbf24';
                    return (
                      <tr
                        key={item.locationId}
                        onClick={() => onSelectLocationForMap(item.locationId)}
                        className="hover:bg-slate-800/45 transition-colors cursor-pointer"
                      >
                        <td className="py-3 pl-5 pr-3 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                          #{item.breakdown.priorityRank}
                        </td>
                        <td className="py-3 px-3 min-w-[160px]">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectLocationForMap(item.locationId);
                            }}
                            className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
                          >
                            <span className="block font-medium text-slate-100 hover:text-sky-300 transition-colors">
                              {item.locationName}
                            </span>
                            <span className="block text-slate-400 tabular-nums">
                              {item.region} · {item.breakdown.distanceKm.toFixed(1)} km from hub
                            </span>
                          </button>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <SeverityLabel severity={item.severity} />
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                          {formatNumber(item.population)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-sky-300 tabular-nums whitespace-nowrap">
                          {item.breakdown.priorityScore.toFixed(1)}
                        </td>
                        <td className="py-3 pl-3 pr-5 min-w-[130px]">
                          <div className="flex flex-col items-end gap-1.5">
                            <span className="font-mono text-slate-100 tabular-nums whitespace-nowrap">
                              {formatPct(item.overallFulfillmentPct)}
                            </span>
                            <ThresholdBar
                              size="sm"
                              valuePct={item.overallFulfillmentPct}
                              color={barColor}
                              ariaLabel={`${item.locationName} fulfillment progress`}
                              className="w-24"
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </GlassPanel>
      </section>
    </div>
  );
}
