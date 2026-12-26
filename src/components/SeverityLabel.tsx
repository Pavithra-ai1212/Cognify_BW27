import type { Severity } from '../types';
import { SEVERITY_STYLES } from '../utils/format';

interface SeverityLabelProps {
  severity: Severity;
  className?: string;
}

/**
 * Accessible severity marker pairing color with explicit text label (no icon scatter).
 */
export function SeverityLabel({ severity, className = '' }: SeverityLabelProps) {
  const styles = SEVERITY_STYLES[severity];
  return (
    <span
      className={`inline-flex items-center font-medium text-xs whitespace-nowrap shrink-0 ${styles.text} ${className}`}
    >
      {severity}
    </span>
  );
}

export function SeverityTag({ severity, className = '' }: SeverityLabelProps) {
  const styles = SEVERITY_STYLES[severity];
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded border text-xs font-medium whitespace-nowrap shrink-0 ${styles.bg} ${styles.text} ${styles.border} ${className}`}
    >
      {severity}
    </span>
  );
}
