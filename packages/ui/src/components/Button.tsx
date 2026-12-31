'use client';

import { forwardRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Stretches to fill its container. */
  block?: boolean;
  /** Shows a spinner and disables interaction while an action runs. */
  loading?: boolean;
  iconLeft?: ReactNode;
  iconRight?: ReactNode;
}

/**
 * Primary action control.
 * Variants: primary (main actions) · secondary (neutral) · ghost (inline) ·
 * danger (destructive). Sizes sm/md/lg; md is the default touch-safe 40px.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', block, loading, iconLeft, iconRight, className, children, disabled, ...rest },
  ref,
) {
  const classes = [
    'oi-btn',
    `oi-btn--${variant}`,
    `oi-btn--${size}`,
    block ? 'oi-btn--block' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button ref={ref} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? (
        <span className="oi-btn__spinner" aria-hidden="true" />
      ) : (
        iconLeft && <span aria-hidden="true">{iconLeft}</span>
      )}
      {children}
      {!loading && iconRight && <span aria-hidden="true">{iconRight}</span>}
    </button>
  );
});
