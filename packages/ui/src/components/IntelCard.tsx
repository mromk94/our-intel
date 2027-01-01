import type { ReactNode } from 'react';
import type { CategoryKey } from '@our-intel/design-tokens';
import type { IncidentStatus, VerificationStatus } from '@our-intel/shared-types';
import { LocationHeader } from './LocationHeader';
import { VerificationBadge } from './VerificationBadge';
import { StatusIndicator } from './StatusIndicator';
import { ICheck, ICheckCircle, IEvidence, IMessages, IRefresh } from './icons';

export type IntelCardVariant =
  | 'standard'
  | 'compact'
  | 'media-rich'
  | 'developing'
  | 'breaking'
  | 'incident';

export interface IntelCardData {
  id: string;
  countryCode: string;
  country: string;
  region?: string;
  locality?: string;
  landmark?: string;
  category?: { key: CategoryKey; label: string };
  /** Null when anonymous public display is enabled. */
  author?: {
    username: string;
    displayName?: string;
    avatarUrl?: string;
    verified?: boolean;
  } | null;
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
  /** Number of attached evidence items (media). */
  evidence?: number;
  /** Optional media strip rendered above the stats row. */
  media?: ReactNode;
}

export interface IntelCardProps {
  intel: IntelCardData;
  onPress?: (id: string) => void;
  /** Layout variant chosen by the caller from real content signals. */
  variant?: IntelCardVariant;
  /** Plain-language status line under the verification badge. */
  plainStatus?: boolean;
  /** Interaction row rendered inside the card footer. */
  actions?: ReactNode;
}

/** Item-7 copy — plain-language verification descriptions. */
const PLAIN_STATUS: Record<string, string> = {
  UNVERIFIED: 'Nobody has independently confirmed this yet.',
  CORROBORATED: 'Other people have reported similar observations.',
  VERIFIED: 'Evidence has been reviewed and the report meets our verification standard.',
  DISPUTED: 'People have submitted conflicting information.',
  FALSE_OR_RETRACTED: 'This report was retracted or found false.',
};

function initials(name?: string, username?: string) {
  const src = (name ?? username ?? '?').trim();
  return src
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * The core feed unit. Location header (flag+country+area+category),
 * author row (avatar/name/handle/verified/time), content, media,
 * verification + incident statuses with a plain-language explanation,
 * intelligence stats, and an embedded interaction row.
 *
 * `variant` is chosen by the caller from real content — never styling
 * for its own sake: developing/incident get an accent edge + banner,
 * media-rich enlarges the gallery, compact tightens text-only reports,
 * breaking adds a "Just in" eyebrow.
 */
export function IntelCard({ intel, onPress, variant = 'standard', plainStatus = true, actions }: IntelCardProps) {
  const interactive = !!onPress;
  const hint = PLAIN_STATUS[intel.verificationStatus] ?? PLAIN_STATUS.UNVERIFIED;
  const developing = variant === 'developing' || variant === 'incident';

  const Inner = (
    <div className="oi-intel-card__body">
      {variant === 'breaking' && (
        <div className="oi-intel-card__eyebrow">⚡ Just in — recent community report</div>
      )}
      {developing && (
        <div className="oi-intel-card__eyebrow oi-intel-card__eyebrow--developing">
          <span className="live-dot oi-live-ring" style={{ width: 7, height: 7 }} aria-hidden="true" />
          {intel.incidentStatus === 'ACTIVE' ? 'Situation ongoing' : 'Situation developing'}
        </div>
      )}

      <div className="oi-intel-card__top">
        <LocationHeader
          countryCode={intel.countryCode}
          country={intel.country}
          region={intel.region}
          locality={intel.locality}
          landmark={intel.landmark}
          category={intel.category}
        />
      </div>

      <div className="oi-intel-card__author">
        {intel.author ? (
          <>
            <span className="oi-intel-card__avatar" aria-hidden="true">
              {intel.author.avatarUrl
                ? <img src={intel.author.avatarUrl} alt="" />
                : initials(intel.author.displayName, intel.author.username)}
            </span>
            <span className="oi-intel-card__author-name">
              {intel.author.displayName ?? intel.author.username}
              {intel.author.verified && (
                <span className="oi-intel-card__verified" title="Verified account">
                  <ICheck size={11} strokeWidth={2.2} />
                </span>
              )}
            </span>
            <span className="oi-intel-card__handle">@{intel.author.username}</span>
          </>
        ) : (
          <span style={{ color: 'var(--oi-text-tertiary)' }}>Anonymous report</span>
        )}
        <span className="oi-intel-card__time">{intel.relativeTime}</span>
      </div>

      {intel.title && (
        <h3 className="oi-intel-card__title">{intel.title}</h3>
      )}
      <p className={`oi-intel-card__desc${variant === 'compact' ? ' oi-intel-card__desc--clamp' : ''}`}>
        {intel.description}
      </p>

      {intel.media}

      <div className="oi-intel-card__badges">
        <VerificationBadge status={intel.verificationStatus} />
        {intel.incidentStatus && <StatusIndicator status={intel.incidentStatus} />}
      </div>
      {plainStatus && <p className="oi-intel-card__hint">{hint}</p>}

      <div className="oi-intel-card__stats">
        <span className="oi-intel-card__stat oi-intel-card__stat--accent" title="Independent confirmations">
          <ICheckCircle size={13} /> {intel.stats.confirmations} confirmation{intel.stats.confirmations === 1 ? '' : 's'}
        </span>
        {intel.stats.updates > 0 && (
          <span className={`oi-intel-card__stat${variant === 'incident' ? ' oi-intel-card__stat--accent' : ''}`}>
            <IRefresh size={13} /> {intel.stats.updates} update{intel.stats.updates === 1 ? '' : 's'}
          </span>
        )}
        {typeof intel.evidence === 'number' && intel.evidence > 0 && (
          <span className="oi-intel-card__stat"><IEvidence size={13} /> {intel.evidence} evidence</span>
        )}
        <span className="oi-intel-card__stat"><IMessages size={13} /> {intel.stats.comments}</span>
      </div>

      {actions && <div className="oi-intel-card__actions">{actions}</div>}
    </div>
  );

  const cls = `oi-card oi-intel-card--${variant} oi-card-enter${interactive ? ' oi-card--interactive' : ''}`;
  if (interactive) {
    return (
      <article
        className={cls}
        role="button"
        tabIndex={0}
        onClick={() => onPress(intel.id)}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onPress(intel.id)}
      >
        {Inner}
      </article>
    );
  }
  return <article className={cls}>{Inner}</article>;
}
