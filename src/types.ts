export type Severity = 'Critical' | 'High' | 'Medium' | 'Low';

export type ResourceKey = 'food' | 'water' | 'medicine' | 'rescue';

export type ResourceQuantities = Record<ResourceKey, number>;

export interface ResourceMeta {
  key: ResourceKey;
  label: string;
  shortLabel: string;
  unit: string;
  color: string;
}

export interface EmergencyAnalysis {
  severity: Severity;
  hazardType: string;
  summary: string;
  recommendedSupplies: ResourceQuantities;
  urgencyFactors: string[];
  recommendedActions: string[];
  confidenceNote: string;
  analyzedAt: string;
  modelUsed: string;
}

export interface EmergencyLocation {
  id: string;
  name: string;
  region: string;
  lat: number;
  lng: number;
  population: number;
  severity: Severity;
  hazardType: string;
  description: string;
  requirements: ResourceQuantities;
  aiAnalysis?: EmergencyAnalysis;
  reportedAt: string;
}

export interface ReliefCenter {
  id: string;
  name: string;
  code: string;
  region: string;
  lat: number;
  lng: number;
  capacityNote: string;
  active: boolean;
}

export interface InventoryItem {
  available: number;
  distributed: number;
  minReserve: number;
}

export type ResourceInventory = Record<ResourceKey, InventoryItem>;

export interface DispatchBatch {
  id: string;
  timestamp: string;
  note: string;
  locationsServed: number;
  totals: ResourceQuantities;
}

export interface AllocationBreakdown {
  severityWeight: number;
  populationFactor: number;
  nearestCenterId: string;
  nearestCenterName: string;
  distanceKm: number;
  proximityFactor: number;
  priorityScore: number;
  priorityRank: number;
}

export interface LocationAllocation {
  locationId: string;
  locationName: string;
  region: string;
  severity: Severity;
  population: number;
  breakdown: AllocationBreakdown;
  requested: ResourceQuantities;
  allocated: ResourceQuantities;
  shortfall: ResourceQuantities;
  fulfillmentPct: ResourceQuantities;
  overallFulfillmentPct: number;
  usedCriticalFloor: ResourceKey[];
  explanation: string;
  rationalePoints: string[];
}

export interface AllocationSummary {
  resourceTotals: Record<
    ResourceKey,
    {
      startingStock: number;
      totalRequested: number;
      totalAllocated: number;
      totalShortfall: number;
      remainingStock: number;
      utilizationPct: number;
      coveragePct: number;
    }
  >;
  overallCoveragePct: number;
  fullyServedLocations: number;
  partiallyServedLocations: number;
  unservedLocations: number;
  invariantsValid: boolean;
  invariantChecks: string[];
}

export interface AllocationResult {
  allocations: LocationAllocation[];
  summary: AllocationSummary;
  computedAt: string;
  algorithmVersion: string;
}

export type FacilityCategory =
  | 'relief_center'
  | 'hospital'
  | 'shelter'
  | 'supply_depot';

export type FacilityStatus =
  | 'Operational'
  | 'Limited Capacity'
  | 'Standby'
  | 'Critical Demand';

export interface ReliefFacility {
  id: string;
  name: string;
  code: string;
  category: FacilityCategory;
  region: string;
  address: string;
  lat: number;
  lng: number;
  status: FacilityStatus;
  resources: ResourceQuantities;
  capacityNote: string;
  updatedAt: string;
}

export interface AppState {
  locations: EmergencyLocation[];
  centers: ReliefCenter[];
  facilities: ReliefFacility[];
  inventory: ResourceInventory;
  dispatchHistory: DispatchBatch[];
}

export const FACILITY_CATEGORY_META: Record<
  FacilityCategory,
  {
    label: string;
    shortLabel: string;
    glyph: string;
    background: string;
    borderColor: string;
    textClass: string;
    bgClass: string;
    borderClass: string;
  }
> = {
  relief_center: {
    label: 'Relief Center',
    shortLabel: 'Relief',
    glyph: 'R',
    background: '#14b8a6',
    borderColor: '#0f766e',
    textClass: 'text-teal-300',
    bgClass: 'bg-teal-500/12',
    borderClass: 'border-teal-500/35',
  },
  hospital: {
    label: 'Hospital / Medical',
    shortLabel: 'Hospital',
    glyph: 'H',
    background: '#ef4444',
    borderColor: '#b91c1c',
    textClass: 'text-red-300',
    bgClass: 'bg-red-500/12',
    borderClass: 'border-red-500/35',
  },
  shelter: {
    label: 'Emergency Shelter',
    shortLabel: 'Shelter',
    glyph: 'S',
    background: '#f59e0b',
    borderColor: '#b45309',
    textClass: 'text-amber-300',
    bgClass: 'bg-amber-500/12',
    borderClass: 'border-amber-500/35',
  },
  supply_depot: {
    label: 'Supply Distribution Center',
    shortLabel: 'Supply',
    glyph: 'D',
    background: '#8b5cf6',
    borderColor: '#6d28d9',
    textClass: 'text-violet-300',
    bgClass: 'bg-violet-500/12',
    borderClass: 'border-violet-500/35',
  },
};

export type NavView =
  | 'dashboard'
  | 'emergencies'
  | 'inventory'
  | 'allocation'
  | 'map'
  | 'simulation';

export const RESOURCE_KEYS: ResourceKey[] = ['food', 'water', 'medicine', 'rescue'];

export const RESOURCE_META: Record<ResourceKey, ResourceMeta> = {
  food: {
    key: 'food',
    label: 'Food Ration Kits',
    shortLabel: 'Food',
    unit: 'kits',
    color: '#38bdf8',
  },
  water: {
    key: 'water',
    label: 'Drinking Water',
    shortLabel: 'Water',
    unit: 'liters',
    color: '#2dd4bf',
  },
  medicine: {
    key: 'medicine',
    label: 'Medical Supplies',
    shortLabel: 'Medicines',
    unit: 'kits',
    color: '#f59e0b',
  },
  rescue: {
    key: 'rescue',
    label: 'Rescue Gear Packs',
    shortLabel: 'Rescue',
    unit: 'units',
    color: '#a78bfa',
  },
};

export const SEVERITY_ORDER: Severity[] = ['Critical', 'High', 'Medium', 'Low'];

export const SEVERITY_WEIGHTS: Record<Severity, number> = {
  Critical: 4.0,
  High: 2.6,
  Medium: 1.5,
  Low: 1.0,
};
