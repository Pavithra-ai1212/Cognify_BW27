import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  FileText,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  ScanSearch,
  Search,
  Trash2,
} from 'lucide-react';
import { RESOURCE_KEYS, RESOURCE_META, SEVERITY_ORDER } from '../types';
import type {
  EmergencyAnalysis,
  EmergencyLocation,
  ResourceQuantities,
  Severity,
} from '../types';
import { formatNumber, formatTimestamp } from '../utils/format';
import { SeverityTag } from './SeverityLabel';
import { EmptyState, GlassPanel, ModalShell, useToast } from './ui';

interface EmergenciesViewProps {
  locations: EmergencyLocation[];
  onAddLocation: (location: EmergencyLocation) => void;
  onUpdateLocation: (location: EmergencyLocation) => void;
  onDeleteLocation: (id: string) => void;
  onOpenOnMap: (id: string) => void;
  createModalOpen: boolean;
  onSetCreateModalOpen: (open: boolean) => void;
}

type TriageFilter = 'all' | 'needs_triage' | 'analyzed';
type SortOption = 'severity' | 'population' | 'newest';

interface FormState {
  id: string | null;
  name: string;
  region: string;
  lat: string;
  lng: string;
  population: string;
  severity: Severity;
  hazardType: string;
  description: string;
  requirements: {
    food: string;
    water: string;
    medicine: string;
    rescue: string;
  };
  aiAnalysis?: EmergencyAnalysis;
}

const REGION_PRESETS: Array<{ label: string; region: string; lat: number; lng: number }> = [
  { label: 'Kottayam East', region: 'Kottayam', lat: 9.5916, lng: 76.5222 },
  { label: 'Palakkad Basin', region: 'Palakkad', lat: 10.7867, lng: 76.6548 },
  { label: 'Malappuram Hills', region: 'Malappuram', lat: 11.051, lng: 76.0711 },
  { label: 'Kollam Coast', region: 'Kollam', lat: 8.8932, lng: 76.6141 },
  { label: 'Idukki Valley', region: 'Idukki', lat: 9.8494, lng: 76.9808 },
];

const EMERGENCY_FORM_ID = 'rf-emergency-form';

function createEmptyForm(): FormState {
  return {
    id: null,
    name: '',
    region: '',
    lat: '10.0500',
    lng: '76.4200',
    population: '2500',
    severity: 'Medium',
    hazardType: 'Flash Flood',
    description: '',
    requirements: {
      food: '1000',
      water: '10000',
      medicine: '150',
      rescue: '25',
    },
  };
}

function formFromLocation(loc: EmergencyLocation): FormState {
  return {
    id: loc.id,
    name: loc.name,
    region: loc.region,
    lat: loc.lat.toFixed(4),
    lng: loc.lng.toFixed(4),
    population: String(loc.population),
    severity: loc.severity,
    hazardType: loc.hazardType,
    description: loc.description,
    requirements: {
      food: String(loc.requirements.food),
      water: String(loc.requirements.water),
      medicine: String(loc.requirements.medicine),
      rescue: String(loc.requirements.rescue),
    },
    aiAnalysis: loc.aiAnalysis,
  };
}

async function requestGeminiAnalysis(payload: {
  locationName: string;
  population: number;
  description: string;
}): Promise<EmergencyAnalysis> {
  const response = await fetch('/api/analyze-emergency', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await response.json().catch(() => ({}))) as {
    analysis?: EmergencyAnalysis;
    error?: string;
  };
  if (!response.ok || !data.analysis) {
    throw new Error(
      data.error ||
        `Analysis request failed (${response.status}). Please retry or classify manually.`,
    );
  }
  return data.analysis;
}

function hasSuggestionDifference(
  current: {
    severity: Severity;
    hazardType: string;
    requirements: ResourceQuantities;
  },
  analysis: EmergencyAnalysis,
): boolean {
  if (current.severity !== analysis.severity) return true;
  if (current.hazardType.trim().toLowerCase() !== analysis.hazardType.trim().toLowerCase()) {
    return true;
  }
  return RESOURCE_KEYS.some(
    (k) => current.requirements[k] !== analysis.recommendedSupplies[k],
  );
}

function useElapsedSeconds(active: boolean): number {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!active) {
      setElapsed(0);
      return;
    }
    const start = Date.now();
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  return elapsed;
}

function AnalysisLoadingBanner({ elapsedSeconds }: { elapsedSeconds: number }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-lg bg-[var(--bg-canvas)] border border-sky-400/35 p-3.5 space-y-2"
    >
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="inline-flex items-center gap-2 text-sky-300 font-medium">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
          Requesting advisory triage from Gemini…
        </span>
        <span className="inline-flex items-center gap-1 font-mono text-slate-300 tabular-nums shrink-0">
          <Clock className="w-3 h-3 text-slate-400" aria-hidden="true" />
          {elapsedSeconds}s elapsed
        </span>
      </div>
      {/* Indeterminate bar — no fabricated percentage */}
      <div
        aria-hidden="true"
        className="h-1 w-full rounded-full bg-slate-800 overflow-hidden relative"
      >
        <div className="h-full w-1/3 bg-sky-400/80 rounded-full animate-pulse" />
      </div>
      <p className="text-xs text-slate-400 leading-relaxed">
        Waiting for the server to return severity, urgency factors, and recommended 72-hour
        supplies. The first request after idle may take longer than subsequent calls.
      </p>
    </div>
  );
}

