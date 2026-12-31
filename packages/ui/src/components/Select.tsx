'use client';

import { forwardRef, useId } from 'react';
import type { SelectHTMLAttributes } from 'react';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: string;
  error?: string;
  options: SelectOption[];
  /** Ghost text shown as the first, disabled option. */
  placeholder?: string;
}

/**
 * Styled native <select>. Deliberately native: best mobile UX, keyboard and
 * screen-reader support for free. Richer async search selectors compose on
 * top of this primitive later.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, hint, error, options, placeholder, id, className, ...rest },
  ref,
) {
  const autoId = useId();
  const selectId = id ?? `oi-select-${autoId}`;

  return (
    <div className="oi-field">
      {label && (
        <label className="oi-field__label" htmlFor={selectId}>
          {label}
        </label>
      )}
      <select
        ref={ref}
        id={selectId}
        className={`oi-select${error ? ' oi-input--error' : ''}${className ? ` ${className}` : ''}`}
        aria-invalid={!!error || undefined}
        {...rest}
      >
        {placeholder && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </option>
        ))}
      </select>
      {error ? (
        <span className="oi-field__error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span className="oi-field__hint">{hint}</span>
      ) : null}
    </div>
  );
});
