import { RESOURCE_KEYS } from '../../types';
import type {
  AllocationResult,
  EmergencyLocation,
  LocationAllocation,
  ReliefCenter,
  Severity,
} from '../../types';

export const CORRIDOR_PLATE_SIZE = 14;
export const CORRIDOR_INNER_SPAN = 10.4;
export const CORRIDOR_BASE_THICKNESS = 0.42;

export type SelectedEntity =
  | { kind: 'hub'; id: string }
  | { kind: 'zone'; id: string }
  | null;

export type CorridorArcStatus =
  | 'planned-full'
  | 'planned-partial'
  | 'planned-unserved';

export interface CorridorProjectionMeta {
  meanLat: number;
  meanLng: number;
  cosLat: number;
  minXKm: number;
  maxXKm: number;
  minYKm: number;
  maxYKm: number;
  scaleToWorld: number;
  latSpanDeg: number;
  lngSpanDeg: number;
  hasMultiplePoints: boolean;
}

export interface CorridorHub {
  id: string;
  center: ReliefCenter;
  x: number;
  z: number;
  elevation: number;
  /** Normalized 0..1 coordinates for 2D SVG rendering matching 3D XZ layout */
  nx: number;
  nz: number;
  assignedZoneCount: number;
  totalAllocatedUnits: number;
  totalRequestedUnits: number;
}

export interface CorridorZone {
  id: string;
  location: EmergencyLocation;
  allocation: LocationAllocation | null;
  x: number;
  z: number;
  elevation: number;
  /** Normalized 0..1 coordinates for 2D SVG rendering matching 3D XZ layout */
  nx: number;
  nz: number;
  heightScale: number;
  totalAllocatedUnits: number;
  totalRequestedUnits: number;
  status: CorridorArcStatus;
}

export interface CorridorArc {
  id: string;
  hubId: string;
  zoneId: string;
  hubX: number;
  hubZ: number;
  hubY: number;
  zoneX: number;
  zoneZ: number;
  zoneY: number;
  hubNx: number;
  hubNz: number;
  zoneNx: number;
  zoneNz: number;
  distanceKm: number;
  fulfillmentPct: number;
  fulfillmentRatio: number;
  totalAllocatedUnits: number;
  totalRequestedUnits: number;
  severity: Severity;
  status: CorridorArcStatus;
  /** Always true: arcs represent the live planned allocation, never completed deliveries. */
  plannedOnly: true;
}

export interface UnlocatedItem {
  kind: 'hub' | 'zone';
  id: string;
  name: string;
  region: string;
  reason: string;
}

export interface CorridorSceneData {
  hubs: CorridorHub[];
  zones: CorridorZone[];
  arcs: CorridorArc[];
  unlocated: UnlocatedItem[];
  projection: CorridorProjectionMeta;
  totalPopulation: number;
  maxPopulation: number;
}

export const CORRIDOR_SEVERITY_HEX: Record<Severity, string> = {
  Critical: '#ef4444',
  High: '#f59e0b',
  Medium: '#38bdf8',
  Low: '#10b981',
};

export const CORRIDOR_ARC_HEX: Record<CorridorArcStatus, string> = {
  'planned-full': '#2dd4bf',
  'planned-partial': '#38bdf8',
  'planned-unserved': '#64748b',
};

const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;

