import type { CategoryKey } from '@our-intel/design-tokens';
import type { IncidentStatus, VerificationStatus } from '@our-intel/shared-types';
import type { IntelCardData, IntelCardVariant } from '@our-intel/ui';

/** Any report-list row shape — feed cards and profile-report rows both map onto this. */
export interface IntelLike {
  id: string;
  publicRef?: string;
  title?: string | null;
  description: string;
  verificationStatus: VerificationStatus | null;
  incidentStatus?: IncidentStatus | null;
  publishedAt?: string | null;
  createdAt: string;
  category?: { key: string; label: string } | null;
  country?: { iso2: string; name: string } | null;
  adminArea?: { name: string } | null;
  locality?: { name: string } | null;
  author?: {
    id?: string;
    handle: string;
    profile?: { displayName?: string; avatarUrl?: string; isVerified?: boolean } | null;
  } | null;
  media?: { kind: string }[];
  stats?: {
    confirmations: number; comments: number; updates: number;
    reposts?: number; reactions?: number;
  };
  _count?: { confirmations: number; comments: number; updates?: number; reposts?: number };
}

export function relTime(iso?: string | null) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function flagEmoji(iso2?: string | null, fallback = '') {
  if (!iso2 || iso2.length !== 2) return fallback;
  return String.fromCodePoint(...[...iso2.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** Same rules as the feed — variant is chosen from real content signals. */
export function intelVariant(c: IntelLike): IntelCardVariant {
  const media = (c.media ?? []).filter((m) => m.kind === 'IMAGE' || m.kind === 'VIDEO');
  const confirmations = c.stats?.confirmations ?? c._count?.confirmations ?? 0;
  const updates = c.stats?.updates ?? c._count?.updates ?? 0;
  const fresh = c.publishedAt ? Date.now() - new Date(c.publishedAt).getTime() < 30 * 60_000 : false;
  if (c.incidentStatus === 'ACTIVE' || c.incidentStatus === 'DEVELOPING') {
    return updates >= 2 ? 'incident' : 'developing';
  }
  if (fresh && confirmations >= 3) return 'breaking';
  if (media.length >= 2) return 'media-rich';
  if (media.length === 0 && c.description.length < 200 && !c.title) return 'compact';
  return 'standard';
}

/**
 * Map a list row onto the standard IntelCard data. `author` override lets
 * profile pages pass the profile owner (the endpoint omits the author join).
 */
export function toCardData(
  c: IntelLike,
  author?: IntelCardData['author'],
): IntelCardData {
  return {
    id: c.id,
    countryCode: c.country?.iso2 ?? 'UN',
    country: c.country?.name ?? 'Unknown',
    region: c.adminArea?.name,
    locality: c.locality?.name,
    category: c.category ? { key: c.category.key as CategoryKey, label: c.category.label } : undefined,
    author: author !== undefined
      ? author
      : c.author
        ? {
            username: c.author.handle,
            displayName: c.author.profile?.displayName,
            avatarUrl: c.author.profile?.avatarUrl,
            verified: c.author.profile?.isVerified,
          }
        : null,
    relativeTime: relTime(c.publishedAt ?? c.createdAt),
    title: c.title ?? undefined,
    description: c.description,
    verificationStatus: c.verificationStatus ?? 'UNVERIFIED',
    incidentStatus: c.incidentStatus ?? undefined,
    evidence: (c.media ?? []).length || undefined,
    stats: {
      confirmations: c.stats?.confirmations ?? c._count?.confirmations ?? 0,
      updates: c.stats?.updates ?? c._count?.updates ?? 0,
      comments: c.stats?.comments ?? c._count?.comments ?? 0,
      reactions: c.stats?.reactions ?? 0,
    },
  };
}
