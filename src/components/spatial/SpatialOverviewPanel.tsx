import { Component, Suspense, lazy, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Box,
  Layers,
  MapPin,
  PackageCheck,
  RadioTower,
  X,
} from 'lucide-react';
import { RESOURCE_KEYS, RESOURCE_META } from '../../types';
import type {
  AllocationResult,
  DispatchBatch,
  EmergencyLocation,
  NavView,
  ReliefCenter,
} from '../../types';
import { formatCompact, formatNumber, formatPct } from '../../utils/format';
import { SeverityTag } from '../SeverityLabel';
import { GlassPanel, ThresholdBar } from '../ui';
import { buildCorridorSceneData } from './corridorData';
import type { SelectedEntity } from './corridorData';
import { CorridorFallback2D } from './CorridorFallback2D';

const CorridorTwin3D = lazy(() => import('./CorridorTwin3D'));

interface SpatialErrorBoundaryProps {
  onError: (reason: string) => void;
  fallback: ReactNode;
  children: ReactNode;
}

interface SpatialErrorBoundaryState {
  hasError: boolean;
}

class SpatialErrorBoundary extends Component<
  SpatialErrorBoundaryProps,
  SpatialErrorBoundaryState
> {
  state: SpatialErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): SpatialErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    const label = error?.message
      ? `3D renderer error (${error.message.slice(0, 48)})`
      : '3D renderer unavailable';
    this.props.onError(label);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

interface SpatialOverviewPanelProps {
  centers: ReliefCenter[];
  locations: EmergencyLocation[];
  allocation: AllocationResult;
  dispatchHistory: DispatchBatch[];
  onNavigate: (view: NavView) => void;
  onSelectLocationForMap: (locationId: string) => void;
}

