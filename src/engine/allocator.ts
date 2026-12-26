import {
  RESOURCE_KEYS,
  RESOURCE_META,
  SEVERITY_WEIGHTS,
} from '../types';
import type {
  AllocationResult,
  EmergencyLocation,
  LocationAllocation,
  ReliefCenter,
  ResourceKey,
  ResourceQuantities,
} from '../types';

export const ALGORITHM_VERSION = 'RF-Det-1.0';
const CRITICAL_FLOOR_RATIO = 0.55;
const DISTANCE_DECAY_KM = 120;

export function emptyQuantities(): ResourceQuantities {
  return { food: 0, water: 0, medicine: 0, rescue: 0 };
}

/**
 * Great-circle distance between two GPS coordinates using the Haversine formula (km).
 */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function findNearestCenter(
  location: EmergencyLocation,
  centers: ReliefCenter[],
): { center: ReliefCenter | null; distanceKm: number } {
  const activeCenters = centers.filter((c) => c.active);
  const pool = activeCenters.length > 0 ? activeCenters : centers;
  if (pool.length === 0) {
    return { center: null, distanceKm: 0 };
  }

  let best = pool[0];
  let bestDist = haversineDistanceKm(location.lat, location.lng, best.lat, best.lng);

  for (let i = 1; i < pool.length; i++) {
    const candidate = pool[i];
    const dist = haversineDistanceKm(location.lat, location.lng, candidate.lat, candidate.lng);
    if (dist < bestDist || (dist === bestDist && candidate.id.localeCompare(best.id) < 0)) {
      best = candidate;
      bestDist = dist;
    }
  }

  return { center: best, distanceKm: roundTo(bestDist, 1) };
}

interface ScoredLocation {
  location: EmergencyLocation;
  severityWeight: number;
  populationFactor: number;
  nearestCenterId: string;
  nearestCenterName: string;
  distanceKm: number;
  proximityFactor: number;
  priorityScore: number;
  priorityRank: number;
}

/**
 * Deterministic, auditable resource allocation algorithm.
 *
 * Step 1: Score every affected location from severity weight, normalized population,
 *         and proximity to the nearest active relief center.
 * Step 2: For each resource independently:
 *         - Pass A (Critical Floor): Guarantee Critical zones up to 55% of demand in
 *           strict priority order while stock allows.
 *         - Pass B (Weighted Proportional): Distribute remaining stock across unmet
 *           demand weighted by (priorityScore * unmetDemand), rounded deterministically
 *           with largest-remainder allocation so zero units are over-allocated.
 * Step 3: Verify non-negativity, demand-cap, and stock-conservation invariants.
 */
