import type { ReactNode } from 'react';
import type { CategoryKey } from '@our-intel/design-tokens';
import type { IncidentStatus, VerificationStatus } from '@our-intel/shared-types';
import { LocationHeader } from './LocationHeader';
import { VerificationBadge } from './VerificationBadge';
import { StatusIndicator } from './StatusIndicator';

export interface IntelCardData {
  id: string;
  countryCode: string;
  country: string;
  region?: string;
  locality?: string;
  landmark?: string;
  category?: { key: CategoryKey; label: string };
  /** Null when anonymous public display is enabled. */
  author?: { username: string; displayName?: string; avatarUrl?: string } | null;
  /** Pre-formatted relative timestamp (e.g. "12m ago"). */
  relativeTime: string;
  title?: string;
  description: string;
  verificationStatus: VerificationStatus;
  incidentStatus?: IncidentStatus;
  stats: {
    confirmations: number;
    updates: number;
    comments: number;
    reactions: number;
  };
  /** Optional media strip rendered above the stats row. */
  media?: ReactNode;
}

export interface IntelCardProps {
  intel: IntelCardData;
  onPress?: (id: string) => void;
}

/**
 * The core feed unit. Displays: location header (flag+country+area+category),
 * author + relative time, description, media, verification + incident
 * statuses, and the stats strip (confirmations are accent-highlighted —
 * they are evidence-weighted, not likes).
 */
export function IntelCard({ intel, onPress }: IntelCardProps) {
  const interactive = !!onPress;
  const Inner = (
    <div className="oi-intel-card__body">
      <div className="oi-intel-card__top">
        <LocationHeader
          countryCode={intel.countryCode}
          country={intel.country}
          region={intel.region}
          locality={intel.locality}
          landmark={intel.landmark}
          category={intel.category}
        />
        <span className="oi-intel-card__time">{intel.relativeTime}</span>
      </div>

      <div className="oi-intel-card__author">
        {intel.author ? (
          <span>{intel.author.displayName ?? `@${intel.author.username}`}</span>
        ) : (
          <span style={{ color: 'var(--oi-text-tertiary)' }}>Anonymous report</span>
        )}
      </div>

      {intel.title && (
        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{intel.title}</h3>
      )}
      <p className="oi-intel-card__desc">{intel.description}</p>

      {intel.media}

      <div className="oi-intel-card__badges">
        <VerificationBadge status={intel.verificationStatus} />
        {intel.incidentStatus && <StatusIndicator status={intel.incidentStatus} />}
      </div>

      <div className="oi-intel-card__stats">
        <span className="oi-intel-card__stat oi-intel-card__stat--accent" title="Evidence-based confirmations">
          ✓ {intel.stats.confirmations} confirmations
        </span>
        <span className="oi-intel-card__stat">↻ {intel.stats.updates} updates</span>
        <span className="oi-intel-card__stat">💬 {intel.stats.comments}</span>
        <span className="oi-intel-card__stat">▲ {intel.stats.reactions}</span>
      </div>
    </div>
  );

  if (interactive) {
    return (
      <article
        className="oi-card oi-card--interactive oi-card-enter"
        role="button"
        tabIndex={0}
        onClick={() => onPress(intel.id)}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onPress(intel.id)}
      >
        {Inner}
      </article>
    );
  }
  return <article className="oi-card oi-card-enter">{Inner}</article>;
}
