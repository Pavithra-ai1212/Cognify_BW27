import type { Severity } from '../types';

export function formatNumber(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

export function formatCompact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
  return Math.round(value).toLocaleString('en-US');
}

export function formatPct(value: number): string {
  return `${value.toFixed(value % 1 === 0 ? 0 : 1)}%`;
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Recently';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const SEVERITY_STYLES: Record<
  Severity,
  {
    color: string;
    text: string;
    bg: string;
    border: string;
  }
> = {
  Critical: {
    color: '#ef4444',
    text: 'text-red-400',
    bg: 'bg-red-500/12',
    border: 'border-red-500/30',
  },
  High: {
    color: '#f59e0b',
    text: 'text-amber-400',
    bg: 'bg-amber-500/12',
    border: 'border-amber-500/30',
  },
  Medium: {
    color: '#38bdf8',
    text: 'text-sky-400',
    bg: 'bg-sky-500/12',
    border: 'border-sky-500/30',
  },
  Low: {
    color: '#10b981',
    text: 'text-emerald-400',
    bg: 'bg-emerald-500/12',
    border: 'border-emerald-500/30',
  },
};
