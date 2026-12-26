interface ThresholdBarProps {
  /** Primary fill percentage (0-100). */
  valuePct: number;
  /** Optional secondary track percentage shown behind primary fill (e.g., total available capacity). */
  secondaryPct?: number;
  /** Optional minimum reserve threshold marker position (0-100). */
  thresholdPct?: number;
  /** Explicit accessible label for the progress bar. */
  ariaLabel: string;
  /** Fill color CSS value (e.g. '#38bdf8'). */
  color?: string;
  /** Height variant for compact inline rows vs full resource cards. */
  size?: 'sm' | 'md';
  className?: string;
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

export function ThresholdBar({
  valuePct,
  secondaryPct,
  thresholdPct,
  ariaLabel,
  color = 'var(--accent-primary)',
  size = 'md',
  className = '',
}: ThresholdBarProps) {
  const safeValue = clampPct(valuePct);
  const safeSecondary = secondaryPct !== undefined ? clampPct(secondaryPct) : undefined;
  const safeThreshold = thresholdPct !== undefined ? clampPct(thresholdPct) : undefined;
  const heightClass = size === 'sm' ? 'h-1.5' : 'h-2.5';

  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(safeValue)}
      className={`relative w-full rounded-full bg-[var(--bg-canvas)] border border-slate-800/80 overflow-visible ${heightClass} ${className}`}
    >
      <div className="absolute inset-0 rounded-full overflow-hidden">
        {safeSecondary !== undefined && (
          <div
            className="h-full bg-slate-700/70 absolute left-0 top-0"
            style={{ width: `${safeSecondary}%` }}
          />
        )}
        <div
          className="h-full absolute left-0 top-0 transition-[width] duration-200 ease-out"
          style={{ width: `${safeValue}%`, backgroundColor: color }}
        />
      </div>
      {safeThreshold !== undefined && safeThreshold > 0 && safeThreshold <= 100 && (
        <span
          aria-hidden="true"
          title="Minimum reserve threshold"
          className="absolute -top-1 -bottom-1 w-[2px] bg-amber-400 rounded-full pointer-events-none"
          style={{
            left: safeThreshold >= 100 ? 'calc(100% - 2px)' : `calc(${safeThreshold}% - 1px)`,
          }}
        />
      )}
    </div>
  );
}