export function isValidCoordinate(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Deterministic, stylized procedural elevation for the raised-relief slab.
 * Gently rises eastward (inland highland silhouette) with low-amplitude contours
 * and smooth coastal taper toward the west. Not real DEM elevation data.
 */
export function sampleTerrainHeight(x: number, z: number): number {
  const half = CORRIDOR_PLATE_SIZE * 0.5;
  const u = Math.max(-1, Math.min(1, x / half));
  const v = Math.max(-1, Math.min(1, z / half));

  // Gentle east-facing ridge inspired by coastal-to-highland relief
  const highlandBias = Math.max(0, (u + 0.35) / 1.35);
  const ridgeBase = highlandBias * highlandBias * 0.38;

  // Deterministic smooth contour undulations
  const macro =
    Math.sin(x * 0.42 + 0.8) * Math.cos(z * 0.36 - 0.5) * 0.14 +
    Math.sin((x + z) * 0.28) * 0.08;
  const detail =
    Math.cos(x * 0.92 - z * 0.58) * 0.04 +
    Math.sin(z * 0.88 + 1.2) * 0.03;

  // Smooth taper right near plate borders so the slab edge stays crisp and level
  const edgeX = Math.max(0, 1 - Math.pow(Math.abs(u), 5));
  const edgeZ = Math.max(0, 1 - Math.pow(Math.abs(v), 5));
  const edgeMask = edgeX * edgeZ;

  const raw = (0.1 + ridgeBase + (macro + detail) * (0.45 + 0.55 * highlandBias)) * edgeMask;
  return Math.max(0.02, Math.min(0.82, raw + 0.04));
}

function classifyAllocationStatus(
  alloc: LocationAllocation | null,
  totalAllocated: number,
  totalRequested: number,
): CorridorArcStatus {
  if (!alloc || totalAllocated <= 0) return 'planned-unserved';
  if (totalRequested <= 0 || alloc.overallFulfillmentPct >= 99.9) {
    return 'planned-full';
  }
  return 'planned-partial';
}

function sumQuantities(quantities: Record<(typeof RESOURCE_KEYS)[number], number>): number {
  return RESOURCE_KEYS.reduce((acc, key) => acc + Math.max(0, quantities[key] || 0), 0);
}

/**
 * Projects real lat/lng coordinates into a deterministic local XZ corridor plane
 * using an equirectangular tangent approximation centered at the dataset centroid.
 * North maps to -Z, East maps to +X.
 */
export function buildCorridorSceneData(
  centers: ReliefCenter[],
  locations: EmergencyLocation[],
  allocation: AllocationResult,
): CorridorSceneData {
  const unlocated: UnlocatedItem[] = [];
  const validCenters: ReliefCenter[] = [];
  const validLocations: EmergencyLocation[] = [];

  for (const center of centers) {
    if (isValidCoordinate(center.lat, center.lng)) {
      validCenters.push(center);
    } else {
      unlocated.push({
        kind: 'hub',
        id: center.id,
        name: center.name,
        region: center.region || 'Unknown region',
        reason: 'Missing or out-of-range coordinates',
      });
    }
  }

  for (const loc of locations) {
    if (isValidCoordinate(loc.lat, loc.lng)) {
      validLocations.push(loc);
    } else {
      unlocated.push({
        kind: 'zone',
        id: loc.id,
        name: loc.name,
        region: loc.region || 'Unknown region',
        reason: 'Missing or out-of-range coordinates',
      });
    }
  }

  const allCoords = [
    ...validCenters.map((c) => ({ lat: c.lat, lng: c.lng })),
    ...validLocations.map((l) => ({ lat: l.lat, lng: l.lng })),
  ];

  const count = allCoords.length;
  const meanLat =
    count > 0 ? allCoords.reduce((sum, p) => sum + p.lat, 0) / count : 0;
  const meanLng =
    count > 0 ? allCoords.reduce((sum, p) => sum + p.lng, 0) / count : 0;
  const cosLat = Math.max(0.1, Math.cos(meanLat * DEG_TO_RAD));

  const toLocalKm = (lat: number, lng: number) => ({
    // East = +x, North = -y (so North aligns with -Z in Three.js and top in SVG)
    xKm: (lng - meanLng) * DEG_TO_RAD * EARTH_RADIUS_KM * cosLat,
    yKm: -(lat - meanLat) * DEG_TO_RAD * EARTH_RADIUS_KM,
  });

  let minXKm = 0;
  let maxXKm = 0;
  let minYKm = 0;
  let maxYKm = 0;
  let minLat = meanLat;
  let maxLat = meanLat;
  let minLng = meanLng;
  let maxLng = meanLng;

  if (count > 0) {
    const locals = allCoords.map((p) => toLocalKm(p.lat, p.lng));
    minXKm = Math.min(...locals.map((p) => p.xKm));
    maxXKm = Math.max(...locals.map((p) => p.xKm));
    minYKm = Math.min(...locals.map((p) => p.yKm));
    maxYKm = Math.max(...locals.map((p) => p.yKm));
    minLat = Math.min(...allCoords.map((p) => p.lat));
    maxLat = Math.max(...allCoords.map((p) => p.lat));
    minLng = Math.min(...allCoords.map((p) => p.lng));
    maxLng = Math.max(...allCoords.map((p) => p.lng));
  }

  const spanXKm = maxXKm - minXKm;
  const spanYKm = maxYKm - minYKm;
  const dominantSpanKm = Math.max(spanXKm, spanYKm);
  const centerKmX = (minXKm + maxXKm) * 0.5;
  const centerKmY = (minYKm + maxYKm) * 0.5;
  const hasMultiplePoints = dominantSpanKm > 0.01;
  const scaleToWorld = hasMultiplePoints
    ? CORRIDOR_INNER_SPAN / dominantSpanKm
    : 1;

  const projectPoint = (lat: number, lng: number) => {
    if (!hasMultiplePoints) {
      return { x: 0, z: 0, nx: 0.5, nz: 0.5 };
    }
    const { xKm, yKm } = toLocalKm(lat, lng);
    const x = (xKm - centerKmX) * scaleToWorld;
    const z = (yKm - centerKmY) * scaleToWorld;
    const nx = 0.5 + x / CORRIDOR_PLATE_SIZE;
    const nz = 0.5 + z / CORRIDOR_PLATE_SIZE;
    return { x, z, nx, nz };
  };

  const allocByLocId = new Map<string, LocationAllocation>(
    allocation.allocations.map((a) => [a.locationId, a]),
  );

  const hubAssignedCount = new Map<string, number>();
  const hubAllocatedSum = new Map<string, number>();
  const hubRequestedSum = new Map<string, number>();

  const maxPopulation = Math.max(
    1,
    ...validLocations.map((l) => Math.max(0, l.population || 0)),
  );
  const totalPopulation = validLocations.reduce(
    (sum, l) => sum + Math.max(0, l.population || 0),
    0,
  );

  const hubs: CorridorHub[] = validCenters.map((center) => {
    const { x, z, nx, nz } = projectPoint(center.lat, center.lng);
    const elevation = sampleTerrainHeight(x, z);
    return {
      id: center.id,
      center,
      x,
      z,
      elevation,
      nx,
      nz,
      assignedZoneCount: 0,
      totalAllocatedUnits: 0,
      totalRequestedUnits: 0,
    };
  });

  const hubById = new Map(hubs.map((h) => [h.id, h]));

  const zones: CorridorZone[] = validLocations.map((location) => {
    const alloc = allocByLocId.get(location.id) ?? null;
    const { x, z, nx, nz } = projectPoint(location.lat, location.lng);
    const elevation = sampleTerrainHeight(x, z);
    const totalAllocatedUnits = alloc ? sumQuantities(alloc.allocated) : 0;
    const totalRequestedUnits = alloc
      ? sumQuantities(alloc.requested)
      : sumQuantities(location.requirements);
    const popNorm = Math.sqrt(Math.max(0, location.population || 0) / maxPopulation);
    const heightScale = 0.55 + popNorm * 1.45;
    const status = classifyAllocationStatus(
      alloc,
      totalAllocatedUnits,
      totalRequestedUnits,
    );

    return {
      id: location.id,
      location,
      allocation: alloc,
      x,
      z,
      elevation,
      nx,
      nz,
      heightScale,
      totalAllocatedUnits,
      totalRequestedUnits,
      status,
    };
  });

  const arcs: CorridorArc[] = [];
  for (const zone of zones) {
    const alloc = zone.allocation;
    if (!alloc) continue;
    const hub = hubById.get(alloc.breakdown.nearestCenterId);
    if (!hub) continue;

    hubAssignedCount.set(hub.id, (hubAssignedCount.get(hub.id) ?? 0) + 1);
    hubAllocatedSum.set(
      hub.id,
      (hubAllocatedSum.get(hub.id) ?? 0) + zone.totalAllocatedUnits,
    );
    hubRequestedSum.set(
      hub.id,
      (hubRequestedSum.get(hub.id) ?? 0) + zone.totalRequestedUnits,
    );

    arcs.push({
      id: `${hub.id}->${zone.id}`,
      hubId: hub.id,
      zoneId: zone.id,
      hubX: hub.x,
      hubZ: hub.z,
      hubY: hub.elevation + 0.92,
      zoneX: zone.x,
      zoneZ: zone.z,
      zoneY: zone.elevation + zone.heightScale * 0.72 + 0.16,
      hubNx: hub.nx,
      hubNz: hub.nz,
      zoneNx: zone.nx,
      zoneNz: zone.nz,
      distanceKm: alloc.breakdown.distanceKm,
      fulfillmentPct: alloc.overallFulfillmentPct,
      fulfillmentRatio: Math.max(0, Math.min(1, alloc.overallFulfillmentPct / 100)),
      totalAllocatedUnits: zone.totalAllocatedUnits,
      totalRequestedUnits: zone.totalRequestedUnits,
      severity: zone.location.severity,
      status: zone.status,
      plannedOnly: true,
    });
  }

  for (const hub of hubs) {
    hub.assignedZoneCount = hubAssignedCount.get(hub.id) ?? 0;
    hub.totalAllocatedUnits = hubAllocatedSum.get(hub.id) ?? 0;
    hub.totalRequestedUnits = hubRequestedSum.get(hub.id) ?? 0;
  }

  return {
    hubs,
    zones,
    arcs,
    unlocated,
    projection: {
      meanLat,
      meanLng,
      cosLat,
      minXKm,
      maxXKm,
      minYKm,
      maxYKm,
      scaleToWorld,
      latSpanDeg: maxLat - minLat,
      lngSpanDeg: maxLng - minLng,
      hasMultiplePoints,
    },
    totalPopulation,
    maxPopulation,
  };
}
