import type { VerificationStatus } from '@our-intel/shared-types';
import { VerificationStatus as VS } from '@our-intel/shared-types';

const META: Record<VerificationStatus, { label: string; cls: string; icon: string }> = {
  [VS.Unverified]: { label: 'Unverified', cls: 'oi-badge--unverified', icon: '◌' },
  [VS.Corroborated]: { label: 'Corroborated', cls: 'oi-badge--corroborated', icon: '◍' },
  [VS.Verified]: { label: 'Verified', cls: 'oi-badge--verified', icon: '✓' },
  [VS.Disputed]: { label: 'Disputed', cls: 'oi-badge--disputed', icon: '⚠' },
  [VS.FalseOrRetracted]: { label: 'False or retracted', cls: 'oi-badge--false', icon: '✕' },
};

export interface VerificationBadgeProps {
  status: VerificationStatus;
  /** Compact mode renders icon only — pair with title for accessibility. */
  compact?: boolean;
}

/**
 * Verification badge. Status is communicated by icon + label AND color —
 * never color alone (accessibility rule).
 */
export function VerificationBadge({ status, compact }: VerificationBadgeProps) {
  const meta = META[status] ?? META[VS.Unverified];
  return (
    <span className={`oi-badge ${meta.cls}`} title={meta.label}>
      <span aria-hidden="true">{meta.icon}</span>
      {!compact && meta.label}
      {compact && <span className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}>{meta.label}</span>}
    </span>
  );
}
