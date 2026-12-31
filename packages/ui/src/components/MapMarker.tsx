import type { CategoryKey, IncidentStatusKey } from '@our-intel/design-tokens';

export interface MapMarkerProps {
  category?: CategoryKey;
  /** Cluster count — renders the larger count badge variant. */
  count?: number;
  incidentStatus?: IncidentStatusKey;
}

/**
 * Map marker pin. Color carries the category; a ring carry the incident
 * status; clusters show a count. Consumed by the MapLibre layer in Prompt 09
 * as custom HTML markers.
 */
export function MapMarker({ category = 'general', count, incidentStatus }: MapMarkerProps) {
  const isCluster = typeof count === 'number' && count > 1;
  return (
    <span
      className={`oi-marker${isCluster ? ' oi-marker--cluster' : ''}`}
      style={{
        background: `var(--oi-cat-${category})`,
        boxShadow: incidentStatus ? `0 0 0 2px var(--oi-incident-${incidentStatus})` : undefined,
      }}
      aria-label={isCluster ? `${count} reports` : 'report'}
    >
      {isCluster ? count : '●'}
    </span>
  );
}
