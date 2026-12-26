import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  ControlPosition,
  InfoWindow,
  Map as GoogleMap,
  MapControl,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  ExternalLink,
  Loader2,
  LocateFixed,
  Navigation,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  FACILITY_CATEGORY_META,
  RESOURCE_KEYS,
  RESOURCE_META,
} from '../types';
import type {
  AllocationResult,
  EmergencyLocation,
  FacilityCategory,
  FacilityStatus,
  ReliefFacility,
} from '../types';
import { SEVERITY_STYLES, formatNumber, formatPct } from '../utils/format';
import { SeverityTag } from './SeverityLabel';
import { GlassPanel, ModalShell } from './ui';

const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? '').trim();
const DEFAULT_CENTER = { lat: 10.22, lng: 76.34 };
const FACILITY_CATEGORIES: FacilityCategory[] = [
  'relief_center',
  'hospital',
  'shelter',
  'supply_depot',
];
const FACILITY_STATUSES: FacilityStatus[] = [
  'Operational',
  'Limited Capacity',
  'Standby',
  'Critical Demand',
];

const QUICK_NEARBY_CHIPS: Array<{ label: string; query: string }> = [
  { label: 'Nearby Hospitals', query: 'hospital' },
  { label: 'Relief Centers', query: 'disaster relief center' },
  { label: 'Emergency Shelters', query: 'emergency shelter community hall' },
  { label: 'Pharmacies', query: 'pharmacy medical store' },
];

type SelectedTarget =
  | { kind: 'facility'; id: string }
  | { kind: 'emergency'; id: string }
  | { kind: 'nearby'; id: string };

interface NearbyPlaceItem {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  googleMapsURI?: string;
}

interface RouteStepSummary {
  instruction: string;
  distance: string;
  duration: string;
}

interface RouteSummary {
  distanceMeters: number;
  durationMillis: number;
  steps: RouteStepSummary[];
}

interface GeoDiagnostics {
  supported: boolean;
  secureContext: boolean;
  protocol: string;
  inIframe: boolean;
  policyAllows: boolean | null;
  permissionState: string;
  errorCode: number | null;
  errorLabel: string | null;
  rawMessage: string | null;
  guidance: string;
}

function detectIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function detectPermissionsPolicyGeolocation(): boolean | null {
  try {
    const doc = document as Document & {
      permissionsPolicy?: { allowsFeature?: (name: string) => boolean };
      featurePolicy?: { allowsFeature?: (name: string) => boolean };
    };
    if (typeof doc.permissionsPolicy?.allowsFeature === 'function') {
      return doc.permissionsPolicy.allowsFeature('geolocation');
    }
    if (typeof doc.featurePolicy?.allowsFeature === 'function') {
      return doc.featurePolicy.allowsFeature('geolocation');
    }
  } catch {
    // API unavailable in this browser
  }
  return null;
}

async function queryGeolocationPermissionState(): Promise<string> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unsupported';
  }
  try {
    const status = await navigator.permissions.query({
      name: 'geolocation' as PermissionName,
    });
    return status.state;
  } catch {
    return 'unavailable';
  }
}

interface GoogleMapsViewProps {
  facilities: ReliefFacility[];
  locations: EmergencyLocation[];
  allocation: AllocationResult;
  selectedEmergencyId: string | null;
  onSelectEmergency: (id: string) => void;
  onCreateFacility: (payload: Omit<ReliefFacility, 'id' | 'updatedAt'>) => Promise<void>;
  onUpdateFacilityStatus: (id: string, status: FacilityStatus) => Promise<void>;
  onSwitchToLeaflet: () => void;
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('OverQuota') ||
    msg.includes('QuotaExceeded') ||
    msg.includes('429')
  );
}

function triggerQuotaBanner() {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
}

function statusClass(status: FacilityStatus): string {
  switch (status) {
    case 'Operational':
      return 'text-emerald-300 bg-emerald-500/12 border-emerald-500/35';
    case 'Limited Capacity':
      return 'text-amber-300 bg-amber-500/12 border-amber-500/35';
    case 'Standby':
      return 'text-sky-300 bg-sky-500/12 border-sky-500/35';
    case 'Critical Demand':
      return 'text-red-300 bg-red-500/12 border-red-500/35';
  }
}

export function GoogleMapsView(props: GoogleMapsViewProps) {
  if (!GOOGLE_MAPS_API_KEY) {
    return (
      <GlassPanel variant="glass" padding="lg" className="text-center space-y-4">
        <div className="w-11 h-11 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mx-auto">
          <AlertCircle className="w-5 h-5 text-amber-400" aria-hidden="true" />
        </div>
        <div className="space-y-1.5 max-w-lg mx-auto">
          <h2 className="font-display text-lg font-semibold text-slate-50">
            Google Maps API Key Not Available
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Set <code className="font-mono text-xs text-sky-300">VITE_GOOGLE_MAPS_API_KEY</code> in
            your environment secrets to activate Google Maps, Places search, and routing. You can
            continue using the OpenStreetMap view immediately.
          </p>
        </div>
        <button
          type="button"
          onClick={props.onSwitchToLeaflet}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors"
        >
          Open OpenStreetMap View
        </button>
      </GlassPanel>
    );
  }

  return (
    <APIProvider
      apiKey={GOOGLE_MAPS_API_KEY}
      libraries={['marker', 'places', 'routes']}
      language="en"
      region="IN"
    >
      <GoogleMapsWorkspace {...props} />
    </APIProvider>
  );
}

function serializeLatLng(val: { lat: number; lng: number } | null): string {
  if (!val) return '';
  return `${val.lat.toFixed(5)},${val.lng.toFixed(5)}`;
}

/**
 * Computes driving/walking routes using the modern Routes JS class (`Route.computeRoutes`),
 * never the deprecated `DirectionsService` / `DirectionsRenderer`.
 */
