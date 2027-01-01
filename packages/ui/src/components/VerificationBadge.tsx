import type { ReactNode } from 'react';
import type { VerificationStatus } from '@our-intel/shared-types';
import { VerificationStatus as VS } from '@our-intel/shared-types';
import { IAlert, ICheck, ICircleHalf, ICircleOpen, IX } from './icons';

const S = 12;
const META: Record<VerificationStatus, { label: string; cls: string; icon: () => ReactNode }> = {
  [VS.Unverified]: { label: 'Unverified', cls: 'oi-badge--unverified', icon: () => <ICircleOpen size={S} /> },
  [VS.Corroborated]: { label: 'Corroborated', cls: 'oi-badge--corroborated', icon: () => <ICircleHalf size={S} /> },
  [VS.Verified]: { label: 'Verified', cls: 'oi-badge--verified', icon: () => <ICheck size={S} strokeWidth={2.2} /> },
  [VS.Disputed]: { label: 'Disputed', cls: 'oi-badge--disputed', icon: () => <IAlert size={S} /> },
  [VS.FalseOrRetracted]: { label: 'False or retracted', cls: 'oi-badge--false', icon: () => <IX size={S} strokeWidth={2} /> },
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
      <span aria-hidden="true" style={{ display: 'inline-flex' }}>{meta.icon()}</span>
      {!compact && meta.label}
      {compact && <span className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}>{meta.label}</span>}
    </span>
  );
}
