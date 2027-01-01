'use client';

import { forwardRef } from 'react';
import type { InputHTMLAttributes } from 'react';
import { IX } from './icons';

export interface SearchFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Called when the clear affordance is used. */
  onClear?: () => void;
  showClear?: boolean;
}

const SearchIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
    <path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

/** Pill-shaped search field with leading icon and optional clear button. */
export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  { onClear, showClear, value, className, ...rest },
  ref,
) {
  const hasValue = showClear ?? (typeof value === 'string' && value.length > 0);
  return (
    <div className={`oi-search${className ? ` ${className}` : ''}`}>
      <SearchIcon />
      <input ref={ref} type="search" value={value} {...rest} />
      {hasValue && onClear && (
        <button type="button" aria-label="Clear search" onClick={onClear}
          style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 4, display: 'inline-flex' }}>
          <IX size={12} />
        </button>
      )}
    </div>
  );
});