function RouteLayer({
  origin,
  destination,
  travelMode,
  onRouteState,
}: {
  origin: { lat: number; lng: number } | null;
  destination: { lat: number; lng: number } | null;
  travelMode: 'DRIVING' | 'WALKING';
  onRouteState: (state: {
    loading: boolean;
    error: string | null;
    summary: RouteSummary | null;
  }) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: ReturnType<typeof google.maps.routes.Route.computeRoutes>;
  } | null>(null);
  const originRef = useRef(origin);
  const destinationRef = useRef(destination);
  const onRouteStateRef = useRef(onRouteState);

  useEffect(() => {
    originRef.current = origin;
    destinationRef.current = destination;
    onRouteStateRef.current = onRouteState;
  });

  const originKey = serializeLatLng(origin);
  const destKey = serializeLatLng(destination);

  useEffect(() => {
    if (!originKey || !destKey) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;
      inFlightRef.current = null;
      onRouteStateRef.current({ loading: false, error: null, summary: null });
      return;
    }

    if (!routesLib || !map) return;

    const requestKey = `${originKey}->${destKey}:${travelMode}`;
    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    let activePromise: ReturnType<typeof google.maps.routes.Route.computeRoutes>;

    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;

      const req: google.maps.routes.ComputeRoutesRequest = {
        origin: originRef.current!,
        destination: destinationRef.current!,
        travelMode,
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport', 'legs'],
      };
      activePromise = routesLib.Route.computeRoutes(req);
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    onRouteStateRef.current({ loading: true, error: null, summary: null });

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;

        const primary = routes?.[0];
        if (!primary) {
          onRouteStateRef.current({
            loading: false,
            error: 'No drivable route was found between the selected points.',
            summary: null,
          });
          return;
        }

        const lines = primary.createPolylines();
        lines.forEach((polyline: google.maps.Polyline) => {
          polyline.setOptions({
            strokeColor: '#38bdf8',
            strokeWeight: 5,
            strokeOpacity: 0.92,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = lines;

        if (primary.viewport) {
          map.fitBounds(primary.viewport, 48);
        }

        const steps: RouteStepSummary[] = [];
        const firstLeg = primary.legs?.[0];
        if (firstLeg?.steps) {
          for (const step of firstLeg.steps.slice(0, 12)) {
            steps.push({
              instruction: step.instructions || step.maneuver || 'Continue along route',
              distance: step.localizedValues?.distance || '',
              duration: step.localizedValues?.staticDuration || '',
            });
          }
        }

        onRouteStateRef.current({
          loading: false,
          error: null,
          summary: {
            distanceMeters: primary.distanceMeters ?? 0,
            durationMillis: primary.durationMillis ?? 0,
            steps,
          },
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        if (isQuotaError(err)) {
          triggerQuotaBanner();
        }
        console.error('Route calculation failed:', err);
        onRouteStateRef.current({
          loading: false,
          error: 'Unable to calculate route right now. Check network availability or try again.',
          summary: null,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [routesLib, map, originKey, destKey, travelMode]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
}

function FacilityPinMarker({
  facility,
  selected,
  onSelect,
  onStartDirections,
}: {
  facility: ReliefFacility;
  selected: boolean;
  onSelect: () => void;
  onStartDirections: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const meta = FACILITY_CATEGORY_META[facility.category];

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: facility.lat, lng: facility.lng }}
        title={`${facility.name} (${meta.label})`}
        zIndex={selected ? 50 : 20}
        onClick={onSelect}
      >
        <Pin
          background={meta.background}
          borderColor={selected ? '#f8fafc' : meta.borderColor}
          glyphColor="#081120"
          glyphText={meta.glyph}
          scale={selected ? 1.28 : 1.05}
        />
      </AdvancedMarker>
      {selected && marker && (
        <InfoWindow anchor={marker} maxWidth={290} onCloseClick={onSelect}>
          <div className="text-slate-900 space-y-2 p-0.5 text-xs">
            <div>
              <p className="font-semibold text-sm leading-snug">{facility.name}</p>
              <p className="text-slate-600 mt-0.5">
                {meta.label} · {facility.status}
              </p>
              <p className="text-slate-600 mt-0.5">{facility.address}</p>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1.5 border-t border-slate-200 tabular-nums">
              <span>Food: <strong>{formatNumber(facility.resources.food)}</strong></span>
              <span>Water: <strong>{formatNumber(facility.resources.water)}</strong> L</span>
              <span>Medical: <strong>{formatNumber(facility.resources.medicine)}</strong></span>
              <span>Rescue: <strong>{formatNumber(facility.resources.rescue)}</strong></span>
            </div>
            <button
              type="button"
              onClick={onStartDirections}
              className="w-full py-1.5 px-2.5 rounded bg-slate-900 text-white font-medium hover:bg-slate-800 transition-colors"
            >
              Get Directions
            </button>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function EmergencyZoneMarker({
  location,
  fulfillmentPct,
  selected,
  onSelect,
  onStartDirections,
}: {
  location: EmergencyLocation;
  fulfillmentPct: number;
  selected: boolean;
  onSelect: () => void;
  onStartDirections: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const color = SEVERITY_STYLES[location.severity].color;
  const size = location.severity === 'Critical' ? 20 : location.severity === 'High' ? 17 : 14;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: location.lat, lng: location.lng }}
        title={`${location.name} (${location.severity})`}
        zIndex={selected ? 45 : 10}
        onClick={onSelect}
      >
        <div
          className="rounded-full transition-transform"
          style={{
            width: selected ? size + 5 : size,
            height: selected ? size + 5 : size,
            backgroundColor: color,
            border: selected ? '3px solid #f8fafc' : '2px solid #081120',
            boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
          }}
        />
      </AdvancedMarker>
      {selected && marker && (
        <InfoWindow anchor={marker} maxWidth={280} onCloseClick={onSelect}>
          <div className="text-slate-900 space-y-1.5 p-0.5 text-xs">
            <p className="font-semibold text-sm leading-snug">{location.name}</p>
            <p className="text-slate-600">
              {location.severity} · {location.hazardType} · {formatNumber(location.population)} people
            </p>
            <p className="text-slate-700 tabular-nums">
              Allocation fulfillment: <strong>{formatPct(fulfillmentPct)}</strong>
            </p>
            <button
              type="button"
              onClick={onStartDirections}
              className="w-full py-1.5 px-2.5 rounded bg-slate-900 text-white font-medium hover:bg-slate-800 transition-colors"
            >
              Directions to Zone
            </button>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function NearbyPlaceMarker({
  place,
  selected,
  onSelect,
  onStartDirections,
}: {
  place: NearbyPlaceItem;
  selected: boolean;
  onSelect: () => void;
  onStartDirections: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: place.lat, lng: place.lng }}
        title={place.name}
        zIndex={selected ? 55 : 15}
        onClick={onSelect}
      >
        <Pin
          background="#0ea5e9"
          borderColor={selected ? '#f8fafc' : '#0369a1'}
          glyphColor="#ffffff"
          glyphText="+"
          scale={selected ? 1.2 : 0.95}
        />
      </AdvancedMarker>
      {selected && marker && (
        <InfoWindow anchor={marker} maxWidth={280} onCloseClick={onSelect}>
          <div className="text-slate-900 space-y-1.5 p-0.5 text-xs">
            <p className="font-semibold text-sm leading-snug">{place.name}</p>
            <p className="text-slate-600">{place.address}</p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onStartDirections}
                className="flex-1 py-1.5 px-2.5 rounded bg-slate-900 text-white font-medium hover:bg-slate-800 transition-colors"
              >
                Directions
              </button>
              {place.googleMapsURI && (
                <a
                  href={place.googleMapsURI}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="py-1.5 px-2.5 rounded border border-slate-300 text-slate-800 font-medium hover:bg-slate-100"
                >
                  Maps
                </a>
              )}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function GoogleMapsWorkspace({
  facilities,
  locations,
  allocation,
  selectedEmergencyId,
  onSelectEmergency,
  onCreateFacility,
  onUpdateFacilityStatus,
}: GoogleMapsViewProps) {
  const map = useMap();
  const placesLib = useMapsLibrary('places');

  const [visibleCategories, setVisibleCategories] = useState<Record<FacilityCategory, boolean>>({
    relief_center: true,
    hospital: true,
    shelter: true,
    supply_depot: true,
  });
  const [showEmergencies, setShowEmergencies] = useState(true);
  const [mobileTab, setMobileTab] = useState<'map' | 'details'>('map');
  const [selected, setSelected] = useState<SelectedTarget | null>(() =>
    selectedEmergencyId
      ? { kind: 'emergency', id: selectedEmergencyId }
      : facilities[0]
        ? { kind: 'facility', id: facilities[0].id }
        : null,
  );

  // Sync external emergency selection (e.g. clicking "View on Map" in Dashboard/Emergencies)
  useEffect(() => {
    if (selectedEmergencyId) {
      setSelected({ kind: 'emergency', id: selectedEmergencyId });
      setShowEmergencies(true);
      const loc = locations.find((l) => l.id === selectedEmergencyId);
      if (loc && map) {
        map.panTo({ lat: loc.lat, lng: loc.lng });
        map.setZoom(10);
      }
    }
  }, [selectedEmergencyId, locations, map]);

  // User Geolocation (strictly opt-in via button click)
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [geoDiagnostics, setGeoDiagnostics] = useState<GeoDiagnostics | null>(null);

  // Nearby Places Search (Places API New)
  const [searchQuery, setSearchQuery] = useState('');
  const [nearbyResults, setNearbyResults] = useState<NearbyPlaceItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  // Directions state
  const [routeOriginMode, setRouteOriginMode] = useState<string>('auto');
  const [routeTravelMode, setRouteTravelMode] = useState<'DRIVING' | 'WALKING'>('DRIVING');
  const [routeDestination, setRouteDestination] = useState<{
    label: string;
    lat: number;
    lng: number;
  } | null>(null);
  const [routeState, setRouteState] = useState<{
    loading: boolean;
    error: string | null;
    summary: RouteSummary | null;
  }>({ loading: false, error: null, summary: null });

  // Add Facility modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addSaving, setAddSaving] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [newFacility, setNewFacility] = useState({
    name: '',
    category: 'relief_center' as FacilityCategory,
    region: '',
    address: '',
    lat: '10.0159',
    lng: '76.3419',
    status: 'Operational' as FacilityStatus,
    food: '800',
    water: '6000',
    medicine: '120',
    rescue: '20',
    capacityNote: '',
  });

  // Lookup table (plain object to avoid any Map constructor shadowing)
  const allocLookup = useMemo(() => {
    const record: Record<string, AllocationResult['allocations'][number]> = {};
    for (const item of allocation.allocations) {
      record[item.locationId] = item;
    }
    return record;
  }, [allocation.allocations]);

  const visibleFacilities = useMemo(
    () => facilities.filter((f) => visibleCategories[f.category]),
    [facilities, visibleCategories],
  );

  const selectedFacility =
    selected?.kind === 'facility'
      ? facilities.find((f) => f.id === selected.id) ?? null
      : null;
  const selectedEmergency =
    selected?.kind === 'emergency'
      ? locations.find((l) => l.id === selected.id) ?? null
      : null;
  const selectedNearby =
    selected?.kind === 'nearby'
      ? nearbyResults.find((p) => p.id === selected.id) ?? null
      : null;

  const activeRouteOrigin = useMemo<{ lat: number; lng: number; label: string } | null>(() => {
    if (!routeDestination) return null;
    if (routeOriginMode === 'current' && userLocation) {
      return { ...userLocation, label: 'Your Current Location' };
    }
    if (routeOriginMode.startsWith('fac:')) {
      const f = facilities.find((item) => item.id === routeOriginMode.slice(4));
      if (f) return { lat: f.lat, lng: f.lng, label: f.name };
    }
    if (routeOriginMode.startsWith('loc:')) {
      const l = locations.find((item) => item.id === routeOriginMode.slice(4));
      if (l) return { lat: l.lat, lng: l.lng, label: l.name };
    }
    // Auto mode: prefer user location if granted, else primary relief hub
    if (userLocation) {
      return { ...userLocation, label: 'Your Current Location' };
    }
    const primaryHub =
      facilities.find((f) => f.category === 'relief_center' && f.lat !== routeDestination.lat) ??
      facilities[0];
    if (primaryHub) {
      return { lat: primaryHub.lat, lng: primaryHub.lng, label: primaryHub.name };
    }
    return null;
  }, [routeDestination, routeOriginMode, userLocation, facilities, locations]);

  const handleRouteState = useCallback(
    (next: { loading: boolean; error: string | null; summary: RouteSummary | null }) => {
      setRouteState(next);
    },
    [],
  );

  const handleLocateMe = async () => {
    setGeoError(null);
    setGeoDiagnostics(null);

    const supported =
      typeof navigator !== 'undefined' &&
      'geolocation' in navigator &&
      Boolean(navigator.geolocation);
    const secureContext = typeof window !== 'undefined' ? window.isSecureContext : false;
    const protocol = typeof window !== 'undefined' ? window.location.protocol : 'unknown';
    const inIframe = typeof window !== 'undefined' ? detectIframe() : false;
    const policyAllows = typeof document !== 'undefined' ? detectPermissionsPolicyGeolocation() : null;

    if (!supported) {
      const msg = 'Geolocation API is not supported in this browser.';
      setGeoError(msg);
      setGeoDiagnostics({
        supported: false,
        secureContext,
        protocol,
        inIframe,
        policyAllows,
        permissionState: 'unsupported',
        errorCode: null,
        errorLabel: 'Not supported',
        rawMessage: msg,
        guidance: 'Use a modern browser (Edge, Chrome, Firefox, or Safari) that supports navigator.geolocation.',
      });
      return;
    }

    if (!secureContext) {
      const msg = `Geolocation requires HTTPS or localhost (current protocol: ${protocol}).`;
      setGeoError(msg);
      setGeoDiagnostics({
        supported,
        secureContext,
        protocol,
        inIframe,
        policyAllows,
        permissionState: 'blocked',
        errorCode: null,
        errorLabel: 'Insecure context',
        rawMessage: msg,
        guidance: 'Open ReliefFlow AI using its https:// URL so the browser allows geolocation.',
      });
      return;
    }

    setGeoLoading(true);
    const permissionState = await queryGeolocationPermissionState();

    // Detect explicit document/iframe Permissions-Policy block before interpreting as user denial
    if (policyAllows === false) {
      const msg = 'Geolocation is disabled in this document by Permissions-Policy.';
      setGeoLoading(false);
      setGeoError(
        inIframe
          ? 'Blocked by preview iframe Permissions-Policy (not your browser site permission).'
          : 'Blocked by document Permissions-Policy header.',
      );
      setGeoDiagnostics({
        supported,
        secureContext,
        protocol,
        inIframe,
        policyAllows,
        permissionState,
        errorCode: 1,
        errorLabel: 'Permissions-Policy block',
        rawMessage: msg,
        guidance: inIframe
          ? 'This page is inside an iframe that disables geolocation. Reload after metadata permission updates or open the app directly in a separate browser tab.'
          : 'Check HTTP Permissions-Policy headers and allow geolocation=(self).',
      });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        setUserLocation(coords);
        setRouteOriginMode('current');
        setGeoError(null);
        setGeoDiagnostics(null);
        setGeoLoading(false);
        if (map) {
          map.panTo(coords);
          map.setZoom(13);
        }
      },
      (err) => {
        setGeoLoading(false);
        const rawMessage = err.message || 'No additional error message provided by browser.';
        const lowerMsg = rawMessage.toLowerCase();
        const isPolicyBlock =
          lowerMsg.includes('permissions policy') ||
          lowerMsg.includes('feature policy') ||
          lowerMsg.includes('disabled in this document');

        let errorLabel = `Error code ${err.code}`;
        let summary = `Geolocation error (Code ${err.code}): ${rawMessage}`;
        let guidance = 'Check browser and OS location settings and try again.';

        if (err.code === 1) {
          if (isPolicyBlock || (inIframe && permissionState !== 'denied')) {
            errorLabel = 'Code 1: Blocked by iframe / Permissions-Policy';
            summary = `Blocked by Permissions-Policy or iframe (Code 1): ${rawMessage}`;
            guidance =
              'Your Edge/Windows permissions may already be allowed, but the embedded iframe blocked geolocation. Refresh the preview or open the app directly in a new tab.';
          } else {
            errorLabel = 'Code 1: Permission denied';
            summary = `Permission denied (Code 1): ${rawMessage}`;
            guidance =
              'Allow location access for this site in your browser address bar settings and ensure OS location services are enabled.';
          }
        } else if (err.code === 2) {
          errorLabel = 'Code 2: Position unavailable';
          summary = `Position unavailable (Code 2): ${rawMessage}`;
          guidance =
            'Permission was not denied, but the device could not determine coordinates. Check Wi-Fi, GPS, or Windows location service availability.';
        } else if (err.code === 3) {
          errorLabel = 'Code 3: Request timed out';
          summary = `Request timed out (Code 3): ${rawMessage}`;
          guidance =
            'Permission was not denied, but the location lookup exceeded 15 seconds. Move near a window or retry.';
        }

        setGeoError(summary);
        setGeoDiagnostics({
          supported,
          secureContext,
          protocol,
          inIframe,
          policyAllows,
          permissionState,
          errorCode: err.code,
          errorLabel,
          rawMessage,
          guidance,
        });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  };

  const runNearbySearch = async (rawQuery: string) => {
    const query = rawQuery.trim();
    if (!query) return;
    if (!placesLib) {
      setSearchError('Google Places library is still loading. Try again in a moment.');
      return;
    }

    setSearchError(null);
    setSearchLoading(true);
    setHasSearched(true);

    try {
      const centerPoint = userLocation
        ? userLocation
        : map?.getCenter()
          ? { lat: map.getCenter()!.lat(), lng: map.getCenter()!.lng() }
          : DEFAULT_CENTER;

      const { places } = await placesLib.Place.searchByText({
        textQuery: query,
        fields: ['id', 'displayName', 'formattedAddress', 'location', 'googleMapsURI'],
        locationBias: {
          center: centerPoint,
          radius: 35000,
        },
        maxResultCount: 8,
        language: 'en',
      });

      const mapped: NearbyPlaceItem[] = (places ?? [])
        .filter((p) => p.location != null)
        .map((p, idx) => ({
          id: p.id || `nearby-${idx}`,
          name: p.displayName || 'Unnamed Place',
          address: p.formattedAddress || 'Address unavailable',
          lat: p.location!.lat(),
          lng: p.location!.lng(),
          googleMapsURI: p.googleMapsURI || undefined,
        }));

      setNearbyResults(mapped);

      if (mapped.length > 0 && map) {
        const bounds = new google.maps.LatLngBounds();
        mapped.forEach((item) => bounds.extend({ lat: item.lat, lng: item.lng }));
        if (userLocation) bounds.extend(userLocation);
        map.fitBounds(bounds, 56);
        setSelected({ kind: 'nearby', id: mapped[0].id });
      }
    } catch (err) {
      if (isQuotaError(err)) {
        triggerQuotaBanner();
      }
      console.error('Nearby search failed:', err);
      setSearchError('Unable to search nearby places right now. Please try again later.');
      setNearbyResults([]);
    } finally {
      setSearchLoading(false);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runNearbySearch(searchQuery);
  };

  const startDirectionsTo = (target: { label: string; lat: number; lng: number }) => {
    setRouteDestination(target);
  };

  const toggleCategory = (category: FacilityCategory) => {
    setVisibleCategories((prev) => ({
      ...prev,
      [category]: !prev[category],
    }));
  };

  const handleSubmitNewFacility = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    const lat = Number(newFacility.lat);
    const lng = Number(newFacility.lng);
    if (!newFacility.name.trim()) {
      setAddError('Facility name is required.');
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      setAddError('Enter valid latitude and longitude coordinates.');
      return;
    }

    setAddSaving(true);
    try {
      const prefix =
        newFacility.category === 'hospital'
          ? 'MD'
          : newFacility.category === 'shelter'
            ? 'SH'
            : newFacility.category === 'supply_depot'
              ? 'SD'
              : 'RC';
      await onCreateFacility({
        name: newFacility.name.trim(),
        code: `${prefix}-${String(facilities.length + 1).padStart(2, '0')}`,
        category: newFacility.category,
        region: newFacility.region.trim() || 'Regional Sector',
        address: newFacility.address.trim() || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        lat,
        lng,
        status: newFacility.status,
        resources: {
          food: Math.max(0, Math.round(Number(newFacility.food) || 0)),
          water: Math.max(0, Math.round(Number(newFacility.water) || 0)),
          medicine: Math.max(0, Math.round(Number(newFacility.medicine) || 0)),
          rescue: Math.max(0, Math.round(Number(newFacility.rescue) || 0)),
        },
        capacityNote:
          newFacility.capacityNote.trim() || 'Coordinated ReliefFlow field facility.',
      });
      setAddModalOpen(false);
      setNewFacility((prev) => ({ ...prev, name: '', address: '', capacityNote: '' }));
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Unable to save facility.');
    } finally {
      setAddSaving(false);
    }
  };

  const toggleMarkerSelection = (target: SelectedTarget) => {
    setSelected((prev) => {
      if (prev && prev.kind === target.kind && prev.id === target.id) {
        return null;
      }
      return target;
    });
    if (target.kind === 'emergency') {
      onSelectEmergency(target.id);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Search & Action Toolbar */}
      <GlassPanel variant="glass" padding="sm" className="space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <form onSubmit={handleSearchSubmit} className="flex-1 flex items-center gap-2 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search nearby relief centers, hospitals, shelters..."
                className="w-full h-10 pl-9 pr-3 rounded-lg bg-[#081120] border border-slate-700/70 text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400"
              />
            </div>
            <button
              type="submit"
              disabled={searchLoading || !searchQuery.trim()}
              className="h-10 px-4 rounded-lg text-xs font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
            >
              {searchLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              Search Nearby
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleLocateMe}
              disabled={geoLoading}
              className="h-10 px-3 rounded-lg text-xs font-medium bg-slate-800/80 border border-slate-700/60 text-slate-100 hover:bg-slate-700 transition-colors whitespace-nowrap inline-flex items-center gap-1.5"
            >
              {geoLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <LocateFixed className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
              )}
              Current Location
            </button>
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="h-10 px-3 rounded-lg text-xs font-medium bg-slate-800/80 border border-slate-700/60 text-teal-300 hover:bg-slate-700 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add Facility
            </button>
          </div>
        </div>

        {/* Quick Nearby Chips & Category Filters */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-400">Nearby:</span>
            {QUICK_NEARBY_CHIPS.map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => {
                  setSearchQuery(chip.query);
                  void runNearbySearch(chip.query);
                }}
                className="px-2.5 py-1 rounded-md text-xs text-sky-300 bg-sky-500/10 border border-sky-400/25 hover:bg-sky-500/20 transition-colors whitespace-nowrap"
              >
                {chip.label}
              </button>
            ))}
            {nearbyResults.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setNearbyResults([]);
                  setHasSearched(false);
                  if (selected?.kind === 'nearby') setSelected(null);
                }}
                className="px-2 py-1 text-xs text-slate-400 hover:text-slate-100"
              >
                Clear results
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-400">Layers:</span>
            {FACILITY_CATEGORIES.map((cat) => {
              const meta = FACILITY_CATEGORY_META[cat];
              const active = visibleCategories[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => toggleCategory(cat)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                    active
                      ? `${meta.bgClass} ${meta.textClass} ${meta.borderClass}`
                      : 'bg-slate-900/50 text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: active ? meta.background : '#475569' }}
                    aria-hidden="true"
                  />
                  {meta.shortLabel}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setShowEmergencies((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                showEmergencies
                  ? 'bg-red-500/10 text-red-300 border-red-500/30'
                  : 'bg-slate-900/50 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              Emergencies
            </button>
          </div>
        </div>

        {(geoError || searchError) && (
          <div className="flex items-start gap-2.5 rounded-lg bg-amber-500/10 border border-amber-500/35 px-3 py-2.5 text-xs text-amber-200">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
            <div className="space-y-1.5 min-w-0 flex-1">
              <p className="font-medium leading-relaxed">{geoError || searchError}</p>
              {geoDiagnostics && (
                <>
                  <p className="text-amber-100/90 leading-relaxed">{geoDiagnostics.guidance}</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 pt-1.5 border-t border-amber-500/20 font-mono text-[11px] text-amber-200/85">
                    <span>Code: {geoDiagnostics.errorCode ?? 'none'}</span>
                    <span>Permission: {geoDiagnostics.permissionState}</span>
                    <span>HTTPS: {geoDiagnostics.secureContext ? 'yes' : 'no'} ({geoDiagnostics.protocol})</span>
                    <span>Iframe: {geoDiagnostics.inIframe ? 'yes' : 'no'}</span>
                    <span>
                      Policy:{' '}
                      {geoDiagnostics.policyAllows === null
                        ? 'unknown'
                        : geoDiagnostics.policyAllows
                          ? 'allowed'
                          : 'blocked'}
                    </span>
                    <span>API: {geoDiagnostics.supported ? 'supported' : 'missing'}</span>
                  </div>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setGeoError(null);
                setGeoDiagnostics(null);
                setSearchError(null);
              }}
              className="p-0.5 rounded text-amber-300/80 hover:text-amber-100 shrink-0"
              aria-label="Dismiss alert"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </GlassPanel>

      {/* Mobile / Tablet View Toggle (keeps desktop side-by-side layout intact) */}
      <div
        role="tablist"
        aria-label="Map workspace view"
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
          Details & Controls ({visibleFacilities.length})
        </button>
      </div>

      {/* Main Map + Inspector Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Google Map Canvas (solid wrapper avoids backdrop-filter over map tiles; explicit height prevents collapse) */}
        <GlassPanel
          variant="solid"
          padding="none"
          className={`lg:col-span-8 overflow-hidden flex-col ${
            mobileTab === 'map' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="relative w-full h-[55vh] min-h-[420px] lg:h-[640px]">
            <GoogleMap
              defaultCenter={DEFAULT_CENTER}
              defaultZoom={8}
              mapId="DEMO_MAP_ID"
              gestureHandling="greedy"
              streetViewControl={false}
              mapTypeControl={true}
              fullscreenControl={true}
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              style={{ width: '100%', height: '100%' }}
            >
              {visibleFacilities.map((facility) => (
                <FacilityPinMarker
                  key={facility.id}
                  facility={facility}
                  selected={selected?.kind === 'facility' && selected.id === facility.id}
                  onSelect={() => toggleMarkerSelection({ kind: 'facility', id: facility.id })}
                  onStartDirections={() =>
                    startDirectionsTo({
                      label: facility.name,
                      lat: facility.lat,
                      lng: facility.lng,
                    })
                  }
                />
              ))}

              {showEmergencies &&
                locations.map((loc) => (
                  <EmergencyZoneMarker
                    key={loc.id}
                    location={loc}
                    fulfillmentPct={allocLookup[loc.id]?.overallFulfillmentPct ?? 0}
                    selected={selected?.kind === 'emergency' && selected.id === loc.id}
                    onSelect={() => toggleMarkerSelection({ kind: 'emergency', id: loc.id })}
                    onStartDirections={() =>
                      startDirectionsTo({
                        label: loc.name,
                        lat: loc.lat,
                        lng: loc.lng,
                      })
                    }
                  />
                ))}

              {nearbyResults.map((place) => (
                <NearbyPlaceMarker
                  key={place.id}
                  place={place}
                  selected={selected?.kind === 'nearby' && selected.id === place.id}
                  onSelect={() => toggleMarkerSelection({ kind: 'nearby', id: place.id })}
                  onStartDirections={() =>
                    startDirectionsTo({
                      label: place.name,
                      lat: place.lat,
                      lng: place.lng,
                    })
                  }
                />
              ))}

              {userLocation && (
                <AdvancedMarker position={userLocation} title="Your current location" zIndex={60}>
                  <div
                    className="relative flex items-center justify-center w-8 h-8"
                    aria-label="Current location"
                  >
                    <span
                      className="absolute inset-0 rounded-full bg-blue-500/25 border border-blue-400/50"
                      aria-hidden="true"
                    />
                    <span
                      className="relative w-4 h-4 rounded-full bg-blue-600 border-2 border-white shadow-lg"
                      aria-hidden="true"
                    />
                  </div>
                </AdvancedMarker>
              )}

              <MapControl position={ControlPosition.RIGHT_BOTTOM}>
                <div className="mr-2.5 mb-2 flex flex-col items-end gap-2">
                  <button
                    type="button"
                    onClick={handleLocateMe}
                    disabled={geoLoading}
                    aria-label="Center map on my current location"
                    aria-busy={geoLoading}
                    title={geoLoading ? 'Fetching current location...' : 'Show my current location'}
                    className="h-10 min-w-[40px] px-2.5 sm:px-3.5 rounded-lg bg-[#0F1B2E]/95 border border-sky-400/60 text-slate-50 shadow-xl backdrop-blur-sm hover:bg-[#172844] hover:border-sky-300 active:scale-[0.98] disabled:opacity-75 disabled:cursor-wait transition-all inline-flex items-center justify-center gap-2 text-xs font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  >
                    {geoLoading ? (
                      <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" aria-hidden="true" />
                    ) : (
                      <LocateFixed
                        className={`w-4 h-4 shrink-0 ${userLocation ? 'text-blue-400' : 'text-sky-400'}`}
                        aria-hidden="true"
                      />
                    )}
                    <span className="hidden sm:inline">
                      {geoLoading ? 'Locating...' : 'Current Location'}
                    </span>
                  </button>
                </div>
              </MapControl>

              <RouteLayer
                origin={activeRouteOrigin}
                destination={routeDestination}
                travelMode={routeTravelMode}
                onRouteState={handleRouteState}
              />
            </GoogleMap>

            {geoError && (
              <div
                role="alert"
                className="absolute bottom-4 left-3 right-16 sm:right-auto sm:max-w-md z-10 flex items-start gap-2 rounded-lg bg-[#0F1B2E]/95 border border-amber-500/50 px-3 py-2.5 text-xs text-amber-200 shadow-2xl backdrop-blur-sm"
              >
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="flex-1 min-w-0 space-y-1">
                  <p className="font-medium leading-snug">
                    {geoDiagnostics?.errorLabel ?? 'Location error'}
                  </p>
                  <p className="text-amber-100/85 leading-relaxed">
                    {geoDiagnostics?.rawMessage ?? geoError}
                  </p>
                  {geoDiagnostics && (
                    <p className="font-mono text-[10px] text-amber-200/80">
                      code={geoDiagnostics.errorCode ?? 'n/a'} · perm={geoDiagnostics.permissionState} · iframe={geoDiagnostics.inIframe ? 'yes' : 'no'} · policy={geoDiagnostics.policyAllows === null ? 'unknown' : geoDiagnostics.policyAllows ? 'allow' : 'block'}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setGeoError(null);
                    setGeoDiagnostics(null);
                  }}
                  className="p-0.5 rounded text-amber-300/80 hover:text-amber-100 shrink-0"
                  aria-label="Dismiss location error"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
          <div className="px-4 py-2 border-t border-[var(--border-subtle)] text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-2">
            <span>
              ReliefFlow field facilities are synced with the Express backend. Nearby search results come live from Google Places.
            </span>
            <span>For planning reference only; follow official emergency dispatch guidance.</span>
          </div>
        </GlassPanel>

        {/* Right Side Inspector */}
        <aside
          className={`lg:col-span-4 flex-col gap-4 min-w-0 ${
            mobileTab === 'details' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {/* Selected Marker Details Card */}
          <GlassPanel variant="glass" padding="md" className="space-y-4">
            {selectedFacility && (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p
                      className={`text-xs font-medium ${FACILITY_CATEGORY_META[selectedFacility.category].textClass}`}
                    >
                      {FACILITY_CATEGORY_META[selectedFacility.category].label} · {selectedFacility.code}
                    </p>
                    <h2 className="font-display text-lg font-semibold text-slate-50 mt-0.5 leading-snug">
                      {selectedFacility.name}
                    </h2>
                    <p className="text-xs text-slate-400 mt-1">{selectedFacility.address}</p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap shrink-0 ${statusClass(selectedFacility.status)}`}
                  >
                    {selectedFacility.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  {RESOURCE_KEYS.map((key) => (
                    <div
                      key={key}
                      className="rounded-lg bg-[#081120] border border-slate-800 px-3 py-2"
                    >
                      <p className="text-slate-400">{RESOURCE_META[key].shortLabel}</p>
                      <p className="font-mono text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                        {formatNumber(selectedFacility.resources[key])}{' '}
                        <span className="font-sans text-[11px] font-normal text-slate-400">
                          {RESOURCE_META[key].unit}
                        </span>
                      </p>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2 text-xs pt-1">
                  <label htmlFor="facility-status-select" className="text-slate-400 shrink-0">
                    Status
                  </label>
                  <select
                    id="facility-status-select"
                    value={selectedFacility.status}
                    onChange={(e) =>
                      void onUpdateFacilityStatus(
                        selectedFacility.id,
                        e.target.value as FacilityStatus,
                      )
                    }
                    className="flex-1 h-8 px-2 rounded-md bg-[#081120] border border-slate-700/70 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
                  >
                    {FACILITY_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  {selectedFacility.capacityNote}
                </p>

                <button
                  type="button"
                  onClick={() =>
                    startDirectionsTo({
                      label: selectedFacility.name,
                      lat: selectedFacility.lat,
                      lng: selectedFacility.lng,
                    })
                  }
                  className="w-full h-9 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors inline-flex items-center justify-center gap-1.5"
                >
                  <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                  Directions to Facility
                </button>
              </>
            )}

            {selectedEmergency && (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-slate-400 font-mono tabular-nums">
                      Priority #{allocLookup[selectedEmergency.id]?.breakdown.priorityRank ?? '-'} ·{' '}
                      {selectedEmergency.region}
                    </p>
                    <h2 className="font-display text-lg font-semibold text-slate-50 mt-0.5 leading-snug">
                      {selectedEmergency.name}
                    </h2>
                    <p className="text-xs text-slate-400 mt-1 tabular-nums">
                      {selectedEmergency.hazardType} · {formatNumber(selectedEmergency.population)} affected
                    </p>
                  </div>
                  <SeverityTag severity={selectedEmergency.severity} />
                </div>

                {allocLookup[selectedEmergency.id] && (
                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300 font-medium">Allocation Coverage</span>
                      <span className="font-mono text-sky-300 tabular-nums">
                        {formatPct(allocLookup[selectedEmergency.id].overallFulfillmentPct)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {RESOURCE_KEYS.map((key) => (
                        <div
                          key={key}
                          className="rounded-lg bg-[#081120] border border-slate-800 px-2.5 py-1.5 tabular-nums"
                        >
                          <span className="text-slate-400 block">{RESOURCE_META[key].shortLabel}</span>
                          <span className="font-mono text-slate-100">
                            {formatNumber(allocLookup[selectedEmergency.id].allocated[key])} /{' '}
                            {formatNumber(allocLookup[selectedEmergency.id].requested[key])}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() =>
                    startDirectionsTo({
                      label: selectedEmergency.name,
                      lat: selectedEmergency.lat,
                      lng: selectedEmergency.lng,
                    })
                  }
                  className="w-full h-9 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors inline-flex items-center justify-center gap-1.5"
                >
                  <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                  Directions to Zone
                </button>
              </>
            )}

            {selectedNearby && (
              <>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-sky-400">Live Google Places Result</p>
                  <h2 className="font-display text-lg font-semibold text-slate-50 leading-snug">
                    {selectedNearby.name}
                  </h2>
                  <p className="text-xs text-slate-400">{selectedNearby.address}</p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      startDirectionsTo({
                        label: selectedNearby.name,
                        lat: selectedNearby.lat,
                        lng: selectedNearby.lng,
                      })
                    }
                    className="flex-1 h-9 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors inline-flex items-center justify-center gap-1.5"
                  >
                    <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                    Directions
                  </button>
                  {selectedNearby.googleMapsURI && (
                    <a
                      href={selectedNearby.googleMapsURI}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-9 px-3 rounded-lg bg-slate-800 border border-slate-700/60 text-xs text-slate-100 hover:bg-slate-700 inline-flex items-center gap-1.5"
                    >
                      Open
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </>
            )}

            {!selectedFacility && !selectedEmergency && !selectedNearby && (
              <p className="text-xs text-slate-400 leading-relaxed">
                Click any facility, emergency zone, or nearby search marker to inspect its address,
                available resources, operational status, and routing options.
              </p>
            )}
          </GlassPanel>

          {/* Directions Panel */}
          {routeDestination && (
            <GlassPanel variant="glass" padding="sm" className="!border-sky-400/35 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-sky-300">Route Directions</p>
                  <p className="text-sm font-semibold text-slate-100 truncate">
                    To: {routeDestination.label}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRouteDestination(null)}
                  className="p-1 rounded text-slate-400 hover:text-white"
                  aria-label="Clear route"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 text-xs">
                <select
                  aria-label="Route starting point"
                  value={routeOriginMode}
                  onChange={(e) => setRouteOriginMode(e.target.value)}
                  className="h-8 px-2 rounded-md bg-[#081120] border border-slate-700/70 text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
                >
                  <option value="auto">
                    Auto ({userLocation ? 'Current Location' : 'Nearest Relief Hub'})
                  </option>
                  {userLocation && <option value="current">Your Current Location</option>}
                  {facilities.map((f) => (
                    <option key={f.id} value={`fac:${f.id}`}>
                      From: {f.name}
                    </option>
                  ))}
                  {locations.map((l) => (
                    <option key={l.id} value={`loc:${l.id}`}>
                      From: {l.name}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#081120] border border-slate-700/60">
                  {(['DRIVING', 'WALKING'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setRouteTravelMode(mode)}
                      className={`flex-1 py-1 rounded text-xs font-medium transition-colors ${
                        routeTravelMode === mode
                          ? 'bg-sky-500/20 text-sky-200'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {mode === 'DRIVING' ? 'Driving' : 'Walking'}
                    </button>
                  ))}
                </div>
              </div>

              {routeState.loading && (
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" aria-hidden="true" />
                  Calculating route via Google Routes...
                </div>
              )}

              {routeState.error && (
                <p className="text-xs text-amber-300">{routeState.error}</p>
              )}

              {routeState.summary && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs rounded-lg bg-[#081120] border border-slate-800 px-3 py-2 font-mono tabular-nums">
                    <span className="text-slate-100">
                      {(routeState.summary.distanceMeters / 1000).toFixed(1)} km
                    </span>
                    <span className="text-sky-300">
                      {Math.max(1, Math.round(routeState.summary.durationMillis / 60000))} min est.
                    </span>
                  </div>
                  {routeState.summary.steps.length > 0 && (
                    <ol className="max-h-36 overflow-y-auto space-y-1.5 text-[11px] text-slate-300 pr-1 list-decimal pl-4">
                      {routeState.summary.steps.map((step, i) => (
                        <li key={i} className="leading-snug">
                          <span>{step.instruction}</span>
                          {step.distance && (
                            <span className="text-slate-400 font-mono ml-1 tabular-nums">
                              ({step.distance})
                            </span>
                          )}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}
            </GlassPanel>
          )}

          {/* Directory: Nearby Results or Facilities */}
          <GlassPanel variant="glass" padding="none" className="overflow-hidden flex-1 flex flex-col">
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                {nearbyResults.length > 0
                  ? `Nearby Results (${nearbyResults.length})`
                  : `Relief Facilities (${visibleFacilities.length})`}
              </h3>
            </div>
            <div className="overflow-y-auto max-h-[250px] divide-y divide-slate-800/70">
              {nearbyResults.length > 0 ? (
                nearbyResults.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    onClick={() => {
                      setSelected({ kind: 'nearby', id: place.id });
                      if (map) {
                        map.panTo({ lat: place.lat, lng: place.lng });
                        map.setZoom(14);
                      }
                    }}
                    className={`w-full px-4 py-2.5 text-left text-xs transition-colors ${
                      selected?.kind === 'nearby' && selected.id === place.id
                        ? 'bg-sky-500/15'
                        : 'hover:bg-slate-800/40'
                    }`}
                  >
                    <p className="font-medium text-slate-100 truncate">{place.name}</p>
                    <p className="text-slate-400 truncate mt-0.5">{place.address}</p>
                  </button>
                ))
              ) : hasSearched && !searchLoading ? (
                <p className="p-4 text-xs text-slate-400">
                  No nearby locations found for that search query.
                </p>
              ) : (
                visibleFacilities.map((f) => {
                  const meta = FACILITY_CATEGORY_META[f.category];
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setSelected({ kind: 'facility', id: f.id });
                        if (map) {
                          map.panTo({ lat: f.lat, lng: f.lng });
                          map.setZoom(12);
                        }
                      }}
                      className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                        selected?.kind === 'facility' && selected.id === f.id
                          ? 'bg-sky-500/15'
                          : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-100 truncate">{f.name}</p>
                        <p className={`${meta.textClass} truncate mt-0.5`}>
                          {meta.shortLabel} · {f.status}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400 shrink-0">
                        {f.code}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </GlassPanel>
        </aside>
      </div>

      {/* Add Facility Modal */}
      <ModalShell
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        size="md"
        title="Add Relief Facility"
        footer={
          <>
            <button
              type="button"
              onClick={() => setAddModalOpen(false)}
              className="min-h-[40px] px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="rf-add-facility-form"
              disabled={addSaving}
              className="min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
            >
              {addSaving ? 'Saving...' : 'Save Facility'}
            </button>
          </>
        }
      >
        <form id="rf-add-facility-form" onSubmit={handleSubmitNewFacility} className="space-y-4 text-xs">
              <label className="block space-y-1">
                <span className="text-slate-300 font-medium">Facility Name</span>
                <input
                  type="text"
                  required
                  value={newFacility.name}
                  onChange={(e) => setNewFacility((p) => ({ ...p, name: e.target.value }))}
                  placeholder="e.g., Palakkad Relief Center"
                  className="w-full h-9 px-3 rounded-lg bg-[#081120] border border-slate-700/70 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-slate-300 font-medium">Category</span>
                  <select
                    value={newFacility.category}
                    onChange={(e) =>
                      setNewFacility((p) => ({
                        ...p,
                        category: e.target.value as FacilityCategory,
                      }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg bg-[#081120] border border-slate-700/70 text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
                  >
                    {FACILITY_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {FACILITY_CATEGORY_META[cat].label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-slate-300 font-medium">Status</span>
                  <select
                    value={newFacility.status}
                    onChange={(e) =>
                      setNewFacility((p) => ({
                        ...p,
                        status: e.target.value as FacilityStatus,
                      }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg bg-[#081120] border border-slate-700/70 text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
                  >
                    {FACILITY_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-slate-300 font-medium">Address / Sector</span>
                <input
                  type="text"
                  value={newFacility.address}
                  onChange={(e) => setNewFacility((p) => ({ ...p, address: e.target.value }))}
                  placeholder="Sector / landmark description"
                  className="w-full h-9 px-3 rounded-lg bg-[#081120] border border-slate-700/70 text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-slate-300 font-medium">Latitude</span>
                  <input
                    type="number"
                    step="any"
                    required
                    value={newFacility.lat}
                    onChange={(e) => setNewFacility((p) => ({ ...p, lat: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg bg-[#081120] border border-slate-700/70 font-mono text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-400"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-slate-300 font-medium">Longitude</span>
                  <input
                    type="number"
                    step="any"
                    required
                    value={newFacility.lng}
                    onChange={(e) => setNewFacility((p) => ({ ...p, lng: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg bg-[#081120] border border-slate-700/70 font-mono text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-400"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {(['food', 'water', 'medicine', 'rescue'] as const).map((k) => (
                  <label key={k} className="block space-y-1">
                    <span className="text-slate-400">{RESOURCE_META[k].shortLabel}</span>
                    <input
                      type="number"
                      min={0}
                      value={newFacility[k]}
                      onChange={(e) => setNewFacility((p) => ({ ...p, [k]: e.target.value }))}
                      className="w-full h-9 px-2.5 rounded-lg bg-[#081120] border border-slate-700/70 font-mono text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-400"
                    />
                  </label>
                ))}
              </div>

              {addError && (
                <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/35 rounded-lg px-3 py-2">
                  {addError}
                </p>
              )}

        </form>
      </ModalShell>
    </div>
  );
}
