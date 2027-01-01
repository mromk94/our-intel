import { IClock, IFlag } from './icons';

export type SheriffBadgeKind = 'ELECTED' | 'CARETAKER';

/**
 * Sheriff badge — rendered only when the caller passes a live-derived
 * badge kind (the API computes it from the commission record at read
 * time; it is never stored). Deliberately distinct from the verified
 * check, the diplomat chip, residency labels, and any staff badge —
 * this marks community-elected office, not platform status.
 */
export function SheriffBadge({
  kind,
  jurisdiction,
  size = 'md',
}: {
  kind: SheriffBadgeKind | null | undefined;
  /** Optional scope label — e.g. the locality/country name. */
  jurisdiction?: string | null;
  size?: 'sm' | 'md';
}) {
  if (!kind) return null;
  const caretaker = kind === 'CARETAKER';
  return (
    <span
      className={`oi-sheriff-badge${caretaker ? ' oi-sheriff-badge--caretaker' : ''}${size === 'sm' ? ' oi-sheriff-badge--sm' : ''}`}
      title={caretaker
        ? 'Temporary caretaker sheriff — appointed pending an election, limited authority'
        : 'Elected community sheriff'}
    >
      {caretaker ? <IClock size={size === 'sm' ? 11 : 13} /> : <IFlag size={size === 'sm' ? 11 : 13} />}
      {caretaker ? 'Caretaker sheriff' : 'Elected sheriff'}
      {jurisdiction ? <span className="oi-sheriff-badge__scope"> · {jurisdiction}</span> : null}
    </span>
  );
}