function TriageComparisonTable({
  current,
  analysis,
}: {
  current: {
    severity: Severity;
    hazardType: string;
    requirements: ResourceQuantities;
  };
  analysis: EmergencyAnalysis;
}) {
  const rows: Array<{
    label: string;
    currentVal: string;
    suggestedVal: string;
    changed: boolean;
  }> = [
    {
      label: 'Severity',
      currentVal: current.severity,
      suggestedVal: analysis.severity,
      changed: current.severity !== analysis.severity,
    },
    {
      label: 'Hazard Type',
      currentVal: current.hazardType || '—',
      suggestedVal: analysis.hazardType,
      changed:
        current.hazardType.trim().toLowerCase() !== analysis.hazardType.trim().toLowerCase(),
    },
    ...RESOURCE_KEYS.map((key) => ({
      label: `${RESOURCE_META[key].shortLabel} (${RESOURCE_META[key].unit})`,
      currentVal: formatNumber(current.requirements[key]),
      suggestedVal: formatNumber(analysis.recommendedSupplies[key]),
      changed: current.requirements[key] !== analysis.recommendedSupplies[key],
    })),
  ];

  return (
    <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[#060d19]/90">
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="border-b border-[var(--border-subtle)] bg-[#091426] text-slate-400">
            <th className="py-2 px-3 font-medium">Field</th>
            <th className="py-2 px-3 font-medium">Current (Approved)</th>
            <th className="py-2 px-3 font-medium">Gemini Advisory</th>
            <th className="py-2 px-3 font-medium text-right">Comparison</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/70">
          {rows.map((row) => (
            <tr key={row.label} className={row.changed ? 'bg-sky-500/[0.06]' : undefined}>
              <td className="py-2 px-3 text-slate-300 whitespace-nowrap">{row.label}</td>
              <td className="py-2 px-3 font-mono text-slate-200 tabular-nums whitespace-nowrap">
                {row.currentVal}
              </td>
              <td
                className={`py-2 px-3 font-mono tabular-nums whitespace-nowrap ${
                  row.changed ? 'text-sky-300 font-medium' : 'text-slate-300'
                }`}
              >
                {row.suggestedVal}
              </td>
              <td className="py-2 px-3 text-right whitespace-nowrap">
                <span className={row.changed ? 'text-amber-300 font-medium' : 'text-emerald-300'}>
                  {row.changed ? 'Differs' : 'Aligned'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TriageBriefDetails({
  current,
  analysis,
  onApply,
}: {
  current: {
    severity: Severity;
    hazardType: string;
    requirements: ResourceQuantities;
  };
  analysis: EmergencyAnalysis;
  onApply: () => void;
}) {
  const differs = hasSuggestionDifference(current, analysis);

  return (
    <div className="space-y-4">
      {/* AI Summary */}
      <div className="space-y-1">
        <p className="text-xs font-medium text-slate-400">AI-Generated Summary</p>
        <p className="text-xs text-slate-200 leading-relaxed">{analysis.summary}</p>
      </div>

      {/* Current vs Suggested Comparison */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-300">
            Current vs. Gemini Suggested Values
          </p>
          {differs ? (
            <button
              type="button"
              onClick={onApply}
              className="min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
            >
              Apply Suggestions
            </button>
          ) : (
            <span className="text-xs text-emerald-300">Current values match suggestions</span>
          )}
        </div>
        <TriageComparisonTable current={current} analysis={analysis} />
      </div>

      {/* Urgency Factors & Recommended Actions */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-slate-300">Urgency Factors</p>
          {analysis.urgencyFactors.length > 0 ? (
            <ul className="list-disc pl-4 space-y-1 text-xs text-slate-300 leading-relaxed">
              {analysis.urgencyFactors.map((factor, idx) => (
                <li key={idx}>{factor}</li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-slate-400">No urgency factors returned.</p>
          )}
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-slate-300">Recommended Actions</p>
          {analysis.recommendedActions.length > 0 ? (
            <ul className="list-disc pl-4 space-y-1 text-xs text-slate-300 leading-relaxed">
              {analysis.recommendedActions.map((action, idx) => (
                <li key={idx}>{action}</li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-slate-400">No recommended actions returned.</p>
          )}
        </div>
      </div>

      {/* Confidence Note & Provenance */}
      <div className="pt-3 border-t border-[var(--border-subtle)] space-y-1">
        <p className="text-xs font-medium text-slate-300">Confidence Note</p>
        <p className="text-xs text-slate-300 leading-relaxed">
          {analysis.confidenceNote || 'No confidence note provided by model.'}
        </p>
        <p className="text-xs text-slate-400 pt-1 tabular-nums">
          Analyzed {formatTimestamp(analysis.analyzedAt)} · Model: {analysis.modelUsed} · Advisory
          only (human-reviewed)
        </p>
      </div>
    </div>
  );
}

export function EmergenciesView({
  locations,
  onAddLocation,
  onUpdateLocation,
  onDeleteLocation,
  onOpenOnMap,
  createModalOpen,
  onSetCreateModalOpen,
}: EmergenciesViewProps) {
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [triageFilter, setTriageFilter] = useState<TriageFilter>('all');
  const [severityFilter, setSeverityFilter] = useState<'All' | Severity>('All');
  const [sortBy, setSortBy] = useState<SortOption>('severity');

  const [editingForm, setEditingForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [rowAiLoadingId, setRowAiLoadingId] = useState<string | null>(null);
  const [rowAiError, setRowAiError] = useState<{ id: string; message: string } | null>(null);
  const [expandedBriefIds, setExpandedBriefIds] = useState<Record<string, boolean>>({});
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const modalElapsed = useElapsedSeconds(aiLoading);
  const rowElapsed = useElapsedSeconds(rowAiLoadingId !== null);

  const modalOpen = createModalOpen || editingForm !== null;
  const activeForm = editingForm ?? createEmptyForm();

  const inspectedLocation = useMemo(
    () => (inspectingId ? locations.find((l) => l.id === inspectingId) ?? null : null),
    [inspectingId, locations],
  );

  const triageCounts = useMemo(() => {
    const analyzed = locations.filter((l) => Boolean(l.aiAnalysis)).length;
    const critical = locations.filter((l) => l.severity === 'Critical').length;
    return {
      all: locations.length,
      needsTriage: locations.length - analyzed,
      analyzed,
      critical,
    };
  }, [locations]);

  const filteredLocations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return locations
      .filter((loc) => {
        if (triageFilter === 'needs_triage' && loc.aiAnalysis) return false;
        if (triageFilter === 'analyzed' && !loc.aiAnalysis) return false;
        if (severityFilter !== 'All' && loc.severity !== severityFilter) return false;
        if (!q) return true;
        return (
          loc.name.toLowerCase().includes(q) ||
          loc.region.toLowerCase().includes(q) ||
          loc.hazardType.toLowerCase().includes(q) ||
          loc.description.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sortBy === 'population') {
          return b.population - a.population;
        }
        if (sortBy === 'newest') {
          return Date.parse(b.reportedAt) - Date.parse(a.reportedAt);
        }
        const sevDiff =
          SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity);
        return sevDiff !== 0 ? sevDiff : b.population - a.population;
      });
  }, [locations, search, triageFilter, severityFilter, sortBy]);

  const toggleBrief = (id: string) => {
    setExpandedBriefIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const openCreate = () => {
    setFormError(null);
    setAiError(null);
    setEditingForm(createEmptyForm());
    onSetCreateModalOpen(true);
  };

  const openEdit = (loc: EmergencyLocation) => {
    setFormError(null);
    setAiError(null);
    setEditingForm(formFromLocation(loc));
    onSetCreateModalOpen(false);
  };

  const closeModal = useCallback(() => {
    setEditingForm(null);
    setFormError(null);
    setAiError(null);
    onSetCreateModalOpen(false);
  }, [onSetCreateModalOpen]);

  const updateFormField = <K extends keyof FormState>(field: K, value: FormState[K]) => {
    setEditingForm((prev) => ({ ...(prev ?? createEmptyForm()), [field]: value }));
  };

  const updateReqField = (key: keyof FormState['requirements'], value: string) => {
    setEditingForm((prev) => {
      const base = prev ?? createEmptyForm();
      return {
        ...base,
        requirements: {
          ...base.requirements,
          [key]: value,
        },
      };
    });
  };

  const handleAnalyzeForm = async () => {
    setAiError(null);
    const description = activeForm.description.trim();
    if (description.length < 10) {
      setAiError('Enter at least 10 characters describing the field situation before analyzing.');
      return;
    }

    const population = Math.max(1, Math.round(Number(activeForm.population) || 1000));
    setAiLoading(true);
    try {
      const analysis = await requestGeminiAnalysis({
        locationName: activeForm.name.trim() || 'Unnamed location',
        population,
        description,
      });
      setEditingForm((prev) => ({
        ...(prev ?? createEmptyForm()),
        aiAnalysis: analysis,
      }));
      showToast({
        message: 'Gemini triage complete. Review the comparison before applying suggestions.',
        tone: 'success',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete Gemini analysis.';
      setAiError(msg);
      showToast({ message: msg, tone: 'error' });
    } finally {
      setAiLoading(false);
    }
  };

  const applySuggestedValuesToForm = (analysis: EmergencyAnalysis) => {
    setEditingForm((prev) => {
      const base = prev ?? createEmptyForm();
      return {
        ...base,
        severity: analysis.severity,
        hazardType: analysis.hazardType,
        requirements: {
          food: String(analysis.recommendedSupplies.food),
          water: String(analysis.recommendedSupplies.water),
          medicine: String(analysis.recommendedSupplies.medicine),
          rescue: String(analysis.recommendedSupplies.rescue),
        },
        aiAnalysis: analysis,
      };
    });
    showToast({
      message: 'Applied Gemini suggestions to the form. Save to update the emergency record.',
      tone: 'info',
    });
  };

  const handleAnalyzeCard = async (loc: EmergencyLocation) => {
    setRowAiError(null);
    setRowAiLoadingId(loc.id);
    try {
      const analysis = await requestGeminiAnalysis({
        locationName: loc.name,
        population: loc.population,
        description: loc.description,
      });
      onUpdateLocation({
        ...loc,
        aiAnalysis: analysis,
      });
      setExpandedBriefIds((prev) => ({ ...prev, [loc.id]: true }));
      showToast({
        message: `Triage brief ready for ${loc.name}. Review before applying any changes.`,
        tone: 'success',
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to analyze this emergency.';
      setRowAiError({ id: loc.id, message });
      showToast({ message, tone: 'error' });
    } finally {
      setRowAiLoadingId(null);
    }
  };

  const handleApplyCardSuggestions = (loc: EmergencyLocation) => {
    if (!loc.aiAnalysis) return;
    onUpdateLocation({
      ...loc,
      severity: loc.aiAnalysis.severity,
      hazardType: loc.aiAnalysis.hazardType,
      requirements: { ...loc.aiAnalysis.recommendedSupplies },
    });
    showToast({
      message: `Applied Gemini suggestions to ${loc.name}. Allocation plan recalculated.`,
      tone: 'success',
    });
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const name = activeForm.name.trim();
    const region = activeForm.region.trim() || 'General Sector';
    const description = activeForm.description.trim();
    const lat = Number(activeForm.lat);
    const lng = Number(activeForm.lng);
    const population = Math.round(Number(activeForm.population));

    if (!name) {
      setFormError('Location name is required.');
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      setFormError('Latitude must be a valid number between -90 and 90.');
      return;
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      setFormError('Longitude must be a valid number between -180 and 180.');
      return;
    }
    if (!Number.isFinite(population) || population < 1) {
      setFormError('Affected population must be at least 1.');
      return;
    }
    if (description.length < 10) {
      setFormError('Provide a short emergency description (at least 10 characters).');
      return;
    }

    const requirements: ResourceQuantities = {
      food: Math.max(0, Math.round(Number(activeForm.requirements.food) || 0)),
      water: Math.max(0, Math.round(Number(activeForm.requirements.water) || 0)),
      medicine: Math.max(0, Math.round(Number(activeForm.requirements.medicine) || 0)),
      rescue: Math.max(0, Math.round(Number(activeForm.requirements.rescue) || 0)),
    };

    const record: EmergencyLocation = {
      id: activeForm.id ?? `loc-${Date.now()}`,
      name,
      region,
      lat,
      lng,
      population,
      severity: activeForm.severity,
      hazardType: activeForm.hazardType.trim() || 'Emergency',
      description,
      requirements,
      aiAnalysis: activeForm.aiAnalysis,
      reportedAt: activeForm.id
        ? locations.find((l) => l.id === activeForm.id)?.reportedAt ?? new Date().toISOString()
        : new Date().toISOString(),
    };

    if (activeForm.id) {
      onUpdateLocation(record);
      showToast({ message: `Updated ${record.name}.`, tone: 'success' });
    } else {
      onAddLocation(record);
      showToast({ message: `Added ${record.name} to active response.`, tone: 'success' });
    }
    closeModal();
  };

  const formCurrentRequirements: ResourceQuantities = {
    food: Math.max(0, Math.round(Number(activeForm.requirements.food) || 0)),
    water: Math.max(0, Math.round(Number(activeForm.requirements.water) || 0)),
    medicine: Math.max(0, Math.round(Number(activeForm.requirements.medicine) || 0)),
    rescue: Math.max(0, Math.round(Number(activeForm.requirements.rescue) || 0)),
  };

  const clearAllFilters = () => {
    setSearch('');
    setTriageFilter('all');
    setSeverityFilter('All');
  };

  const hasActiveFilters =
    search.trim().length > 0 || triageFilter !== 'all' || severityFilter !== 'All';

  return (
    <div className="space-y-6">
      {/* Glass Command Toolbar: Dossier Summary, Search, Triage Tabs, Severity Filter, Sort, Primary Action */}
      <GlassPanel variant="elevated" padding="md" className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-50">
              Incident Dossiers
            </h2>
            <p className="text-xs text-slate-400 tabular-nums">
              {triageCounts.all} active {triageCounts.all === 1 ? 'dossier' : 'dossiers'} ·{' '}
              <span className={triageCounts.critical > 0 ? 'text-red-300 font-medium' : ''}>
                {triageCounts.critical} Critical
              </span>{' '}
              · {triageCounts.analyzed} Gemini analyzed · {triageCounts.needsTriage} awaiting triage
            </p>
          </div>

          <button
            type="button"
            onClick={openCreate}
            className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-sky-500 text-slate-950 font-medium text-sm hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 self-start lg:self-center"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Add Location
          </button>
        </div>

        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)]">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
            <div className="relative flex-1 max-w-md">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search village, region, or hazard..."
                aria-label="Search emergency locations"
                className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#060d19]/90 border border-[var(--border-subtle)] text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400 focus:border-sky-400"
              />
            </div>

            {/* Triage Status Filter Tabs */}
            <div
              className="flex items-center gap-1 p-1 rounded-lg bg-[#060d19]/90 border border-[var(--border-subtle)] overflow-x-auto"
              role="tablist"
              aria-label="Filter by Gemini triage status"
            >
              {(
                [
                  { id: 'all', label: `All (${triageCounts.all})` },
                  { id: 'needs_triage', label: `Needs Triage (${triageCounts.needsTriage})` },
                  { id: 'analyzed', label: `Analyzed (${triageCounts.analyzed})` },
                ] as const
              ).map((tab) => {
                const active = triageFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTriageFilter(tab.id)}
                    className={`min-h-[32px] px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                      active
                        ? 'bg-sky-500/20 text-sky-200'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Severity Filter + Sort Controls */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <label className="inline-flex items-center gap-2 text-xs text-slate-400">
              <span className="whitespace-nowrap">Severity</span>
              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value as 'All' | Severity)}
                className="h-9 px-2.5 rounded-lg bg-[#060d19]/90 border border-[var(--border-subtle)] text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <option value="All">All tiers</option>
                {SEVERITY_ORDER.map((sev) => (
                  <option key={sev} value={sev}>
                    {sev}
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-2 text-xs text-slate-400">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Sort</span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="h-9 px-2.5 rounded-lg bg-[#060d19]/90 border border-[var(--border-subtle)] text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <option value="severity">Severity (highest first)</option>
                <option value="population">Affected population</option>
                <option value="newest">Newest reported</option>
              </select>
            </label>
          </div>
        </div>
      </GlassPanel>

      {/* Location Dossier Cards Grid */}
      {filteredLocations.length === 0 ? (
        <EmptyState
          title={
            locations.length === 0
              ? 'No emergency locations reported yet'
              : 'No locations match your current filters'
          }
          description={
            locations.length === 0
              ? 'Add an affected location to run optional Gemini triage and compute deterministic relief allocation.'
              : 'Adjust the search term, triage status tab, or severity filter to view other records.'
          }
          icon={<ScanSearch className="w-5 h-5" aria-hidden="true" />}
          action={
            hasActiveFilters ? (
              <button
                type="button"
                onClick={clearAllFilters}
                className="min-h-[40px] px-4 py-2 rounded-lg text-xs font-medium bg-slate-800 border border-slate-700/70 text-slate-100 hover:bg-slate-700 transition-colors"
              >
                Clear Filters
              </button>
            ) : (
              <button
                type="button"
                onClick={openCreate}
                className="min-h-[40px] px-4 py-2 rounded-lg text-xs font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors"
              >
                Add First Location
              </button>
            )
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
          {filteredLocations.map((loc) => {
            const isAnalyzing = rowAiLoadingId === loc.id;
            const errForRow = rowAiError?.id === loc.id ? rowAiError.message : null;
            const briefExpanded = Boolean(expandedBriefIds[loc.id]);
            const differs = loc.aiAnalysis
              ? hasSuggestionDifference(loc, loc.aiAnalysis)
              : false;
            const severityBorderClass =
              loc.severity === 'Critical'
                ? '!border-red-500/35'
                : loc.severity === 'High'
                  ? '!border-amber-500/30'
                  : '';

            return (
              <GlassPanel
                key={loc.id}
                as="article"
                variant="glass"
                padding="md"
                className={`flex flex-col gap-4 h-full transition-colors hover:border-slate-500/45 ${severityBorderClass}`}
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setInspectingId(loc.id)}
                        className="font-display text-base font-semibold text-slate-50 hover:text-sky-300 transition-colors text-left truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
                      >
                        {loc.name}
                      </button>
                      <SeverityTag severity={loc.severity} />
                    </div>
                    <p className="text-xs text-slate-400 mt-1 tabular-nums">
                      {loc.region} · {loc.hazardType} · {formatNumber(loc.population)} affected ·{' '}
                      {formatTimestamp(loc.reportedAt)}
                    </p>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setInspectingId(loc.id)}
                      title="Inspect full dossier"
                      aria-label={`Inspect dossier for ${loc.name}`}
                      className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-sky-300 hover:bg-slate-800/75 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenOnMap(loc.id)}
                      title="View on map"
                      aria-label={`View ${loc.name} on map`}
                      className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-sky-300 hover:bg-slate-800/75 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      <MapPin className="w-4 h-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(loc)}
                      title="Edit location"
                      aria-label={`Edit ${loc.name}`}
                      className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/75 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      <Pencil className="w-4 h-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(loc.id)}
                      title="Delete location"
                      aria-label={`Delete ${loc.name}`}
                      className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800/75 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Fixed-height description clamp for uniform collapsed card rhythm */}
                <p className="text-sm text-slate-300 leading-relaxed line-clamp-3 min-h-[4.2rem]">
                  {loc.description}
                </p>

                {/* Approved 72-Hour Resource Demand Strip */}
                <div className="space-y-2 pt-3 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="font-medium text-slate-300">Approved 72-Hour Demand</span>
                    <span className="inline-flex items-center gap-1 text-emerald-300/90">
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                      Active in engine
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {RESOURCE_KEYS.map((key) => (
                      <div key={key} className="rounded-lg bg-[#060d19]/70 border border-slate-800/75 px-2.5 py-2">
                        <p className="text-[11px] text-slate-400">{RESOURCE_META[key].shortLabel}</p>
                        <p className="font-mono text-sm font-medium text-slate-100 tabular-nums mt-0.5">
                          {formatNumber(loc.requirements[key])}{' '}
                          <span className="font-sans text-[11px] text-slate-400">
                            {RESOURCE_META[key].unit}
                          </span>
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Consistent Triage Status Row (AI Advisory vs User-Approved Distinction) */}
                <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 min-h-[2.75rem]">
                  {loc.aiAnalysis ? (
                    <>
                      <p className="text-xs text-slate-300 min-w-0">
                        <span className="font-medium text-sky-300">Gemini advisory</span> ·{' '}
                        Suggested {loc.aiAnalysis.severity} ·{' '}
                        <span className={differs ? 'text-amber-300' : 'text-emerald-300'}>
                          {differs ? 'Differs from approved record' : 'Aligned with approved record'}
                        </span>
                      </p>
                      <button
                        type="button"
                        onClick={() => toggleBrief(loc.id)}
                        aria-expanded={briefExpanded}
                        className="inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
                      >
                        {briefExpanded ? 'Hide Triage Brief' : 'View Triage Brief'}
                        {briefExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </>
                  ) : (
                    <p className="text-xs text-slate-400">
                      Needs triage · No Gemini advisory brief recorded yet
                    </p>
                  )}
                </div>

                {/* Expandable Full Gemini Triage Brief */}
                {loc.aiAnalysis && briefExpanded && (
                  <div className="rounded-xl bg-[#07101f] border border-sky-400/25 p-4">
                    <TriageBriefDetails
                      current={loc}
                      analysis={loc.aiAnalysis}
                      onApply={() => handleApplyCardSuggestions(loc)}
                    />
                  </div>
                )}

                {isAnalyzing && <AnalysisLoadingBanner elapsedSeconds={rowElapsed} />}

                {errForRow && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg bg-red-500/10 border border-red-500/35 p-3 text-xs text-red-200"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
                    <span>{errForRow}</span>
                  </div>
                )}

                {/* Card Footer (pinned to bottom via mt-auto) */}
                {confirmDeleteId === loc.id ? (
                  <div className="mt-auto pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-red-300">
                      Remove this location from active response?
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteLocation(loc.id);
                          setConfirmDeleteId(null);
                          if (inspectingId === loc.id) setInspectingId(null);
                          showToast({
                            message: `Removed ${loc.name} from active response.`,
                            tone: 'info',
                          });
                        }}
                        className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-red-600 text-white hover:bg-red-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                      >
                        Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-slate-800 text-slate-200 hover:bg-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-auto pt-2 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs text-slate-400 tabular-nums">
                        {loc.lat.toFixed(4)}, {loc.lng.toFixed(4)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setInspectingId(loc.id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
                      >
                        <FileText className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                        Inspect Dossier
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={rowAiLoadingId !== null}
                      onClick={() => handleAnalyzeCard(loc)}
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800/85 border border-slate-700/70 text-sky-300 hover:bg-slate-800 hover:text-sky-200 disabled:opacity-60 disabled:cursor-wait transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      {isAnalyzing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {isAnalyzing
                        ? `Analyzing (${rowElapsed}s)...`
                        : loc.aiAnalysis
                          ? 'Re-analyze Report'
                          : 'Analyze with Gemini'}
                    </button>
                  </div>
                )}
              </GlassPanel>
            );
          })}
        </div>
      )}

      {/* Add / Edit Emergency Modal using shared ModalShell */}
      <ModalShell
        open={modalOpen}
        onClose={closeModal}
        size="lg"
        title={activeForm.id ? 'Edit Affected Location' : 'Report Affected Location'}
        subtitle="Gemini triage is advisory. Compare suggested values and choose whether to apply them."
        footer={
          <>
            <button
              type="button"
              onClick={closeModal}
              className="min-h-[40px] px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              Cancel
            </button>
            <button
              type="submit"
              form={EMERGENCY_FORM_ID}
              className="min-h-[40px] px-5 py-2 rounded-lg text-sm font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
            >
              {activeForm.id ? 'Save Changes' : 'Add Location'}
            </button>
          </>
        }
      >
        <form id={EMERGENCY_FORM_ID} onSubmit={handleSubmit} className="space-y-6">
          {/* Section 1: Report & Triage */}
          <section className="space-y-4">
            <div className="border-b border-[var(--border-subtle)] pb-2">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                1. Report & Triage
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Describe the field situation to optionally request an advisory Gemini assessment.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Location / Village Name</span>
                <input
                  type="text"
                  required
                  value={activeForm.name}
                  onChange={(e) => updateFormField('name', e.target.value)}
                  placeholder="e.g., Kumarakom North"
                  className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-slate-700/70 text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Region / District</span>
                <input
                  type="text"
                  value={activeForm.region}
                  onChange={(e) => updateFormField('region', e.target.value)}
                  placeholder="e.g., Kottayam"
                  className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-slate-700/70 text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </label>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-300">
                  Situation Report Description
                </span>
                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={handleAnalyzeForm}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-500/15 border border-sky-400/35 text-sky-300 hover:bg-sky-500/25 disabled:opacity-60 disabled:cursor-wait transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  {aiLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {aiLoading ? `Analyzing (${modalElapsed}s)...` : 'Analyze with Gemini'}
                </button>
              </div>
              <textarea
                rows={3}
                required
                value={activeForm.description}
                onChange={(e) => updateFormField('description', e.target.value)}
                placeholder="Describe flooding depth, trapped residents, road access, medical urgency, and water contamination..."
                className="w-full p-3 rounded-lg bg-[var(--bg-canvas)] border border-slate-700/70 text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400"
              />
            </div>

            {aiLoading && <AnalysisLoadingBanner elapsedSeconds={modalElapsed} />}

            {aiError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg bg-amber-500/10 border border-amber-500/35 p-3.5 text-xs text-amber-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
                <div className="space-y-1">
                  <p>{aiError}</p>
                  <p className="text-amber-300/90">
                    You can proceed immediately by setting severity and supply quantities manually
                    below.
                  </p>
                </div>
              </div>
            )}

            {activeForm.aiAnalysis && (
              <div className="rounded-xl bg-[var(--bg-sidebar)] border border-sky-400/30 p-4">
                <TriageBriefDetails
                  current={{
                    severity: activeForm.severity,
                    hazardType: activeForm.hazardType,
                    requirements: formCurrentRequirements,
                  }}
                  analysis={activeForm.aiAnalysis}
                  onApply={() => applySuggestedValuesToForm(activeForm.aiAnalysis!)}
                />
              </div>
            )}
          </section>

          {/* Section 2: Location & Severity */}
          <section className="space-y-4">
            <div className="border-b border-[var(--border-subtle)] pb-2">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                2. Location & Severity
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Confirm affected population, triage tier, and geographic coordinates for routing.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Affected Population</span>
                <input
                  type="number"
                  min={1}
                  required
                  value={activeForm.population}
                  onChange={(e) => updateFormField('population', e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-slate-700/70 font-mono text-sm text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Severity Tier</span>
                <select
                  value={activeForm.severity}
                  onChange={(e) => updateFormField('severity', e.target.value as Severity)}
                  className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-slate-700/70 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
                >
                  {SEVERITY_ORDER.map((sev) => (
                    <option key={sev} value={sev}>
                      {sev}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Hazard Type</span>
                <input
                  type="text"
                  value={activeForm.hazardType}
                  onChange={(e) => updateFormField('hazardType', e.target.value)}
                  placeholder="e.g., Landslide"
                  className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-slate-700/70 text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </label>
            </div>

            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">Latitude</span>
                  <input
                    type="number"
                    step="any"
                    required
                    value={activeForm.lat}
                    onChange={(e) => updateFormField('lat', e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-slate-700/70 font-mono text-sm text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-400"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">Longitude</span>
                  <input
                    type="number"
                    step="any"
                    required
                    value={activeForm.lng}
                    onChange={(e) => updateFormField('lng', e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-slate-700/70 font-mono text-sm text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-400"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-400">Quick coordinates:</span>
                {REGION_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      updateFormField('region', preset.region);
                      updateFormField('lat', preset.lat.toFixed(4));
                      updateFormField('lng', preset.lng.toFixed(4));
                    }}
                    className="min-h-[30px] px-2.5 py-1 rounded bg-slate-800/85 border border-slate-700/50 text-slate-200 hover:bg-slate-700 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Section 3: 72-Hour Demand */}
          <section className="space-y-4">
            <div className="border-b border-[var(--border-subtle)] pb-2">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                3. 72-Hour Demand
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Quantities fed directly into the deterministic allocation engine.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {RESOURCE_KEYS.map((key) => (
                <label key={key} className="block space-y-1.5">
                  <span className="text-xs text-slate-300">
                    {RESOURCE_META[key].shortLabel}{' '}
                    <span className="text-slate-400">({RESOURCE_META[key].unit})</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    required
                    value={activeForm.requirements[key]}
                    onChange={(e) => updateReqField(key, e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-slate-700/70 font-mono text-sm text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-400"
                  />
                </label>
              ))}
            </div>
          </section>

          {formError && (
            <div
              role="alert"
              className="rounded-lg bg-red-500/10 border border-red-500/35 px-3.5 py-2.5 text-xs text-red-200"
            >
              {formError}
            </div>
          )}
        </form>
      </ModalShell>

      {/* Incident Dossier Inspector Modal */}
      <ModalShell
        open={inspectedLocation !== null}
        onClose={() => setInspectingId(null)}
        size="lg"
        title={inspectedLocation ? inspectedLocation.name : 'Incident Dossier'}
        subtitle={
          inspectedLocation
            ? `${inspectedLocation.region} · ${inspectedLocation.hazardType} · Reported ${formatTimestamp(inspectedLocation.reportedAt)}`
            : undefined
        }
        footer={
          inspectedLocation ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const target = inspectedLocation;
                  setInspectingId(null);
                  onOpenOnMap(target.id);
                }}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-800 border border-slate-700/70 text-slate-100 hover:bg-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                Open on Live Map
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = inspectedLocation;
                  setInspectingId(null);
                  openEdit(target);
                }}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-800 border border-slate-700/70 text-slate-100 hover:bg-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                Edit Record
              </button>
              <button
                type="button"
                onClick={() => setInspectingId(null)}
                className="min-h-[40px] px-4 py-2 rounded-lg text-xs font-medium bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
              >
                Close Dossier
              </button>
            </>
          ) : null
        }
      >
        {inspectedLocation && (
          <div className="space-y-5">
            {/* Approved Incident Record */}
            <div className="rounded-xl bg-[#060d19]/90 border border-[var(--border-subtle)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SeverityTag severity={inspectedLocation.severity} />
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-300 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    User-Approved Record
                  </span>
                </div>
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  {inspectedLocation.lat.toFixed(4)}°N, {inspectedLocation.lng.toFixed(4)}°E ·{' '}
                  {formatNumber(inspectedLocation.population)} affected
                </span>
              </div>

              <p className="text-sm text-slate-200 leading-relaxed">
                {inspectedLocation.description}
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-800/80">
                {RESOURCE_KEYS.map((key) => (
                  <div key={key}>
                    <p className="text-[11px] text-slate-400">{RESOURCE_META[key].shortLabel}</p>
                    <p className="font-mono text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                      {formatNumber(inspectedLocation.requirements[key])}{' '}
                      <span className="font-sans text-[11px] font-normal text-slate-400">
                        {RESOURCE_META[key].unit}
                      </span>
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Gemini Advisory Section */}
            <div className="rounded-xl bg-[#07101f] border border-sky-400/25 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-sky-300">
                    Gemini Advisory Assessment
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Suggestions remain separate from approved supply requirements until applied.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={rowAiLoadingId !== null}
                  onClick={() => handleAnalyzeCard(inspectedLocation)}
                  className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-500/15 border border-sky-400/35 text-sky-300 hover:bg-sky-500/25 disabled:opacity-60 disabled:cursor-wait transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  {rowAiLoadingId === inspectedLocation.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {rowAiLoadingId === inspectedLocation.id
                    ? `Analyzing (${rowElapsed}s)...`
                    : inspectedLocation.aiAnalysis
                      ? 'Re-analyze'
                      : 'Analyze with Gemini'}
                </button>
              </div>

              {rowAiLoadingId === inspectedLocation.id && (
                <AnalysisLoadingBanner elapsedSeconds={rowElapsed} />
              )}

              {rowAiError?.id === inspectedLocation.id && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg bg-red-500/10 border border-red-500/35 p-3 text-xs text-red-200"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
                  <span>{rowAiError.message}</span>
                </div>
              )}

              {inspectedLocation.aiAnalysis ? (
                <TriageBriefDetails
                  current={inspectedLocation}
                  analysis={inspectedLocation.aiAnalysis}
                  onApply={() => handleApplyCardSuggestions(inspectedLocation)}
                />
              ) : (
                <p className="text-xs text-slate-400 leading-relaxed">
                  No Gemini triage brief has been generated for this dossier yet. Run analysis
                  above to inspect urgency factors, recommended actions, and side-by-side supply
                  comparisons.
                </p>
              )}
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
}
