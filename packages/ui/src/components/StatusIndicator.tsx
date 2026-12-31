import type { IncidentStatus } from '@our-intel/shared-types';
import { IncidentStatus as IS } from '@our-intel/shared-types';

const META: Record<IncidentStatus, { label: string; colorVar: string; pulse: boolean }> = {
  [IS.Unknown]: { label: 'Status unknown', colorVar: 'var(--oi-incident-unknown)', pulse: false },
  [IS.Developing]: { label: 'Developing', colorVar: 'var(--oi-incident-developing)', pulse: false },
  [IS.Active]: { label: 'Active', colorVar: 'var(--oi-incident-active)', pulse: true },
  [IS.Resolved]: { label: 'Resolved', colorVar: 'var(--oi-incident-resolved)', pulse: false },
  [IS.Closed]: { label: 'Closed', colorVar: 'var(--oi-incident-closed)', pulse: false },
};

export interface StatusIndicatorProps {
  status: IncidentStatus;
  showLabel?: boolean;
}

/**
 * Incident status dot + label. This is the incident lifecycle dimension —
 * independent of verification status. `active` pulses (live status pulse).
 */
export function StatusIndicator({ status, showLabel = true }: StatusIndicatorProps) {
  const meta = META[status] ?? META[IS.Unknown];
  return (
    <span className="oi-status" title={meta.label}>
      <span
        className={`oi-status__dot${meta.pulse ? ' oi-status__dot--pulse' : ''}`}
        style={{ background: meta.colorVar }}
        aria-hidden="true"
      />
      {showLabel && <span style={{ color: meta.colorVar }}>{meta.label}</span>}
    </span>
  );
}
