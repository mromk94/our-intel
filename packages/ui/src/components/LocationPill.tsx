import type { ReactNode } from 'react';
import { Flag } from './Flag';

export interface LocationPillProps {
  countryCode?: string;
  label: string;
  /** accent style for followed/subscribed areas. */
  accent?: boolean;
  icon?: ReactNode;
}

/** Compact location pill — used for followed areas and filter summaries. */
export function LocationPill({ countryCode, label, accent, icon }: LocationPillProps) {
  return (
    <span className={`oi-pill${accent ? ' oi-pill--accent' : ''}`}>
      {countryCode ? <Flag countryCode={countryCode} size="sm" /> : icon}
      {label}
    </span>
  );
}
