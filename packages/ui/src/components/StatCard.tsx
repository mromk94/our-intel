import type { ReactNode } from 'react';

export interface StatCardProps {
  label: string;
  value: string | number;
  /** Optional trend delta — direction communicated by glyph + color. */
  delta?: { value: string; direction: 'up' | 'down' | 'flat'; label?: string };
  icon?: ReactNode;
}

/** Numeric statistic card — tabular figures, optional trend delta. */
export function StatCard({ label, value, delta, icon }: StatCardProps) {
  return (
    <div className="oi-stat">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="oi-stat__label">{label}</span>
        {icon && <span aria-hidden="true" style={{ color: 'var(--oi-text-tertiary)' }}>{icon}</span>}
      </div>
      <div className="oi-stat__value">{value}</div>
      {delta && (
        <div className={`oi-stat__delta${delta.direction !== 'flat' ? ` oi-stat__delta--${delta.direction}` : ''}`}>
          {delta.direction === 'up' ? '▲' : delta.direction === 'down' ? '▼' : '▬'} {delta.value}
          {delta.label ? ` ${delta.label}` : ''}
        </div>
      )}
    </div>
  );
}