export function SpatialOverviewPanel({
  centers,
  locations,
  allocation,
  dispatchHistory,
  onNavigate,
  onSelectLocationForMap,
}: SpatialOverviewPanelProps) {
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [webglUnavailableReason, setWebglUnavailableReason] = useState<string | null>(null);
  const [selected, setSelected] = useState<SelectedEntity>(null);

  const sceneData = useMemo(
    () => buildCorridorSceneData(centers, locations, allocation),
    [centers, locations, allocation],
  );

  // Aggregate confirmed dispatch totals separately from planned allocation
  const confirmedTotals = useMemo(() => {
    const totals = { food: 0, water: 0, medicine: 0, rescue: 0 };
    for (const batch of dispatchHistory) {
      for (const k of RESOURCE_KEYS) {
        totals[k] += Math.max(0, batch.totals[k] || 0);
      }
    }
    const unitSum = RESOURCE_KEYS.reduce((s, k) => s + totals[k], 0);
    return { batchCount: dispatchHistory.length, unitSum, totals };
  }, [dispatchHistory]);

  const selectedHub =
    selected?.kind === 'hub'
      ? sceneData.hubs.find((h) => h.id === selected.id) ?? null
      : null;

  const selectedZone =
    selected?.kind === 'zone'
      ? sceneData.zones.find((z) => z.id === selected.id) ?? null
      : null;

  // Guard against stale selection when an emergency is deleted externally
  const effectiveSelected: SelectedEntity = selectedHub
    ? { kind: 'hub', id: selectedHub.id }
    : selectedZone
      ? { kind: 'zone', id: selectedZone.id }
      : null;

  const handleWebGLFailure = (reason: string) => {
    setWebglUnavailableReason(reason);
    setViewMode('2d');
  };

  const canUse3D = webglUnavailableReason === null;
  const activeMode: '3d' | '2d' = canUse3D && viewMode === '3d' ? '3d' : '2d';

  const linkedZonesForHub = selectedHub
    ? sceneData.arcs
        .filter((a) => a.hubId === selectedHub.id)
        .map((a) => ({
          arc: a,
          zone: sceneData.zones.find((z) => z.id === a.zoneId) ?? null,
        }))
        .filter((row) => row.zone !== null)
    : [];

  const topPriorityZones = useMemo(
    () =>
      allocation.allocations
        .slice(0, 5)
        .map((a) => sceneData.zones.find((z) => z.id === a.locationId))
        .filter((z): z is NonNullable<typeof z> => Boolean(z)),
    [allocation.allocations, sceneData.zones],
  );

  const fallbackElement = (
    <CorridorFallback2D
      data={sceneData}
      selected={effectiveSelected}
      onSelect={setSelected}
      fallbackReason={webglUnavailableReason}
    />
  );

  return (
    <GlassPanel
      as="section"
      variant="solid"
      padding="none"
      aria-label="Regional relief corridor spatial twin"
      className="overflow-hidden border border-[var(--border-subtle)]"
    >
      {/* Top Toolbar */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-semibold text-slate-50">
              Regional Relief Corridor Twin
            </h2>
            <span className="text-[11px] font-mono text-teal-300/90 tabular-nums">
              {sceneData.hubs.length} hubs · {sceneData.zones.length} zones ·{' '}
              {sceneData.arcs.length} planned links
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Real coordinates projected onto a stylized relief corridor — select any hub
            or zone to inspect planned allocation
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Corridor visualization mode"
          className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#050b14] border border-slate-800/90 self-start sm:self-center shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === '3d'}
            disabled={!canUse3D}
            onClick={() => setViewMode('3d')}
            title={
              canUse3D
                ? 'Interactive 3D raised-relief corridor view'
                : webglUnavailableReason ?? '3D unavailable'
            }
            className={`min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:opacity-45 disabled:cursor-not-allowed ${
              activeMode === '3d'
                ? 'bg-sky-500 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Box className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            3D View
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === '2d'}
            onClick={() => setViewMode('2d')}
            className={`min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
              activeMode === '2d'
                ? 'bg-sky-500 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            2D View
          </button>
        </div>
      </div>

      {/* Main Split: Spatial Viewport + Solid Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Viewport Column (zero backdrop-filter over active WebGL canvas) */}
        <div className="lg:col-span-8 h-[380px] sm:h-[440px] lg:h-[520px] relative border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] bg-[#060d18]">
          {activeMode === '3d' ? (
            <SpatialErrorBoundary
              onError={handleWebGLFailure}
              fallback={fallbackElement}
            >
              <Suspense
                fallback={
                  <CorridorFallback2D
                    data={sceneData}
                    selected={effectiveSelected}
                    onSelect={setSelected}
                    fallbackReason="Loading 3D corridor…"
                  />
                }
              >
                <CorridorTwin3D
                  data={sceneData}
                  selected={effectiveSelected}
                  onSelect={setSelected}
                  onWebGLFailure={handleWebGLFailure}
                />
              </Suspense>
            </SpatialErrorBoundary>
          ) : (
            fallbackElement
          )}
        </div>

        {/* Inspector Column */}
        <aside
          aria-label="Selected corridor entity inspector"
          className="lg:col-span-4 lg:h-[520px] flex flex-col bg-[#081221]"
        >
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {selectedZone && (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityTag severity={selectedZone.location.severity} />
                      {selectedZone.allocation && (
                        <span className="font-mono text-xs text-sky-300 tabular-nums">
                          Rank #{selectedZone.allocation.breakdown.priorityRank}
                        </span>
                      )}
                    </div>
                    <h3 className="font-display text-base font-semibold text-slate-50 leading-snug">
                      {selectedZone.location.name}
                    </h3>
                    <p className="text-xs text-slate-400 tabular-nums">
                      {selectedZone.location.region} · {selectedZone.location.hazardType} ·{' '}
                      {selectedZone.location.lat.toFixed(3)}°N,{' '}
                      {selectedZone.location.lng.toFixed(3)}°E
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    aria-label="Clear selection"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 shrink-0"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Key Metrics */}
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-lg bg-[#0d192c] border border-slate-800/80 p-3">
                    <span className="text-slate-400 block">Affected</span>
                    <span className="font-mono text-sm font-semibold text-slate-50 tabular-nums mt-0.5 block">
                      {formatNumber(selectedZone.location.population)}
                    </span>
                  </div>
                  <div className="rounded-lg bg-[#0d192c] border border-slate-800/80 p-3">
                    <span className="text-slate-400 block">Priority Score</span>
                    <span className="font-mono text-sm font-semibold text-sky-300 tabular-nums mt-0.5 block">
                      {selectedZone.allocation
                        ? selectedZone.allocation.breakdown.priorityScore.toFixed(1)
                        : '—'}
                    </span>
                  </div>
                </div>

                {/* Nearest Hub Link */}
                {selectedZone.allocation && (
                  <div className="rounded-lg bg-[#0d192c] border border-slate-800/80 p-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Assigned Staging Hub</span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {selectedZone.allocation.breakdown.distanceKm.toFixed(1)} km
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSelected({
                          kind: 'hub',
                          id: selectedZone.allocation!.breakdown.nearestCenterId,
                        })
                      }
                      className="inline-flex items-center gap-1.5 font-medium text-teal-300 hover:text-teal-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
                    >
                      <RadioTower className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      {selectedZone.allocation.breakdown.nearestCenterName}
                    </button>
                  </div>
                )}

                {/* Per-Resource Planned Allocation */}
                {selectedZone.allocation && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-200">
                        Planned Allocation
                      </span>
                      <span className="font-mono text-slate-300 tabular-nums">
                        {formatPct(selectedZone.allocation.overallFulfillmentPct)} met
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {RESOURCE_KEYS.map((key) => {
                        const req = selectedZone.allocation!.requested[key];
                        const allocQty = selectedZone.allocation!.allocated[key];
                        const pct = selectedZone.allocation!.fulfillmentPct[key];
                        const short = selectedZone.allocation!.shortfall[key];
                        const barColor =
                          pct >= 99.9
                            ? '#2dd4bf'
                            : pct >= 55
                              ? '#38bdf8'
                              : '#fbbf24';
                        return (
                          <div key={key} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="text-slate-300">
                                {RESOURCE_META[key].shortLabel}
                              </span>
                              <span className="font-mono text-slate-100 tabular-nums">
                                {formatNumber(allocQty)}{' '}
                                <span className="text-slate-400">
                                  / {formatNumber(req)} {RESOURCE_META[key].unit}
                                </span>
                              </span>
                            </div>
                            <ThresholdBar
                              size="sm"
                              valuePct={pct}
                              color={barColor}
                              ariaLabel={`${selectedZone.location.name} ${RESOURCE_META[key].label} planned fulfillment`}
                            />
                            {short > 0 && (
                              <p className="text-[11px] text-amber-300 tabular-nums">
                                Shortfall: {formatNumber(short)} {RESOURCE_META[key].unit}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <p className="text-[11px] text-slate-400 leading-relaxed pt-1 border-t border-slate-800/80">
                      Planned allocation only — commit dispatch in Inventory to deduct
                      live stock.
                    </p>
                  </div>
                )}

                {/* Actions */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onSelectLocationForMap(selectedZone.id)}
                    className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
                  >
                    <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Open on Live Map
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('allocation')}
                    className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-800/90 border border-slate-700/80 text-slate-100 hover:bg-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  >
                    Allocation Plan
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  </button>
                </div>
              </>
            )}

            {selectedHub && (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-teal-500/12 border border-teal-500/35 text-xs font-mono font-medium text-teal-300">
                        {selectedHub.center.code}
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          selectedHub.center.active
                            ? 'text-emerald-300'
                            : 'text-slate-400'
                        }`}
                      >
                        {selectedHub.center.active ? 'Active hub' : 'Inactive'}
                      </span>
                    </div>
                    <h3 className="font-display text-base font-semibold text-slate-50 leading-snug">
                      {selectedHub.center.name}
                    </h3>
                    <p className="text-xs text-slate-400 tabular-nums">
                      {selectedHub.center.region} · {selectedHub.center.lat.toFixed(3)}°N,{' '}
                      {selectedHub.center.lng.toFixed(3)}°E
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    aria-label="Clear selection"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 shrink-0"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  {selectedHub.center.capacityNote}
                </p>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-lg bg-[#0d192c] border border-slate-800/80 p-3">
                    <span className="text-slate-400 block">Linked Zones</span>
                    <span className="font-mono text-sm font-semibold text-teal-300 tabular-nums mt-0.5 block">
                      {selectedHub.assignedZoneCount}
                    </span>
                  </div>
                  <div className="rounded-lg bg-[#0d192c] border border-slate-800/80 p-3">
                    <span className="text-slate-400 block">Planned Units</span>
                    <span className="font-mono text-sm font-semibold text-slate-50 tabular-nums mt-0.5 block">
                      {formatCompact(selectedHub.totalAllocatedUnits)}
                    </span>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-200">
                    Nearest-Hub Planned Assignments
                  </p>
                  {linkedZonesForHub.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      No emergency zones currently map to this hub as their closest
                      staging point.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {linkedZonesForHub.map(({ arc, zone }) =>
                        zone ? (
                          <li key={zone.id}>
                            <button
                              type="button"
                              onClick={() =>
                                setSelected({ kind: 'zone', id: zone.id })
                              }
                              className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0d192c] border border-slate-800/80 hover:border-sky-400/50 transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                            >
                              <div className="min-w-0">
                                <span className="block text-xs font-medium text-slate-100 truncate">
                                  {zone.location.name}
                                </span>
                                <span className="block text-[11px] text-slate-400 tabular-nums">
                                  {zone.location.severity} · {arc.distanceKm.toFixed(1)} km
                                </span>
                              </div>
                              <span className="font-mono text-xs text-sky-300 tabular-nums shrink-0">
                                {formatPct(arc.fulfillmentPct)}
                              </span>
                            </button>
                          </li>
                        ) : null,
                      )}
                    </ul>
                  )}
                </div>
              </>
            )}

            {!effectiveSelected && (
              <>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-teal-300">
                    Corridor Inspector
                  </p>
                  <h3 className="font-display text-base font-semibold text-slate-50">
                    Planned Network Overview
                  </h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Click any relief hub tower or emergency beacon on the relief map—or
                    pick a priority zone below—to inspect real planned quantities.
                  </p>
                </div>

                {/* Planned vs Confirmed Distinction */}
                <div className="rounded-lg bg-[#0d192c] border border-slate-800/80 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-start gap-2">
                    <PackageCheck
                      className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="font-medium text-slate-100">
                        Confirmed Dispatches (Aggregate)
                      </p>
                      <p className="text-slate-400 tabular-nums mt-0.5">
                        {confirmedTotals.batchCount}{' '}
                        {confirmedTotals.batchCount === 1 ? 'batch' : 'batches'} committed ·{' '}
                        {formatCompact(confirmedTotals.unitSum)} total units
                      </p>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed border-t border-slate-800/80 pt-2">
                    Arcs represent the <strong className="text-slate-200 font-medium">live planned allocation</strong>{' '}
                    computed from current unmet demand and stock, not per-zone completed
                    deliveries.
                  </p>
                </div>

                {/* Quick-Select Priority Zones */}
                {topPriorityZones.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-200">
                        Top Priority Zones
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('allocation')}
                        className="text-sky-400 hover:text-sky-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
                      >
                        View all
                      </button>
                    </div>
                    <ul className="space-y-1.5">
                      {topPriorityZones.map((zone) => (
                        <li key={zone.id}>
                          <button
                            type="button"
                            onClick={() => setSelected({ kind: 'zone', id: zone.id })}
                            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0d192c] border border-slate-800/80 hover:border-sky-400/50 transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                          >
                            <div className="min-w-0">
                              <span className="block text-xs font-medium text-slate-100 truncate">
                                {zone.allocation
                                  ? `#${zone.allocation.breakdown.priorityRank} `
                                  : ''}
                                {zone.location.name}
                              </span>
                              <span className="block text-[11px] text-slate-400 tabular-nums">
                                {zone.location.severity} ·{' '}
                                {formatNumber(zone.location.population)} affected
                              </span>
                            </div>
                            <span className="font-mono text-xs text-sky-300 tabular-nums shrink-0">
                              {formatPct(
                                zone.allocation?.overallFulfillmentPct ?? 0,
                              )}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}

            {/* Explicitly report any items excluded due to missing/invalid coordinates */}
            {sceneData.unlocated.length > 0 && (
              <div className="rounded-lg bg-amber-950/35 border border-amber-500/35 p-3 space-y-1.5 text-xs">
                <div className="flex items-center gap-1.5 text-amber-300 font-medium">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Unlocated ({sceneData.unlocated.length})
                </div>
                <ul className="space-y-1 text-[11px] text-amber-100/90">
                  {sceneData.unlocated.map((item) => (
                    <li key={`${item.kind}-${item.id}`}>
                      <span className="font-medium">{item.name}</span> ({item.kind}) —{' '}
                      {item.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </aside>
      </div>
    </GlassPanel>
  );
}