export function runDeterministicAllocation(
  locations: EmergencyLocation[],
  centers: ReliefCenter[],
  availableStock: ResourceQuantities,
): AllocationResult {
  const sanitizedStock: ResourceQuantities = {
    food: Math.max(0, Math.floor(availableStock.food || 0)),
    water: Math.max(0, Math.floor(availableStock.water || 0)),
    medicine: Math.max(0, Math.floor(availableStock.medicine || 0)),
    rescue: Math.max(0, Math.floor(availableStock.rescue || 0)),
  };

  if (locations.length === 0) {
    const resourceTotals = {} as AllocationResult['summary']['resourceTotals'];
    for (const key of RESOURCE_KEYS) {
      resourceTotals[key] = {
        startingStock: sanitizedStock[key],
        totalRequested: 0,
        totalAllocated: 0,
        totalShortfall: 0,
        remainingStock: sanitizedStock[key],
        utilizationPct: 0,
        coveragePct: 100,
      };
    }
    return {
      allocations: [],
      summary: {
        resourceTotals,
        overallCoveragePct: 100,
        fullyServedLocations: 0,
        partiallyServedLocations: 0,
        unservedLocations: 0,
        invariantsValid: true,
        invariantChecks: ['No active affected locations to allocate.'],
      },
      computedAt: new Date().toISOString(),
      algorithmVersion: ALGORITHM_VERSION,
    };
  }

  const maxPopulation = Math.max(
    1,
    ...locations.map((loc) => Math.max(1, loc.population)),
  );

  // Step 1: Deterministic priority scoring
  const scored: ScoredLocation[] = locations.map((loc) => {
    const severityWeight = SEVERITY_WEIGHTS[loc.severity];
    const popNorm = Math.max(0, loc.population) / maxPopulation;
    const populationFactor = roundTo(0.6 + 0.4 * popNorm, 3);
    const { center, distanceKm } = findNearestCenter(loc, centers);
    const proximityFactor = roundTo(1 / (1 + distanceKm / DISTANCE_DECAY_KM), 3);

    // Formula: (severityWeight * 25) * populationFactor * (0.75 + 0.25 * proximityFactor)
    const rawScore =
      severityWeight * 25 * populationFactor * (0.75 + 0.25 * proximityFactor);

    return {
      location: loc,
      severityWeight,
      populationFactor,
      nearestCenterId: center ? center.id : 'none',
      nearestCenterName: center ? center.name : 'Unassigned Hub',
      distanceKm,
      proximityFactor,
      priorityScore: roundTo(rawScore, 2),
      priorityRank: 0,
    };
  });

  // Strict deterministic sort order with explicit tie-breakers
  scored.sort((a, b) => {
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    if (b.severityWeight !== a.severityWeight) return b.severityWeight - a.severityWeight;
    if (b.location.population !== a.location.population) {
      return b.location.population - a.location.population;
    }
    if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
    return a.location.id.localeCompare(b.location.id);
  });

  scored.forEach((entry, idx) => {
    entry.priorityRank = idx + 1;
  });

  // Initialize tracking structures
  const allocatedMap = new Map<string, ResourceQuantities>();
  const criticalFloorMap = new Map<string, Set<ResourceKey>>();
  for (const entry of scored) {
    allocatedMap.set(entry.location.id, emptyQuantities());
    criticalFloorMap.set(entry.location.id, new Set());
  }

  const remainingStock: ResourceQuantities = { ...sanitizedStock };

  // Step 2: Allocate each resource independently
  for (const key of RESOURCE_KEYS) {
    // Pass A: Critical minimum survival floor (55% of requested demand)
    for (const entry of scored) {
      if (entry.location.severity !== 'Critical') continue;
      if (remainingStock[key] <= 0) break;

      const demand = Math.max(0, Math.floor(entry.location.requirements[key] || 0));
      if (demand <= 0) continue;

      const floorTarget = Math.min(demand, Math.ceil(demand * CRITICAL_FLOOR_RATIO));
      const grant = Math.min(floorTarget, remainingStock[key]);
      if (grant > 0) {
        allocatedMap.get(entry.location.id)![key] += grant;
        remainingStock[key] -= grant;
        criticalFloorMap.get(entry.location.id)!.add(key);
      }
    }

    // Pass B: Iterative priority-weighted proportional allocation across unmet demand
    // Repeats if a location caps out at its exact demand so surplus redistributes cleanly.
    let guard = 0;
    while (remainingStock[key] > 0 && guard < scored.length + 2) {
      guard += 1;
      const eligible = scored
        .map((entry) => {
          const demand = Math.max(0, Math.floor(entry.location.requirements[key] || 0));
          const already = allocatedMap.get(entry.location.id)![key];
          const unmet = Math.max(0, demand - already);
          return {
            entry,
            unmet,
            weight: entry.priorityScore * unmet,
          };
        })
        .filter((item) => item.unmet > 0 && item.weight > 0);

      if (eligible.length === 0) break;

      const totalUnmet = eligible.reduce((sum, item) => sum + item.unmet, 0);
      if (remainingStock[key] >= totalUnmet) {
        // Enough stock to satisfy every remaining unmet demand
        for (const item of eligible) {
          allocatedMap.get(item.entry.location.id)![key] += item.unmet;
          remainingStock[key] -= item.unmet;
        }
        break;
      }

      const totalWeight = eligible.reduce((sum, item) => sum + item.weight, 0);
      const pool = remainingStock[key];

      const provisional = eligible.map((item) => {
        const exactShare = (item.weight / totalWeight) * pool;
        const capped = Math.min(item.unmet, exactShare);
        const whole = Math.floor(capped);
        return {
          entry: item.entry,
          unmet: item.unmet,
          whole,
          remainder: capped - whole,
          cappedOut: exactShare >= item.unmet,
        };
      });

      let grantedThisRound = 0;
      for (const p of provisional) {
        if (p.whole > 0) {
          allocatedMap.get(p.entry.location.id)![key] += p.whole;
          remainingStock[key] -= p.whole;
          grantedThisRound += p.whole;
        }
      }

      // Distribute leftover integer units via deterministic largest-remainder order
      if (remainingStock[key] > 0) {
        const candidates = provisional
          .filter((p) => {
            const demand = Math.max(0, Math.floor(p.entry.location.requirements[key] || 0));
            const cur = allocatedMap.get(p.entry.location.id)![key];
            return cur < demand;
          })
          .sort((a, b) => {
            if (b.remainder !== a.remainder) return b.remainder - a.remainder;
            return a.entry.priorityRank - b.entry.priorityRank;
          });

        for (const cand of candidates) {
          if (remainingStock[key] <= 0) break;
          const demand = Math.max(0, Math.floor(cand.entry.location.requirements[key] || 0));
          const cur = allocatedMap.get(cand.entry.location.id)![key];
          if (cur < demand) {
            allocatedMap.get(cand.entry.location.id)![key] += 1;
            remainingStock[key] -= 1;
            grantedThisRound += 1;
          }
        }
      }

      if (grantedThisRound === 0) break;
    }
  }

  // Step 3: Build transparent explanations & verify strict invariants
  let fullyServedLocations = 0;
  let partiallyServedLocations = 0;
  let unservedLocations = 0;

  const allocations: LocationAllocation[] = scored.map((entry) => {
    const requested: ResourceQuantities = {
      food: Math.max(0, Math.floor(entry.location.requirements.food || 0)),
      water: Math.max(0, Math.floor(entry.location.requirements.water || 0)),
      medicine: Math.max(0, Math.floor(entry.location.requirements.medicine || 0)),
      rescue: Math.max(0, Math.floor(entry.location.requirements.rescue || 0)),
    };
    const allocated = allocatedMap.get(entry.location.id)!;
    const shortfall = emptyQuantities();
    const fulfillmentPct = emptyQuantities();

    let totalReq = 0;
    let totalAlloc = 0;

    for (const key of RESOURCE_KEYS) {
      shortfall[key] = Math.max(0, requested[key] - allocated[key]);
      fulfillmentPct[key] =
        requested[key] === 0
          ? 100
          : roundTo((allocated[key] / requested[key]) * 100, 1);
      totalReq += requested[key];
      totalAlloc += allocated[key];
    }

    const overallFulfillmentPct =
      totalReq === 0 ? 100 : roundTo((totalAlloc / totalReq) * 100, 1);

    if (totalReq > 0 && totalAlloc === totalReq) {
      fullyServedLocations += 1;
    } else if (totalAlloc > 0) {
      partiallyServedLocations += 1;
    } else {
      unservedLocations += 1;
    }

    const usedCriticalFloor = Array.from(criticalFloorMap.get(entry.location.id)!);
    const shortKeys = RESOURCE_KEYS.filter((k) => shortfall[k] > 0);
    const rationalePoints: string[] = [
      `Ranked #${entry.priorityRank} with score ${entry.priorityScore.toFixed(1)} (${entry.location.severity} weight ${entry.severityWeight.toFixed(1)} × population factor ${entry.populationFactor.toFixed(2)} × proximity factor ${entry.proximityFactor.toFixed(2)}).`,
      `Assigned nearest hub: ${entry.nearestCenterName} (${entry.distanceKm.toFixed(1)} km road-free great-circle distance).`,
    ];

    if (usedCriticalFloor.length > 0) {
      const labels = usedCriticalFloor.map((k) => RESOURCE_META[k].shortLabel).join(', ');
      rationalePoints.push(
        `Protected by the ${Math.round(CRITICAL_FLOOR_RATIO * 100)}% Critical minimum survival floor for ${labels}.`,
      );
    }

    if (shortKeys.length === 0) {
      rationalePoints.push('All requested supply lines were fully satisfied within available inventory.');
    } else {
      const shortList = shortKeys
        .map(
          (k) =>
            `${RESOURCE_META[k].shortLabel} (-${shortfall[k].toLocaleString('en-US')} ${RESOURCE_META[k].unit})`,
        )
        .join(', ');
      rationalePoints.push(`Stock constraints left shortfalls in ${shortList}.`);
    }

    const summaryLead =
      overallFulfillmentPct >= 99.9
        ? `Fully provisioned at 100%`
        : `Provisioned at ${overallFulfillmentPct.toFixed(0)}% overall coverage`;
    const floorNote =
      entry.location.severity === 'Critical' && usedCriticalFloor.length > 0
        ? ` after receiving Critical-tier survival floor protection`
        : '';
    const explanation = `${summaryLead} (#${entry.priorityRank} priority, ${entry.location.severity} severity for ${entry.location.population.toLocaleString('en-US')} residents)${floorNote}, routed from ${entry.nearestCenterName} (${entry.distanceKm.toFixed(1)} km away).`;

    return {
      locationId: entry.location.id,
      locationName: entry.location.name,
      region: entry.location.region,
      severity: entry.location.severity,
      population: entry.location.population,
      breakdown: {
        severityWeight: entry.severityWeight,
        populationFactor: entry.populationFactor,
        nearestCenterId: entry.nearestCenterId,
        nearestCenterName: entry.nearestCenterName,
        distanceKm: entry.distanceKm,
        proximityFactor: entry.proximityFactor,
        priorityScore: entry.priorityScore,
        priorityRank: entry.priorityRank,
      },
      requested,
      allocated,
      shortfall,
      fulfillmentPct,
      overallFulfillmentPct,
      usedCriticalFloor,
      explanation,
      rationalePoints,
    };
  });

  // Step 4: Verify deterministic safety invariants
  const resourceTotals = {} as AllocationResult['summary']['resourceTotals'];
  const invariantChecks: string[] = [];
  let invariantsValid = true;
  let grandRequested = 0;
  let grandAllocated = 0;

  for (const key of RESOURCE_KEYS) {
    const totalRequested = allocations.reduce((s, a) => s + a.requested[key], 0);
    const totalAllocated = allocations.reduce((s, a) => s + a.allocated[key], 0);
    const totalShortfall = allocations.reduce((s, a) => s + a.shortfall[key], 0);
    const stockLeft = sanitizedStock[key] - totalAllocated;

    const noOverAlloc = totalAllocated <= sanitizedStock[key];
    const noDemandExceed = allocations.every((a) => a.allocated[key] <= a.requested[key] && a.allocated[key] >= 0);

    if (!noOverAlloc || !noDemandExceed || stockLeft < 0) {
      invariantsValid = false;
      invariantChecks.push(`Invariant violation detected on ${RESOURCE_META[key].label}.`);
    } else {
      invariantChecks.push(
        `${RESOURCE_META[key].shortLabel}: ${totalAllocated.toLocaleString('en-US')} / ${sanitizedStock[key].toLocaleString('en-US')} ${RESOURCE_META[key].unit} allocated (${stockLeft.toLocaleString('en-US')} remaining).`,
      );
    }

    grandRequested += totalRequested;
    grandAllocated += totalAllocated;

    resourceTotals[key] = {
      startingStock: sanitizedStock[key],
      totalRequested,
      totalAllocated,
      totalShortfall,
      remainingStock: Math.max(0, stockLeft),
      utilizationPct:
        sanitizedStock[key] === 0
          ? 0
          : roundTo((totalAllocated / sanitizedStock[key]) * 100, 1),
      coveragePct:
        totalRequested === 0
          ? 100
          : roundTo((totalAllocated / totalRequested) * 100, 1),
    };
  }

  return {
    allocations,
    summary: {
      resourceTotals,
      overallCoveragePct:
        grandRequested === 0 ? 100 : roundTo((grandAllocated / grandRequested) * 100, 1),
      fullyServedLocations,
      partiallyServedLocations,
      unservedLocations,
      invariantsValid,
      invariantChecks,
    },
    computedAt: new Date().toISOString(),
    algorithmVersion: ALGORITHM_VERSION,
  };
}
