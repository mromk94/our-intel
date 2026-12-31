'use client';

import type { ButtonHTMLAttributes } from 'react';

export interface FilterChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  count?: number;
}

/** Toggleable filter chip used across feed, map and search filters. */
export function FilterChip({ active, count, className, children, ...rest }: FilterChipProps) {
  return (
    <button
      type="button"
      className={`oi-chip${active ? ' oi-chip--active' : ''}${className ? ` ${className}` : ''}`}
      aria-pressed={!!active}
      {...rest}
    >
      {children}
      {typeof count === 'number' && <span className="oi-chip__count">{count}</span>}
    </button>
  );
}
