import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpDown, Download, FlaskConical, RotateCcw } from 'lucide-react';
import { RESOURCE_KEYS, RESOURCE_META } from '../types';
import type {
  AllocationResult,
  EmergencyLocation,
  ReliefCenter,
  ResourceInventory,
  ResourceKey,
  ResourceQuantities,
} from '../types';
import { runDeterministicAllocation } from '../engine/allocator';
import { formatNumber, formatPct } from '../utils/format';
import { SeverityLabel } from './SeverityLabel';
import { EmptyState, GlassPanel, ThresholdBar, useToast } from './ui';

interface SimulationViewProps {
  locations: EmergencyLocation[];
  centers: ReliefCenter[];
  inventory: ResourceInventory;
  baselineAllocation: AllocationResult;
}

type ImpactSortOption = 'rank' | 'largest_drop' | 'lowest_sim' | 'population';

const DEFAULT_MULTIPLIERS: Record<ResourceKey, number> = {
  food: 100,
  water: 100,
  medicine: 100,
  rescue: 100,
};

const SCENARIO_PRESETS: Array<{
  id: string;
  label: string;
  multipliers: Record<ResourceKey, number>;
}> = [
  {
    id: 'baseline',
    label: 'Baseline (100%)',
    multipliers: { food: 100, water: 100, medicine: 100, rescue: 100 },
  },
  {
    id: 'delay',
    label: 'Supply Delay (-30%)',
    multipliers: { food: 70, water: 70, medicine: 70, rescue: 70 },
  },
  {
    id: 'medical',
    label: 'Medical Shortage (-60%)',
    multipliers: { food: 95, water: 90, medicine: 40, rescue: 85 },
  },
  {
    id: 'severe',
    label: 'Severe Disruption (-50%)',
    multipliers: { food: 50, water: 50, medicine: 50, rescue: 50 },
  },
];

