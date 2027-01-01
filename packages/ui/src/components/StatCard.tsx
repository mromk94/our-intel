import type { ReactNode } from 'react';
import { IUpvote } from './icons';

const DOWN = (
  <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5.5 8.5l6.5 7 6.5-7" />
  </svg>
);
const FLAT = (
  <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
    <path d="M5 12h14" />
  </svg>
);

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
          {delta.direction === 'up' ? <IUpvote size={12} strokeWidth={1.8} /> : delta.direction === 'down' ? DOWN : FLAT} {delta.value}
          {delta.label ? ` ${delta.label}` : ''}
        </div>
      )}
    </div>
  );
}
