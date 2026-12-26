import { useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  CORRIDOR_ARC_HEX,
  CORRIDOR_SEVERITY_HEX,
  sampleTerrainHeight,
} from './corridorData';
import type {
  CorridorArc,
  CorridorSceneData,
  SelectedEntity,
} from './corridorData';
import { formatCompact, formatPct } from '../../utils/format';

interface CorridorFallback2DProps {
  data: CorridorSceneData;
  selected: SelectedEntity;
  onSelect: (entity: SelectedEntity) => void;
  /** Optional concise explanation shown when WebGL fell back automatically. */
  fallbackReason?: string | null;
}

const VIEW_W = 800;
const VIEW_H = 520;
const PAD_X = 64;
const PAD_Y = 48;

function mapX(nx: number): number {
  return PAD_X + nx * (VIEW_W - PAD_X * 2);
}

function mapY(nz: number): number {
  return PAD_Y + nz * (VIEW_H - PAD_Y * 2);
}

function arcPath(arc: CorridorArc): string {
  const x1 = mapX(arc.hubNx);
  const y1 = mapY(arc.hubNz);
  const x2 = mapX(arc.zoneNx);
  const y2 = mapY(arc.zoneNz);
  const mx = (x1 + x2) * 0.5;
  const my = (y1 + y2) * 0.5;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  const lift = Math.min(48, Math.max(14, dist * 0.16));
  // Offset perpendicular upward for a clear arc without crossing straight over labels
  const nx = dist > 0.001 ? -dy / dist : 0;
  const ny = dist > 0.001 ? dx / dist : -1;
  const sign = ny <= 0 ? 1 : -1;
  const cx = mx + nx * lift * sign * 0.7;
  const cy = my + ny * lift * sign * 0.7 - Math.abs(lift * 0.25);
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

export function CorridorFallback2D({
  data,
  selected,
  onSelect,
  fallbackReason,
}: CorridorFallback2DProps) {
  const [hovered, setHovered] = useState<SelectedEntity>(null);

  // Subtle deterministic contour grid sampled from the same elevation model as 3D
  const reliefDots = useMemo(() => {
    const dots: Array<{ cx: number; cy: number; r: number; opacity: number }> = [];
    const cols = 16;
    const rows = 10;
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const nx = c / cols;
        const nz = r / rows;
        const wx = (nx - 0.5) * 14;
        const wz = (nz - 0.5) * 14;
        const h = sampleTerrainHeight(wx, wz);
        dots.push({
          cx: mapX(nx),
          cy: mapY(nz),
          r: 0.9 + h * 2.1,
          opacity: 0.12 + h * 0.22,
        });
      }
    }
    return dots;
  }, []);

  const handleKeyActivate = (
    e: KeyboardEvent<SVGGElement>,
    entity: NonNullable<SelectedEntity>,
  ) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(entity);
    }
  };

  const isHighlightedArc = (arc: CorridorArc): boolean => {
    const active = selected ?? hovered;
    if (!active) return false;
    return (
      (active.kind === 'hub' && arc.hubId === active.id) ||
      (active.kind === 'zone' && arc.zoneId === active.id)
    );
  };

  const activeSelection = selected ?? hovered;

  return (
    <div className="relative w-full h-full bg-[#060d18] overflow-hidden select-none flex flex-col">
      {/* Subtle radial depth behind SVG */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 52% 46%, rgba(14, 116, 144, 0.16), rgba(6, 13, 24, 0) 68%)',
        }}
      />

      {/* Mode Badge */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
        <div className="inline-flex flex-wrap items-center gap-2 text-xs">
          <span className="px-2 py-0.5 rounded bg-slate-900/90 border border-slate-700/80 text-slate-200 font-medium">
            Simplified 2D corridor view
          </span>
          {fallbackReason && (
            <span className="text-amber-300/95">{fallbackReason}</span>
          )}
        </div>
        <span className="text-xs text-slate-400 tabular-nums">
          N ↑ · Equirectangular projection
        </span>
      </div>

      {/* Main SVG Viewport */}
      <div className="relative flex-1 min-h-0 w-full">
        {data.hubs.length === 0 && data.zones.length === 0 ? (
          <div className="h-full flex items-center justify-center p-6 text-center">
            <div className="max-w-sm space-y-1.5">
              <p className="text-sm font-medium text-slate-100">
                No valid coordinates to plot
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                Add valid latitude and longitude values to relief hubs or emergency zones
                to render the spatial corridor network.
              </p>
            </div>
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            role="img"
            aria-label="Simplified 2D regional relief corridor map showing relief hubs, emergency zones, and planned allocation links"
            className="w-full h-full"
            preserveAspectRatio="xMidYMid meet"
            onClick={() => onSelect(null)}
          >
            <defs>
              <pattern
                id="rf-fallback-grid"
                width="48"
                height="48"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 48 0 L 0 0 0 48"
                  fill="none"
                  stroke="rgba(148, 163, 184, 0.08)"
                  strokeWidth="1"
                />
              </pattern>
            </defs>

            {/* Plate backdrop */}
            <rect
              x={PAD_X - 24}
              y={PAD_Y - 18}
              width={VIEW_W - (PAD_X - 24) * 2}
              height={VIEW_H - (PAD_Y - 18) * 2}
              rx={12}
              fill="rgba(10, 21, 37, 0.85)"
              stroke="rgba(56, 189, 248, 0.22)"
              strokeWidth={1}
            />
            <rect
              x={PAD_X - 24}
              y={PAD_Y - 18}
              width={VIEW_W - (PAD_X - 24) * 2}
              height={VIEW_H - (PAD_Y - 18) * 2}
              rx={12}
              fill="url(#rf-fallback-grid)"
            />

            {/* Stylized terrain relief grid dots */}
            <g aria-hidden="true">
              {reliefDots.map((dot, idx) => (
                <circle
                  key={idx}
                  cx={dot.cx}
                  cy={dot.cy}
                  r={dot.r}
                  fill="#38bdf8"
                  fillOpacity={dot.opacity}
                />
              ))}
            </g>

            {/* Planned Allocation Arcs (never completed deliveries) */}
            <g aria-label="Planned allocation links">
              {data.arcs.map((arc) => {
                const highlighted = isHighlightedArc(arc);
                const dimmed = activeSelection !== null && !highlighted;
                const stroke = CORRIDOR_ARC_HEX[arc.status];
                const baseWidth =
                  arc.status === 'planned-unserved'
                    ? 1.2
                    : 1.5 + arc.fulfillmentRatio * 2.2;

                return (
                  <path
                    key={arc.id}
                    d={arcPath(arc)}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={highlighted ? baseWidth + 1.2 : baseWidth}
                    strokeLinecap="round"
                    strokeDasharray={
                      arc.status === 'planned-partial'
                        ? '7 5'
                        : arc.status === 'planned-unserved'
                          ? '3 5'
                          : undefined
                    }
                    strokeOpacity={
                      dimmed ? 0.16 : highlighted ? 0.96 : arc.status === 'planned-unserved' ? 0.45 : 0.72
                    }
                  >
                    <title>
                      {`Planned link: ${formatPct(arc.fulfillmentPct)} fulfilled (${formatCompact(arc.totalAllocatedUnits)} / ${formatCompact(arc.totalRequestedUnits)} units, ${arc.distanceKm.toFixed(1)} km)`}
                    </title>
                  </path>
                );
              })}
            </g>

            {/* Relief Hubs (diamond staging markers) */}
            <g aria-label="Relief hubs">
              {data.hubs.map((hub) => {
                const cx = mapX(hub.nx);
                const cy = mapY(hub.nz);
                const isSelected =
                  selected?.kind === 'hub' && selected.id === hub.id;
                const isHovered =
                  hovered?.kind === 'hub' && hovered.id === hub.id;
                const isConnectedToActive =
                  activeSelection?.kind === 'zone' &&
                  data.arcs.some(
                    (a) => a.hubId === hub.id && a.zoneId === activeSelection.id,
                  );
                const active = isSelected || isHovered || isConnectedToActive;
                const fill = hub.center.active ? '#2dd4bf' : '#64748b';
                const size = isSelected ? 12 : 10;

                return (
                  <g
                    key={hub.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Relief hub ${hub.center.name} (${hub.center.code}), ${hub.assignedZoneCount} assigned zones`}
                    aria-pressed={isSelected}
                    className="cursor-pointer focus:outline-none"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect({ kind: 'hub', id: hub.id });
                    }}
                    onKeyDown={(e) => handleKeyActivate(e, { kind: 'hub', id: hub.id })}
                    onMouseEnter={() => setHovered({ kind: 'hub', id: hub.id })}
                    onMouseLeave={() => setHovered(null)}
                  >
                    {active && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={size + 9}
                        fill="none"
                        stroke={fill}
                        strokeWidth={1.5}
                        strokeOpacity={0.7}
                      />
                    )}
                    <polygon
                      points={`${cx},${cy - size} ${cx + size},${cy} ${cx},${cy + size} ${cx - size},${cy}`}
                      fill="#0b1729"
                      stroke={fill}
                      strokeWidth={isSelected ? 2.6 : 2}
                    />
                    <circle cx={cx} cy={cy} r={3} fill={fill} />
                    <text
                      x={cx - 14}
                      y={cy + 4}
                      textAnchor="end"
                      fill="#e2e8f0"
                      fontSize={11}
                      fontFamily="var(--font-mono)"
                      fontWeight={600}
                    >
                      {hub.center.code}
                    </text>
                  </g>
                );
              })}
            </g>

            {/* Emergency Zones (population-scaled severity rings) */}
            <g aria-label="Emergency zones">
              {data.zones.map((zone) => {
                const cx = mapX(zone.nx);
                const cy = mapY(zone.nz);
                const isSelected =
                  selected?.kind === 'zone' && selected.id === zone.id;
                const isHovered =
                  hovered?.kind === 'zone' && hovered.id === zone.id;
                const color = CORRIDOR_SEVERITY_HEX[zone.location.severity];
                const radius = 5.5 + (zone.heightScale - 0.55) * 5.2;

                return (
                  <g
                    key={zone.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`${zone.location.severity} emergency zone ${zone.location.name}, population ${zone.location.population}`}
                    aria-pressed={isSelected}
                    className="cursor-pointer focus:outline-none"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect({ kind: 'zone', id: zone.id });
                    }}
                    onKeyDown={(e) => handleKeyActivate(e, { kind: 'zone', id: zone.id })}
                    onMouseEnter={() => setHovered({ kind: 'zone', id: zone.id })}
                    onMouseLeave={() => setHovered(null)}
                  >
                    {(isSelected || isHovered) && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={radius + 6}
                        fill="none"
                        stroke={color}
                        strokeWidth={1.6}
                        strokeOpacity={0.8}
                      />
                    )}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={radius}
                      fill={color}
                      fillOpacity={isSelected ? 0.92 : 0.78}
                      stroke="#050b14"
                      strokeWidth={1.6}
                    />
                    <text
                      x={cx + radius + 6}
                      y={cy + 3.5}
                      fill={isSelected || isHovered ? '#f8fafc' : '#cbd5e1'}
                      fontSize={10.5}
                      fontWeight={isSelected ? 600 : 500}
                    >
                      {zone.location.name.split(' ').slice(0, 2).join(' ')}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        )}
      </div>

      {/* Compass/Scale Footnote */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-2.5 border-t border-slate-800/80 bg-[#050b14]/90 text-[11px] text-slate-300">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rotate-45 border-2 border-teal-400 bg-slate-950" aria-hidden="true" />
            Relief Hub
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-teal-400" aria-hidden="true" />
            Planned Full
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-sky-400" aria-hidden="true" />
            Planned Partial
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dotted border-slate-400" aria-hidden="true" />
            Unserved
          </span>
        </div>
        <span className="text-slate-400">
          Links show live planned allocation, not completed deliveries
        </span>
      </div>
    </div>
  );
}
