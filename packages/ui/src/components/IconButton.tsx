'use client';

import { forwardRef } from 'react';
import type { ButtonHTMLAttributes } from 'react';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name — required because the button has no visible text. */
  label: string;
  size?: 'sm' | 'md';
  bordered?: boolean;
  active?: boolean;
}

/** Compact icon-only action. Always requires an accessible `label`. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, size = 'md', bordered, active, className, children, ...rest },
  ref,
) {
  const classes = [
    'oi-icon-btn',
    size === 'sm' ? 'oi-icon-btn--sm' : '',
    bordered ? 'oi-icon-btn--bordered' : '',
    active ? 'oi-icon-btn--active' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button ref={ref} type="button" className={classes} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
});