function escapeCsv(value: string | number): string {
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatDeltaIndicator(delta: number, decimals = 1, unit = ' pp'): {
  symbol: string;
  text: string;
  colorClass: string;
} {
  const threshold = decimals > 0 ? 0.05 : 0;
  if (delta > threshold) {
    return {
      symbol: '▲',
      text: `▲ +${decimals > 0 ? delta.toFixed(decimals) : formatNumber(delta)}${unit}`,
      colorClass: 'text-emerald-300',
    };
  }
  if (delta < -threshold) {
    return {
      symbol: '▼',
      text: `▼ ${decimals > 0 ? delta.toFixed(decimals) : formatNumber(delta)}${unit}`,
      colorClass: 'text-amber-300',
    };
  }
  return {
    symbol: '—',
    text: `— 0${decimals > 0 ? `.${'0'.repeat(decimals)}` : ''}${unit}`,
    colorClass: 'text-slate-400',
  };
}

export function SimulationView({
  locations,
  centers,
  inventory,
  baselineAllocation,
}: SimulationViewProps) {
  const { showToast } = useToast();

  const [multipliers, setMultipliers] =
    useState<Record<ResourceKey, number>>(DEFAULT_MULTIPLIERS);
  const [sortBy, setSortBy] = useState<ImpactSortOption>('rank');

  const simulatedStock = useMemo<ResourceQuantities>(() => {
    const stock = {} as ResourceQuantities;
    for (const key of RESOURCE_KEYS) {
      stock[key] = Math.round((inventory[key].available * multipliers[key]) / 100);
    }
    return stock;
  }, [inventory, multipliers]);

  const simulatedAllocation = useMemo(
    () => runDeterministicAllocation(locations, centers, simulatedStock),
    [locations, centers, simulatedStock],
  );

  const activePresetId = useMemo(() => {
    const match = SCENARIO_PRESETS.find((preset) =>
      RESOURCE_KEYS.every((k) => preset.multipliers[k] === multipliers[k]),
    );
    return match?.id ?? null;
  }, [multipliers]);

  const coverageComparisonData = useMemo(
    () =>
      RESOURCE_KEYS.map((key) => {
        const base = baselineAllocation.summary.resourceTotals[key];
        const sim = simulatedAllocation.summary.resourceTotals[key];
        return {
          key,
          name: RESOURCE_META[key].shortLabel,
          unit: RESOURCE_META[key].unit,
          baselinePct: base.coveragePct,
          simulatedPct: sim.coveragePct,
          deltaPct: sim.coveragePct - base.coveragePct,
          baselineAlloc: base.totalAllocated,
          simulatedAlloc: sim.totalAllocated,
          deltaAlloc: sim.totalAllocated - base.totalAllocated,
        };
      }),
    [baselineAllocation, simulatedAllocation],
  );

  const baselineById = useMemo(
    () => new Map(baselineAllocation.allocations.map((a) => [a.locationId, a])),
    [baselineAllocation.allocations],
  );

  const overallDelta =
    simulatedAllocation.summary.overallCoveragePct -
    baselineAllocation.summary.overallCoveragePct;
  const unservedDelta =
    simulatedAllocation.summary.unservedLocations -
    baselineAllocation.summary.unservedLocations;

  const isModified = RESOURCE_KEYS.some((k) => multipliers[k] !== 100);

  // Automatic plain-English takeaway derived strictly from real simulation output
  const takeaway = useMemo(() => {
    if (locations.length === 0) {
      return null;
    }

    const baseAllocs = baselineAllocation.allocations;
    const simAllocs = simulatedAllocation.allocations;

    const avg = (values: number[]) =>
      values.length === 0 ? 0 : values.reduce((s, v) => s + v, 0) / values.length;

    const critSimAvg = avg(
      simAllocs.filter((a) => a.severity === 'Critical').map((a) => a.overallFulfillmentPct),
    );
    const nonCritSimAvg = avg(
      simAllocs.filter((a) => a.severity !== 'Critical').map((a) => a.overallFulfillmentPct),
    );
    const hasCrit = simAllocs.some((a) => a.severity === 'Critical');
    const hasNonCrit = simAllocs.some((a) => a.severity !== 'Critical');

    const hardestHitResource = [...coverageComparisonData].sort(
      (a, b) => a.deltaPct - b.deltaPct,
    )[0];

    const hardestHitZone = [...simAllocs]
      .map((sim) => {
        const base = baselineById.get(sim.locationId);
        return {
          name: sim.locationName,
          severity: sim.severity,
          delta: base ? sim.overallFulfillmentPct - base.overallFulfillmentPct : 0,
          simPct: sim.overallFulfillmentPct,
        };
      })
      .sort((a, b) => a.delta - b.delta)[0];

    if (!isModified) {
      return {
        headline: `At baseline stock (100%), ${formatPct(baselineAllocation.summary.overallCoveragePct)} of total demand is covered across ${baseAllocs.length} active ${baseAllocs.length === 1 ? 'zone' : 'zones'}.`,
        detail: `${baselineAllocation.summary.fullyServedLocations} zones are fully served and ${baselineAllocation.summary.unservedLocations} are unserved. Move any slider or choose a preset above to stress-test shortages without altering live inventory.`,
      };
    }

    const parts: string[] = [];
    if (hardestHitResource && hardestHitResource.deltaPct < -0.05) {
      parts.push(
        `${hardestHitResource.name} takes the steepest drop (${hardestHitResource.deltaPct.toFixed(1)} pp, ${hardestHitResource.deltaAlloc > 0 ? '+' : ''}${formatNumber(hardestHitResource.deltaAlloc)} ${hardestHitResource.unit}).`,
      );
    }
    if (hasCrit && hasNonCrit) {
      parts.push(
        `Under the survival floor, Critical zones average ${formatPct(critSimAvg)} coverage compared to ${formatPct(nonCritSimAvg)} for High/Medium/Low zones.`,
      );
    } else if (hasCrit) {
      parts.push(`Critical zones average ${formatPct(critSimAvg)} coverage under this cut.`);
    }
    if (hardestHitZone && hardestHitZone.delta < -0.05) {
      parts.push(
        `Most impacted zone: ${hardestHitZone.name} (${hardestHitZone.severity}, ${hardestHitZone.delta.toFixed(1)} pp to ${formatPct(hardestHitZone.simPct)}).`,
      );
    }
    if (parts.length === 0) {
      parts.push(
        'Available stock remains sufficient to hold existing demand coverage under the selected reduction.',
      );
    }

    const directionWord = overallDelta < -0.05 ? 'drops' : 'holds at';
    return {
      headline:
        overallDelta < -0.05
          ? `Overall demand coverage ${directionWord} ${overallDelta.toFixed(1)} pp (from ${formatPct(baselineAllocation.summary.overallCoveragePct)} to ${formatPct(simulatedAllocation.summary.overallCoveragePct)}), with ${simulatedAllocation.summary.unservedLocations} unserved ${simulatedAllocation.summary.unservedLocations === 1 ? 'zone' : 'zones'}.`
          : `Overall demand coverage ${directionWord} ${formatPct(simulatedAllocation.summary.overallCoveragePct)} despite the selected stock reductions.`,
      detail: parts.join(' '),
    };
  }, [
    locations.length,
    baselineAllocation,
    simulatedAllocation,
    coverageComparisonData,
    baselineById,
    isModified,
    overallDelta,
  ]);

  const sortedImpactRows = useMemo(() => {
    const rows = simulatedAllocation.allocations
      .map((sim) => {
        const base = baselineById.get(sim.locationId);
        if (!base) return null;
        return {
          sim,
          base,
          pctDelta: sim.overallFulfillmentPct - base.overallFulfillmentPct,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    return rows.sort((a, b) => {
      if (sortBy === 'largest_drop') {
        const diff = a.pctDelta - b.pctDelta;
        return diff !== 0 ? diff : a.sim.breakdown.priorityRank - b.sim.breakdown.priorityRank;
      }
      if (sortBy === 'lowest_sim') {
        const diff = a.sim.overallFulfillmentPct - b.sim.overallFulfillmentPct;
        return diff !== 0 ? diff : a.sim.breakdown.priorityRank - b.sim.breakdown.priorityRank;
      }
      if (sortBy === 'population') {
        return b.sim.population - a.sim.population;
      }
      return a.sim.breakdown.priorityRank - b.sim.breakdown.priorityRank;
    });
  }, [simulatedAllocation.allocations, baselineById, sortBy]);

  const handleExportCsv = () => {
    if (sortedImpactRows.length === 0) return;
    const presetLabel =
      SCENARIO_PRESETS.find((p) => p.id === activePresetId)?.label ?? 'Custom';
    const headers = [
      'Scenario',
      'Rank',
      'Location',
      'Severity',
      'Population',
      'Original Coverage (%)',
      'Simulated Coverage (%)',
      'Delta (pp)',
      'Food Delta',
      'Water Delta',
      'Medicines Delta',
      'Rescue Delta',
    ];
    const rows = sortedImpactRows.map(({ sim, base, pctDelta }) => [
      presetLabel,
      sim.breakdown.priorityRank,
      sim.locationName,
      sim.severity,
      sim.population,
      base.overallFulfillmentPct,
      sim.overallFulfillmentPct,
      pctDelta.toFixed(1),
      sim.allocated.food - base.allocated.food,
      sim.allocated.water - base.allocated.water,
      sim.allocated.medicine - base.allocated.medicine,
      sim.allocated.rescue - base.allocated.rescue,
    ]);
    const csv = [
      headers.map(escapeCsv).join(','),
      ...rows.map((r) => r.map(escapeCsv).join(',')),
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `reliefflow-simulation-impact-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast({
      message: `Exported simulation impact table (${presetLabel}) to CSV.`,
      tone: 'info',
    });
  };

  const overallDeltaInfo = formatDeltaIndicator(overallDelta, 1, ' pp');
  const activeScenarioLabel =
    SCENARIO_PRESETS.find((p) => p.id === activePresetId)?.label ?? 'Custom Scenario';

  return (
    <div className="space-y-6 lg:space-y-7">
      {/* Stress Lab Controls Panel */}
      <GlassPanel as="section" variant="elevated" padding="md" className="space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-sky-300">
              <FlaskConical className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Simulation Stress Lab</span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className={isModified ? 'text-amber-300' : 'text-slate-400'}>
                {isModified ? 'Sandbox active' : 'Baseline parity'}
              </span>
            </div>
            <h2 className="font-display text-base sm:text-lg font-semibold text-slate-50">
              What-If Resource Reduction Controls
            </h2>
            <p className="text-xs text-slate-400">
              Adjust available stock percentages below without altering your live inventory
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {SCENARIO_PRESETS.map((preset) => {
              const active = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMultipliers(preset.multipliers)}
                  className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    active
                      ? 'bg-sky-500/20 border-sky-400/60 text-sky-100 shadow-[0_0_0_1px_rgba(56,189,248,0.18)]'
                      : 'bg-[#081222]/85 border-slate-700/65 text-slate-300 hover:bg-slate-800 hover:text-slate-100'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
            {isModified && (
              <button
                type="button"
                onClick={() => setMultipliers(DEFAULT_MULTIPLIERS)}
                className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-700/60 bg-slate-900/70 text-sky-300 hover:text-sky-200 hover:border-sky-400/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5 pt-1">
          {RESOURCE_KEYS.map((key) => {
            const meta = RESOURCE_META[key];
            const pct = multipliers[key];
            const baseStock = inventory[key].available;
            const simStock = simulatedStock[key];
            const reduction = baseStock - simStock;
            const reservePct =
              baseStock > 0
                ? Math.min(100, Math.round((inventory[key].minReserve / baseStock) * 100))
                : 0;
            const belowReserveInSim = simStock < inventory[key].minReserve;

            return (
              <div
                key={key}
                className={`rounded-lg bg-[#060d19]/85 border p-3.5 space-y-2.5 transition-colors ${
                  belowReserveInSim
                    ? 'border-amber-400/45'
                    : pct < 100
                      ? 'border-sky-400/30'
                      : 'border-slate-800/85'
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor={`sim-${key}`} className="font-medium text-slate-100">
                    {meta.shortLabel}
                  </label>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      pct < 100 ? 'text-sky-300' : 'text-slate-300'
                    }`}
                  >
                    {pct}%
                  </span>
                </div>

                <input
                  id={`sim-${key}`}
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={pct}
                  onChange={(e) =>
                    setMultipliers((prev) => ({
                      ...prev,
                      [key]: Number(e.target.value),
                    }))
                  }
                  className="command-slider w-full"
                />

                <ThresholdBar
                  valuePct={pct}
                  thresholdPct={reservePct > 0 ? reservePct : undefined}
                  ariaLabel={`${meta.label} simulated availability`}
                  color={belowReserveInSim ? '#fbbf24' : meta.color}
                  size="sm"
                />

                <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                  <span className="text-slate-200">
                    {formatNumber(simStock)} {meta.unit}
                  </span>
                  <span className={reduction > 0 ? 'text-amber-300' : 'text-slate-400'}>
                    {reduction > 0 ? `-${formatNumber(reduction)}` : 'No cut'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </GlassPanel>

      {/* Automatic Plain-English Impact Takeaway */}
      {takeaway && (
        <GlassPanel
          as="section"
          variant="glass"
          padding="md"
          aria-label="Simulation impact summary"
          className={isModified ? '!border-sky-400/35' : ''}
        >
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-slate-400">
                Simulation Takeaway · <span className="text-sky-300">{activeScenarioLabel}</span>
              </p>
              <p className="font-display text-sm sm:text-base font-semibold text-slate-50 leading-snug">
                {takeaway.headline}
              </p>
              <p className="text-xs text-slate-300 leading-relaxed tabular-nums">
                {takeaway.detail}
              </p>
            </div>
            <div className="shrink-0 rounded-lg bg-[#060d19]/85 border border-slate-800/85 px-3.5 py-2.5 md:text-right">
              <p className="text-xs text-slate-400">Net Coverage Shift</p>
              <p className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${overallDeltaInfo.colorClass}`}>
                {overallDeltaInfo.text}
              </p>
            </div>
          </div>
        </GlassPanel>
      )}

      {/* Summary Impact Metrics */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <GlassPanel variant="glass" padding="md">
          <p className="text-xs text-slate-400">Original Coverage</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
            {formatPct(baselineAllocation.summary.overallCoveragePct)}
          </p>
          <p className="mt-1 text-xs text-slate-400 tabular-nums">
            {baselineAllocation.summary.fullyServedLocations} zones fully served
          </p>
        </GlassPanel>

        <GlassPanel
          variant="glass"
          padding="md"
          className={isModified ? '!border-sky-400/35' : ''}
        >
          <p className="text-xs text-slate-400">Simulated Coverage</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-sky-300 tabular-nums">
            {formatPct(simulatedAllocation.summary.overallCoveragePct)}
          </p>
          <p className="mt-1 text-xs text-slate-400 tabular-nums">
            {simulatedAllocation.summary.fullyServedLocations} zones fully served
          </p>
        </GlassPanel>

        <GlassPanel variant="glass" padding="md">
          <p className="text-xs text-slate-400">Coverage Change</p>
          <p
            className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${overallDeltaInfo.colorClass}`}
          >
            {overallDeltaInfo.text}
          </p>
          <p className="mt-1 text-xs text-slate-400">Percentage points vs baseline</p>
        </GlassPanel>

        <GlassPanel
          variant="glass"
          padding="md"
          className={simulatedAllocation.summary.unservedLocations > 0 ? '!border-red-400/35' : ''}
        >
          <p className="text-xs text-slate-400">Unserved Zones</p>
          <p
            className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
              simulatedAllocation.summary.unservedLocations > 0
                ? 'text-red-300'
                : 'text-emerald-300'
            }`}
          >
            {simulatedAllocation.summary.unservedLocations}
            {unservedDelta !== 0 && (
              <span className="ml-2 text-sm font-normal text-slate-300">
                ({unservedDelta > 0 ? `▲ +${unservedDelta}` : `▼ ${unservedDelta}`})
              </span>
            )}
          </p>
          <p className="mt-1 text-xs text-slate-400 tabular-nums">
            vs {baselineAllocation.summary.unservedLocations} at baseline
          </p>
        </GlassPanel>
      </section>

      {locations.length === 0 ? (
        <EmptyState
          title="No emergency locations to simulate"
          description="Add affected locations in Emergencies to compare baseline and reduced-stock allocation outcomes."
        />
      ) : (
        <>
          {/* Comparison Chart */}
          <GlassPanel as="section" variant="glass" padding="md">
            <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-50">
                  Original vs Revised Demand Coverage
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Side-by-side comparison across all four relief resource categories
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                {activeScenarioLabel}
              </span>
            </div>

            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={coverageComparisonData}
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
                    cursor={{ fill: 'rgba(148, 163, 184, 0.06)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const row = payload[0].payload as (typeof coverageComparisonData)[number];
                      const deltaInfo = formatDeltaIndicator(row.deltaAlloc, 0, ` ${row.unit}`);
                      return (
                        <div className="rf-glass-solid rounded-lg p-3 shadow-xl text-xs space-y-1">
                          <p className="font-semibold text-slate-100">{row.name}</p>
                          <p className="text-slate-300 tabular-nums">
                            Original:{' '}
                            <span className="font-mono">{formatNumber(row.baselineAlloc)}</span>{' '}
                            {row.unit} ({formatPct(row.baselinePct)})
                          </p>
                          <p className="text-sky-300 tabular-nums">
                            Simulated:{' '}
                            <span className="font-mono">{formatNumber(row.simulatedAlloc)}</span>{' '}
                            {row.unit} ({formatPct(row.simulatedPct)})
                          </p>
                          <p className={`${deltaInfo.colorClass} tabular-nums`}>
                            Delta: {deltaInfo.text}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12, color: '#cbd5e1' }} />
                  <Bar
                    dataKey="baselinePct"
                    name="Original Distribution"
                    fill="#475569"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                  <Bar
                    dataKey="simulatedPct"
                    name="Simulated Distribution"
                    fill="#38bdf8"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </GlassPanel>

          {/* Location-by-Location Delta Table */}
          <GlassPanel as="section" variant="glass" padding="none" className="overflow-hidden">
            <div className="p-5 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-50">
                  Location Distribution Impact Table
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Directional indicators show gains (▲), drops (▼), or unchanged coverage (—)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <label className="inline-flex items-center gap-2 text-xs text-slate-400">
                  <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap">Sort</span>
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as ImpactSortOption)}
                    className="h-9 px-2.5 rounded-lg bg-[#07101f]/90 border border-slate-700/70 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
                  >
                    <option value="rank">Priority rank</option>
                    <option value="largest_drop">Largest coverage drop</option>
                    <option value="lowest_sim">Lowest simulated %</option>
                    <option value="population">Affected population</option>
                  </select>
                </label>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="h-9 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium bg-[#081222]/85 border border-slate-700/65 text-slate-100 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Export CSV
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-y border-slate-800/80 bg-[#060d19]/75 text-slate-400">
                    <th className="py-2.5 pl-5 pr-3 font-medium whitespace-nowrap">Rank</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">Location</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">Severity</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">
                      Original %
                    </th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">
                      Simulated %
                    </th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Delta</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Food Δ</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Water Δ</th>
                    <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Med Δ</th>
                    <th className="py-2.5 pl-3 pr-5 font-medium text-right whitespace-nowrap">
                      Rescue Δ
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/65">
                  {sortedImpactRows.map(({ sim, base, pctDelta }) => {
                    const pctInfo = formatDeltaIndicator(pctDelta, 1, ' pp');
                    return (
                      <tr key={sim.locationId} className="hover:bg-slate-800/35 transition-colors">
                        <td className="py-3 pl-5 pr-3 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                          #{sim.breakdown.priorityRank}
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-100 whitespace-nowrap">
                          {sim.locationName}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <SeverityLabel severity={sim.severity} />
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                          {formatPct(base.overallFulfillmentPct)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-sky-300 tabular-nums whitespace-nowrap">
                          {formatPct(sim.overallFulfillmentPct)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${pctInfo.colorClass}`}
                        >
                          {pctInfo.text}
                        </td>
                        {RESOURCE_KEYS.map((key) => {
                          const diff = sim.allocated[key] - base.allocated[key];
                          const info = formatDeltaIndicator(diff, 0, '');
                          return (
                            <td
                              key={key}
                              className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap last:pr-5 ${info.colorClass}`}
                            >
                              {info.text}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </GlassPanel>
        </>
      )}
    </div>
  );
}
