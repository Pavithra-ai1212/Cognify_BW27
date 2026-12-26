/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import { Compass, Layers, Plus } from 'lucide-react';
import { AppShell } from './components/AppShell';
import { DashboardView } from './components/DashboardView';
import { EmergenciesView } from './components/EmergenciesView';
import { InventoryView } from './components/InventoryView';
import { AllocationView } from './components/AllocationView';
import { MapView } from './components/MapView';
import { GoogleMapsView } from './components/GoogleMapsView';
import { SimulationView } from './components/SimulationView';
import { GlassPanel, ToastProvider } from './components/ui';
import { runDeterministicAllocation } from './engine/allocator';
import { RESOURCE_KEYS } from './types';
import type {
  AppState,
  DispatchBatch,
  EmergencyLocation,
  FacilityStatus,
  NavView,
  ReliefFacility,
  ResourceInventory,
  ResourceKey,
  ResourceQuantities,
} from './types';
import { clearAppState, loadAppState, saveAppState } from './utils/storage';

export default function App() {
  const [state, setState] = useState<AppState>(() => loadAppState());
  const [activeView, setActiveView] = useState<NavView>('dashboard');
  const [selectedMapLocationId, setSelectedMapLocationId] = useState<string | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [mapProvider, setMapProvider] = useState<'google' | 'leaflet'>('google');
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  // Persist every state change to LocalStorage
  useEffect(() => {
    saveAppState(state);
  }, [state]);

  // Listen for Google Maps Platform quota/auth events at the top level
  useEffect(() => {
    const handleQuota = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  // Sync ReliefFlow facilities from the Express backend while keeping LocalStorage fallback
  useEffect(() => {
    let cancelled = false;
    fetch('/api/facilities')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { facilities?: ReliefFacility[] } | null) => {
        if (cancelled || !data?.facilities || data.facilities.length === 0) return;
        setState((prev) => ({
          ...prev,
          facilities: data.facilities!,
        }));
      })
      .catch(() => {
        // Keep LocalStorage facilities if server endpoint is temporarily unreachable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const availableStock = useMemo<ResourceQuantities>(
    () => ({
      food: state.inventory.food.available,
      water: state.inventory.water.available,
      medicine: state.inventory.medicine.available,
      rescue: state.inventory.rescue.available,
    }),
    [state.inventory],
  );

  // Pure deterministic allocation always stays synchronized with live locations & inventory
  const allocation = useMemo(
    () => runDeterministicAllocation(state.locations, state.centers, availableStock),
    [state.locations, state.centers, availableStock],
  );

  const criticalCount = useMemo(
    () => state.locations.filter((l) => l.severity === 'Critical').length,
    [state.locations],
  );

  const handleAddLocation = (location: EmergencyLocation) => {
    setState((prev) => ({
      ...prev,
      locations: [location, ...prev.locations],
    }));
  };

  const handleUpdateLocation = (updated: EmergencyLocation) => {
    setState((prev) => ({
      ...prev,
      locations: prev.locations.map((loc) =>
        loc.id === updated.id ? updated : loc,
      ),
    }));
  };

  const handleDeleteLocation = (id: string) => {
    setState((prev) => ({
      ...prev,
      locations: prev.locations.filter((loc) => loc.id !== id),
    }));
    if (selectedMapLocationId === id) {
      setSelectedMapLocationId(null);
    }
  };

  const handleAdjustInventory = (key: ResourceKey, newAvailable: number) => {
    const safeVal = Math.max(0, Math.round(newAvailable));
    setState((prev) => ({
      ...prev,
      inventory: {
        ...prev.inventory,
        [key]: {
          ...prev.inventory[key],
          available: safeVal,
        },
      },
    }));
  };

  const handleCommitAllocation = (note: string) => {
    const allocByLocId = new Map(
      allocation.allocations.map((a) => [a.locationId, a]),
    );

    const totals: ResourceQuantities = {
      food: allocation.summary.resourceTotals.food.totalAllocated,
      water: allocation.summary.resourceTotals.water.totalAllocated,
      medicine: allocation.summary.resourceTotals.medicine.totalAllocated,
      rescue: allocation.summary.resourceTotals.rescue.totalAllocated,
    };

    const locationsServed = allocation.allocations.filter((a) =>
      RESOURCE_KEYS.some((k) => a.allocated[k] > 0),
    ).length;

    if (locationsServed === 0) return;

    setState((prev) => {
      const nextInventory = { ...prev.inventory } as ResourceInventory;
      for (const key of RESOURCE_KEYS) {
        const deducted = Math.min(prev.inventory[key].available, totals[key]);
        nextInventory[key] = {
          ...prev.inventory[key],
          available: Math.max(0, prev.inventory[key].available - deducted),
          distributed: prev.inventory[key].distributed + deducted,
        };
      }

      // Reduce each location's remaining unmet demand by what was dispatched
      const nextLocations = prev.locations.map((loc) => {
        const alloc = allocByLocId.get(loc.id);
        if (!alloc) return loc;
        return {
          ...loc,
          requirements: {
            food: Math.max(0, loc.requirements.food - alloc.allocated.food),
            water: Math.max(0, loc.requirements.water - alloc.allocated.water),
            medicine: Math.max(0, loc.requirements.medicine - alloc.allocated.medicine),
            rescue: Math.max(0, loc.requirements.rescue - alloc.allocated.rescue),
          },
        };
      });

      const nextBatchNumber = prev.dispatchHistory.length + 1;
      const batch: DispatchBatch = {
        id: `DSP-2026-${String(nextBatchNumber).padStart(3, '0')}`,
        timestamp: new Date().toISOString(),
        note,
        locationsServed,
        totals,
      };

      return {
        ...prev,
        inventory: nextInventory,
        locations: nextLocations,
        dispatchHistory: [batch, ...prev.dispatchHistory],
      };
    });
  };

  const handleOpenOnMap = (locationId: string) => {
    setSelectedMapLocationId(locationId);
    setActiveView('map');
  };

  const handleResetData = () => {
    const fresh = clearAppState();
    setState(fresh);
    setSelectedMapLocationId(null);
  };

  const handleCreateFacility = async (
    payload: Omit<ReliefFacility, 'id' | 'updatedAt'>,
  ) => {
    let saved: ReliefFacility | null = null;
    try {
      const res = await fetch('/api/facilities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = (await res.json()) as { facility?: ReliefFacility };
        saved = data.facility ?? null;
      }
    } catch {
      // Fallback to local record if backend request fails
    }

    const record: ReliefFacility = saved ?? {
      ...payload,
      id: `fac-${Date.now()}`,
      updatedAt: new Date().toISOString(),
    };

    setState((prev) => ({
      ...prev,
      facilities: [...prev.facilities, record],
    }));
  };

  const handleUpdateFacilityStatus = async (id: string, status: FacilityStatus) => {
    setState((prev) => ({
      ...prev,
      facilities: prev.facilities.map((f) =>
        f.id === id ? { ...f, status, updatedAt: new Date().toISOString() } : f,
      ),
    }));

    try {
      await fetch(`/api/facilities/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
    } catch {
      // LocalStorage already holds the updated status
    }
  };

  const headerAction =
    activeView === 'dashboard' || activeView === 'allocation' ? (
      <button
        type="button"
        onClick={() => {
          setActiveView('emergencies');
          setCreateModalOpen(true);
        }}
        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
      >
        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        Report Emergency
      </button>
    ) : undefined;

  return (
    <ToastProvider>
      {gmpQuotaExceeded && (
        <div className="bg-amber-950/95 border-b border-amber-500/40 text-amber-100 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-300 hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 rounded"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <AppShell
        activeView={activeView}
        onSelectView={setActiveView}
        onResetData={handleResetData}
        criticalCount={criticalCount}
        headerAction={headerAction}
      >
        {activeView === 'dashboard' && (
          <DashboardView
            locations={state.locations}
            centers={state.centers}
            inventory={state.inventory}
            allocation={allocation}
            dispatchHistory={state.dispatchHistory}
            onNavigate={setActiveView}
            onSelectLocationForMap={handleOpenOnMap}
          />
        )}

        {activeView === 'emergencies' && (
          <EmergenciesView
            locations={state.locations}
            onAddLocation={handleAddLocation}
            onUpdateLocation={handleUpdateLocation}
            onDeleteLocation={handleDeleteLocation}
            onOpenOnMap={handleOpenOnMap}
            createModalOpen={createModalOpen}
            onSetCreateModalOpen={setCreateModalOpen}
          />
        )}

        {activeView === 'inventory' && (
          <InventoryView
            inventory={state.inventory}
            allocation={allocation}
            dispatchHistory={state.dispatchHistory}
            onAdjustInventory={handleAdjustInventory}
            onCommitAllocation={handleCommitAllocation}
            onNavigateToAllocation={() => setActiveView('allocation')}
          />
        )}

        {activeView === 'allocation' && (
          <AllocationView
            allocation={allocation}
            onOpenOnMap={handleOpenOnMap}
            onNavigateToInventory={() => setActiveView('inventory')}
            onNavigateToSimulation={() => setActiveView('simulation')}
          />
        )}

        {activeView === 'map' && (
          <div className="space-y-4">
            {/* Unified Map Provider Switcher Toolbar */}
            <GlassPanel
              variant="glass"
              padding="none"
              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-100">
                  {mapProvider === 'google'
                    ? 'Google Maps Live Workspace'
                    : 'OpenStreetMap Corridor View'}
                </p>
                <p className="text-xs text-slate-400 mt-0.5 truncate">
                  {mapProvider === 'google'
                    ? 'Live Places search, road routing, geolocation, and synced facilities'
                    : 'Lightweight Leaflet corridor basemap with nearest-hub straight-line links'}
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Map provider switcher"
                className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] self-start sm:self-center shrink-0"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mapProvider === 'google'}
                  onClick={() => setMapProvider('google')}
                  className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    mapProvider === 'google'
                      ? 'bg-sky-500 text-slate-950 shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Compass className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Google Maps
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mapProvider === 'leaflet'}
                  onClick={() => setMapProvider('leaflet')}
                  className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    mapProvider === 'leaflet'
                      ? 'bg-sky-500 text-slate-950 shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  OpenStreetMap
                </button>
              </div>
            </GlassPanel>

            {mapProvider === 'google' ? (
              <GoogleMapsView
                facilities={state.facilities}
                locations={state.locations}
                allocation={allocation}
                selectedEmergencyId={selectedMapLocationId}
                onSelectEmergency={setSelectedMapLocationId}
                onCreateFacility={handleCreateFacility}
                onUpdateFacilityStatus={handleUpdateFacilityStatus}
                onSwitchToLeaflet={() => setMapProvider('leaflet')}
              />
            ) : (
              <MapView
                locations={state.locations}
                centers={state.centers}
                allocation={allocation}
                selectedLocationId={selectedMapLocationId}
                onSelectLocation={setSelectedMapLocationId}
              />
            )}
          </div>
        )}

        {activeView === 'simulation' && (
          <SimulationView
            locations={state.locations}
            centers={state.centers}
            inventory={state.inventory}
            baselineAllocation={allocation}
          />
        )}
      </AppShell>
    </ToastProvider>
  );
}
