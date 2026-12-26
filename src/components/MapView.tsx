import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Layers, Navigation } from 'lucide-react';
import { RESOURCE_KEYS, RESOURCE_META, SEVERITY_ORDER } from '../types';
import type {
  AllocationResult,
  EmergencyLocation,
  ReliefCenter,
} from '../types';
import { SEVERITY_STYLES, formatNumber, formatPct } from '../utils/format';
import { SeverityTag } from './SeverityLabel';
import { isValidCoordinate } from './spatial/corridorData';
import { GlassPanel, ThresholdBar } from './ui';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface MapViewProps {
  locations: EmergencyLocation[];
  centers: ReliefCenter[];
  allocation: AllocationResult;
  selectedLocationId: string | null;
  onSelectLocation: (locationId: string) => void;
}

type TileMode = 'dark' | 'osm';

export function MapView({
  locations,
  centers,
  allocation,
  selectedLocationId,
  onSelectLocation,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const [tileMode, setTileMode] = useState<TileMode>('dark');
  const [showRoutes, setShowRoutes] = useState(true);
  const [mobileTab, setMobileTab] = useState<'map' | 'details'>('map');

  // Re-measure Leaflet canvas when switching back to the Map tab on mobile/tablet
  useEffect(() => {
    if (mobileTab !== 'map') return;
    const timer = window.setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [mobileTab]);

  const effectiveSelectedId =
    selectedLocationId && locations.some((l) => l.id === selectedLocationId)
      ? selectedLocationId
      : allocation.allocations[0]?.locationId ?? null;

  const selectedLocation =
    locations.find((l) => l.id === effectiveSelectedId) ?? null;
  const selectedAllocation =
    allocation.allocations.find((a) => a.locationId === effectiveSelectedId) ?? null;

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [10.35, 76.35],
      zoom: 8,
      zoomControl: true,
    });

    const initialLayer = L.tileLayer(
      'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
      {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; CARTO',
        maxZoom: 18,
      },
    ).addTo(map);

    tileLayerRef.current = initialLayer;
    overlayGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      overlayGroupRef.current = null;
    };
  }, []);

  // Switch basemap tiles cleanly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    const url =
      tileMode === 'dark'
        ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    const attribution =
      tileMode === 'dark'
        ? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; CARTO'
        : '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

    tileLayerRef.current = L.tileLayer(url, {
      attribution,
      maxZoom: 18,
    }).addTo(map);
  }, [tileMode]);

  // Draw centers, route lines, and severity-coded emergency markers
  useEffect(() => {
    const map = mapRef.current;
    const group = overlayGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    const centerById = new Map(centers.map((c) => [c.id, c]));
    const boundsPoints: L.LatLngExpression[] = [];

    // Route lines from nearest relief hub to affected location
    if (showRoutes) {
      for (const alloc of allocation.allocations) {
        const loc = locations.find((l) => l.id === alloc.locationId);
        const hub = centerById.get(alloc.breakdown.nearestCenterId);
        if (
          !loc ||
          !hub ||
          !isValidCoordinate(loc.lat, loc.lng) ||
          !isValidCoordinate(hub.lat, hub.lng)
        ) {
          continue;
        }

        const isSelected = loc.id === effectiveSelectedId;
        const sevColor = SEVERITY_STYLES[loc.severity].color;
        L.polyline(
          [
            [hub.lat, hub.lng],
            [loc.lat, loc.lng],
          ],
          {
            color: isSelected ? sevColor : '#475569',
            weight: isSelected ? 2.8 : 1.3,
            opacity: isSelected ? 0.92 : 0.45,
            dashArray: isSelected ? undefined : '5 6',
          },
        ).addTo(group);
      }
    }

    // Relief Center markers (teal diamond-like square divIcon)
    for (const hub of centers) {
      if (!isValidCoordinate(hub.lat, hub.lng)) continue;
      boundsPoints.push([hub.lat, hub.lng]);
      const safeHubShortCode = escapeHtml(hub.code.slice(0, 2));
      const icon = L.divIcon({
        className: 'reliefflow-hub-icon',
        html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:7px;background:#0b1628;border:2px solid #2dd4bf;color:#5eead4;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;box-shadow:0 4px 12px rgba(2,6,23,0.75);">${safeHubShortCode}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });

      const marker = L.marker([hub.lat, hub.lng], { icon }).addTo(group);
      marker.bindTooltip(`${escapeHtml(hub.name)} (${escapeHtml(hub.code)})`, {
        direction: 'top',
        offset: [0, -14],
      });
    }

    // Affected Location markers (distinct colors & sizes by severity)
    for (const loc of locations) {
      if (!isValidCoordinate(loc.lat, loc.lng)) continue;
      boundsPoints.push([loc.lat, loc.lng]);
      const alloc = allocation.allocations.find((a) => a.locationId === loc.id);
      const isSelected = loc.id === effectiveSelectedId;
      const color = SEVERITY_STYLES[loc.severity].color;
      const radius =
        loc.severity === 'Critical'
          ? 12
          : loc.severity === 'High'
            ? 10
            : loc.severity === 'Medium'
              ? 8.5
              : 7.5;

      const marker = L.circleMarker([loc.lat, loc.lng], {
        radius: isSelected ? radius + 3 : radius,
        fillColor: color,
        fillOpacity: isSelected ? 0.95 : 0.78,
        color: isSelected ? '#f8fafc' : '#081120',
        weight: isSelected ? 3 : 2,
      }).addTo(group);

      marker.on('click', () => {
        onSelectLocation(loc.id);
      });

      const safeName = escapeHtml(loc.name);
      const safeSeverity = escapeHtml(loc.severity);
      const tooltipText = alloc
        ? `${safeName} · ${safeSeverity} · ${formatPct(alloc.overallFulfillmentPct)} fulfilled`
        : `${safeName} · ${safeSeverity}`;
      marker.bindTooltip(tooltipText, { direction: 'top', offset: [0, -10] });
    }

    if (boundsPoints.length > 0 && !selectedLocationId) {
      map.fitBounds(L.latLngBounds(boundsPoints), { padding: [36, 36], maxZoom: 10 });
    }
  }, [
    locations,
    centers,
    allocation,
    effectiveSelectedId,
    showRoutes,
    onSelectLocation,
    selectedLocationId,
  ]);

  // Smoothly pan to selected marker when changed explicitly
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedLocation || !isValidCoordinate(selectedLocation.lat, selectedLocation.lng)) {
      return;
    }
    if (selectedLocationId) {
      map.flyTo([selectedLocation.lat, selectedLocation.lng], Math.max(map.getZoom(), 9), {
        duration: 0.45,
      });
    }
  }, [selectedLocationId, selectedLocation]);

  return (
    <div className="space-y-4">
      {/* Mobile / Tablet View Toggle */}
      <div
        role="tablist"
        aria-label="OpenStreetMap workspace view"
        className="lg:hidden flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'map'}
          onClick={() => setMobileTab('map')}
          className={`flex-1 min-h-[38px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
            mobileTab === 'map'
              ? 'bg-sky-500/20 text-sky-200'
              : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          Map View
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'details'}
          onClick={() => setMobileTab('details')}
          className={`flex-1 min-h-[38px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
            mobileTab === 'details'
              ? 'bg-sky-500/20 text-sky-200'
              : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          Details & Locations ({allocation.allocations.length})
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Map Column (solid border surface without backdrop-filter over map tiles) */}
        <GlassPanel
          variant="solid"
          padding="none"
          className={`lg:col-span-8 overflow-hidden flex-col min-h-[500px] lg:min-h-[600px] ${
            mobileTab === 'map' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {/* Map Toolbar */}
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
            {SEVERITY_ORDER.map((sev) => (
              <span key={sev} className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: SEVERITY_STYLES[sev].color }}
                  aria-hidden="true"
                />
                {sev}
              </span>
            ))}
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-sm bg-[#0b1628] border border-teal-400 shrink-0"
                aria-hidden="true"
              />
              Relief Hub
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowRoutes((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                showRoutes
                  ? 'bg-sky-500/15 text-sky-200 border-sky-400/35'
                  : 'bg-slate-800/70 text-slate-400 border-slate-700/60 hover:text-slate-200'
              }`}
            >
              <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
              Routes
            </button>
            <button
              type="button"
              onClick={() => setTileMode((m) => (m === 'dark' ? 'osm' : 'dark'))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-800/70 text-slate-200 border border-slate-700/60 hover:bg-slate-800 transition-colors"
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              {tileMode === 'dark' ? 'OSM Light' : 'Dark Map'}
            </button>
          </div>
        </div>

        {/* Leaflet Container */}
        <div className="relative flex-1 min-h-[480px]">
          <div ref={containerRef} className="absolute inset-0 w-full h-full z-0" />
        </div>
      </GlassPanel>

      {/* Side Inspector Column */}
      <aside
        className={`lg:col-span-4 flex-col gap-5 min-w-0 ${
          mobileTab === 'details' ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {/* Selected Location Allocation Card */}
        <GlassPanel variant="glass" padding="md" className="space-y-4">
          {selectedLocation && selectedAllocation ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-mono text-xs text-slate-400 tabular-nums">
                    Priority #{selectedAllocation.breakdown.priorityRank} · Score{' '}
                    {selectedAllocation.breakdown.priorityScore.toFixed(1)}
                  </p>
                  <h2 className="font-display text-lg font-semibold text-slate-50 mt-0.5 truncate">
                    {selectedLocation.name}
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                    {selectedLocation.region} · {formatNumber(selectedLocation.population)} people
                  </p>
                </div>
                <SeverityTag severity={selectedLocation.severity} />
              </div>

              <div className="rounded-lg bg-[#081120] border border-slate-800 p-3 text-xs space-y-1">
                <p className="text-slate-400">Assigned Relief Center</p>
                <p className="text-teal-300 font-medium">
                  {selectedAllocation.breakdown.nearestCenterName}
                </p>
                <p className="font-mono text-slate-400 tabular-nums">
                  {selectedAllocation.breakdown.distanceKm.toFixed(1)} km straight-line distance
                </p>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">Planned Supply Allocation</span>
                  <span className="font-mono text-sky-300 tabular-nums">
                    {formatPct(selectedAllocation.overallFulfillmentPct)} total
                  </span>
                </div>

                {RESOURCE_KEYS.map((key) => {
                  const meta = RESOURCE_META[key];
                  const alloc = selectedAllocation.allocated[key];
                  const req = selectedAllocation.requested[key];
                  const pct = selectedAllocation.fulfillmentPct[key];
                  return (
                    <div key={key} className="space-y-1">
                      <div className="flex items-center justify-between text-xs tabular-nums">
                        <span className="text-slate-300">{meta.shortLabel}</span>
                        <span className="font-mono text-slate-100">
                          {formatNumber(alloc)} / {formatNumber(req)}{' '}
                          <span className="font-sans text-[11px] text-slate-400">{meta.unit}</span>
                        </span>
                      </div>
                      <ThresholdBar
                        size="sm"
                        valuePct={pct}
                        color={meta.color}
                        ariaLabel={`${selectedLocation.name} ${meta.label} allocation progress`}
                      />
                    </div>
                  );
                })}
              </div>

              <p className="text-xs text-slate-400 leading-relaxed pt-2 border-t border-[var(--border-subtle)]">
                {selectedAllocation.explanation}
              </p>
            </>
          ) : (
            <p className="text-xs text-slate-400">
              Select a location marker on the map to inspect its assigned relief hub and allocation breakdown.
            </p>
          )}
        </GlassPanel>

        {/* Quick Marker Directory */}
        <GlassPanel variant="glass" padding="none" className="overflow-hidden flex-1 flex flex-col">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)]">
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Active Locations ({allocation.allocations.length})
            </h3>
          </div>
          <div className="overflow-y-auto max-h-[260px] divide-y divide-slate-800/70">
            {allocation.allocations.map((alloc) => {
              const active = alloc.locationId === effectiveSelectedId;
              return (
                <button
                  key={alloc.locationId}
                  type="button"
                  onClick={() => onSelectLocation(alloc.locationId)}
                  className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                    active ? 'bg-sky-500/15' : 'hover:bg-slate-800/40'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-100 truncate">
                      #{alloc.breakdown.priorityRank} {alloc.locationName}
                    </p>
                    <p className="text-slate-400 truncate">
                      {alloc.severity} · {alloc.breakdown.distanceKm.toFixed(1)} km
                    </p>
                  </div>
                  <span className="font-mono text-slate-200 tabular-nums shrink-0">
                    {formatPct(alloc.overallFulfillmentPct)}
                  </span>
                </button>
              );
            })}
          </div>
        </GlassPanel>
      </aside>
      </div>
    </div>
  );
}
