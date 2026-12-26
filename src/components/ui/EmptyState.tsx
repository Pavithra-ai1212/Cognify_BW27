import type { ReactNode } from 'react';

interface EmptyStateProps {
  title: string;
  description: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className = '',
}: EmptyStateProps) {
  return (
    <div
      className={`bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl p-8 sm:p-10 text-center flex flex-col items-center gap-3 ${className}`}
    >
      {icon && (
        <div className="w-11 h-11 rounded-lg bg-slate-800/80 border border-[var(--border-subtle)] flex items-center justify-center text-slate-300">
          {icon}
        </div>
      )}
      <div className="space-y-1 max-w-md">
        <p className="font-display text-sm font-semibold text-slate-100">{title}</p>
        <p className="text-xs text-slate-400 leading-relaxed">{description}</p>
      </div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}
