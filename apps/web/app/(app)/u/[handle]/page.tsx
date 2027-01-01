'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  Avatar, Button, EmptyState, LocationPill, SkeletonCard, useToast, VerificationBadge,
} from '@our-intel/ui';
import type { VerificationStatus } from '@our-intel/shared-types';
import { api, getToken } from '../../../../lib/api';
import { Menu } from '../../../../components/menu';
import { say } from '../../../../lib/delight';
import {
  ICheck, IChevronRight, IClock, IGlobe, IMore, IPeople, IPin, IProfile, inlineIcon,
} from '../../../../components/icons';

interface PublicUser {
  id: string;
  handle: string;
  createdAt: string;
  profile?: {
    displayName?: string;
    bio?: string | null;
    avatarUrl?: string | null;
    isVerified?: boolean;
    followerCount?: number;
    followingCount?: number;
    reportCount?: number;
    residencyLevel?: string;
    residencyVerified?: boolean;
    country?: { iso2: string; name: string } | null;
    homeLocality?: { name: string } | null;
  } | null;
}

interface Rel {
  following: boolean;
  followedBy: boolean;
  blocked: boolean;
  muted: boolean;
}

interface ProfileReport {
  id: string;
  publicRef: string;
  title: string;
  description?: string | null;
  reportType?: string;
  verificationStatus?: VerificationStatus;
  incidentStatus?: string;
  publishedAt?: string | null;
  createdAt: string;
  category?: { key: string; label: string } | null;
  country?: { iso2: string; name: string } | null;
  adminArea?: { name: string } | null;
  locality?: { name: string } | null;
  _count?: { confirmations: number; comments: number; updates: number };
}

const RESIDENCY_LABEL: Record<string, string> = {
  TOURIST: 'Tourist', RESIDENT: 'Resident', CITIZEN: 'Citizen', DIPLOMAT: 'Diplomat',
};

/** Public profile — editorial hero, about, and the member's published reports. */
export default function PublicProfilePage() {
  const params = useParams<{ handle: string }>();
  const { toast } = useToast();
  const [user, setUser] = useState<PublicUser | null>(null);
  const [rel, setRel] = useState<Rel | null>(null);
  const [reports, setReports] = useState<ProfileReport[]>([]);
  const [reportsCursor, setReportsCursor] = useState<string | null>(null);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [state, setState] = useState<'loading' | 'ok' | 'notfound'>('loading');
  // Post-mount gate — reading getToken() during render diverges SSR/client.
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(!!getToken()), []);

  const handle = decodeURIComponent(params.handle ?? '').replace(/^@/, '');

  const loadReports = async (cursor?: string | null) => {
    setReportsLoading(true);
    const r = await api.get<{ items: ProfileReport[]; nextCursor: string | null }>(
      `/v1/users/${handle}/reports${cursor ? `?cursor=${cursor}` : ''}`,
    );
    setReportsLoading(false);
    if (!r.ok || !r.data) return;
    setReports((prev) => (cursor ? [...prev, ...r.data!.items] : r.data!.items));
    setReportsCursor(r.data.nextCursor);
  };

  useEffect(() => {
    api.get<PublicUser>(`/v1/users/${handle}`).then(async (res) => {
      if (!res.ok || !res.data) {
        setState('notfound');
        return;
      }
      setUser(res.data);
      setState('ok');
      void loadReports();
      if (getToken()) {
        const r = await api.get<Rel>(`/v1/social/relationship/${res.data.id}`);
        if (r.ok && r.data) setRel(r.data);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle]);

  if (state === 'loading') {
    return (
      <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
        <SkeletonCard />
        <SkeletonCard />
      </div>
    );
  }
  if (state === 'notfound' || !user) {
    return <EmptyState icon={<IProfile size={30} />} title="User not found" body="This profile is unavailable or private." />;
  }

  const p = user.profile;
  const isDiplomat = p?.residencyLevel === 'DIPLOMAT';
  const residency = p?.residencyLevel && p.residencyLevel !== 'UNDECLARED' ? RESIDENCY_LABEL[p.residencyLevel] : null;
  const place = p?.homeLocality?.name ?? p?.country?.name ?? null;
  const verifiedReports = reports.filter((r) => r.verificationStatus === 'VERIFIED' || r.verificationStatus === 'CORROBORATED').length;

  async function toggleFollow() {
    if (!user) return;
    if (rel?.following) {
      const res = await api.del(`/v1/social/follow/${user.id}`);
      if (res.ok) setRel((r) => r && { ...r, following: false });
    } else {
      const res = await api.post(`/v1/social/follow/${user.id}`);
      if (res.ok) setRel((r) => r ? { ...r, following: true } : { following: true, followedBy: false, blocked: false, muted: false });
      else toast(res.error ?? 'Cannot follow', 'error');
    }
  }

  async function toggleBlock() {
    if (!user) return;
    if (rel?.blocked) {
      await api.del(`/v1/social/block/${user.id}`);
      setRel((r) => r && { ...r, blocked: false });
    } else {
      await api.post(`/v1/social/block/${user.id}`);
      setRel((r) => r && { ...r, blocked: true, following: false });
      toast('Blocked — you won\'t see each other\'s content.', 'info');
    }
  }

  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-5)' }}>
      {/* Hero */}
      <section className="oi-profile-hero">
        <span className="oi-profile-hero__kicker">
          {isDiplomat ? 'Accredited diplomat' : p?.isVerified ? 'Verified correspondent' : 'Correspondent'}
        </span>
        <div className="oi-profile-hero__main">
          <span className="oi-profile-hero__avatar">
            <Avatar name={p?.displayName ?? user.handle} size={84} src={p?.avatarUrl} />
          </span>
          <div className="oi-stack" style={{ flex: 1, minWidth: 220, gap: 6 }}>
            <h1 className="oi-profile-hero__name">
              {p?.displayName ?? user.handle}
              {p?.isVerified && <ICheck size={16} strokeWidth={2.4} style={inlineIcon} aria-label="Verified member" />}
            </h1>
            <span className="oi-profile-hero__meta">
              @{user.handle}
              {' · '}
              <IClock size={12} style={inlineIcon} aria-hidden="true" /> Member since{' '}
              {new Date(user.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            </span>
            <span className="oi-row" style={{ gap: 'var(--oi-space-2)', flexWrap: 'wrap' }}>
              {p?.country && <LocationPill countryCode={p.country.iso2} label={place ?? p.country.name} />}
              {isDiplomat ? (
                <span className="oi-chip oi-chip--diplomat">
                  <IGlobe size={12} style={inlineIcon} /> Diplomat
                </span>
              ) : (
                residency && <span className="oi-chip">{residency}</span>
              )}
            </span>
          </div>
          {signedIn && (
            <div className="oi-row" style={{ gap: 'var(--oi-space-2)' }}>
              <Button variant={rel?.following ? 'secondary' : 'primary'} onClick={toggleFollow}>
                {rel?.following ? 'Following' : rel?.followedBy ? 'Follow back' : 'Follow'}
              </Button>
              <Menu
                label="Profile options"
                align="end"
                trigger={<IMore size={14} />}
                items={[{
                  label: rel?.blocked ? 'Unblock' : 'Block',
                  hint: rel?.blocked ? undefined : 'Hide each other\'s content',
                  danger: !rel?.blocked,
                  onSelect: () => void toggleBlock(),
                }]}
              />
            </div>
          )}
        </div>
        {p?.bio && <p className="oi-profile-hero__bio">{p.bio}</p>}
        <div className="oi-profile-stats">
          <div className="oi-profile-stat"><b>{p?.reportCount ?? reports.length}</b><span>Reports</span></div>
          <div className="oi-profile-stat"><b>{p?.followerCount ?? 0}</b><span>Followers</span></div>
          <div className="oi-profile-stat"><b>{p?.followingCount ?? 0}</b><span>Following</span></div>
          {verifiedReports > 0 && (
            <div className="oi-profile-stat"><b>{verifiedReports}</b><span>Verified reports</span></div>
          )}
        </div>
      </section>

      {/* About */}
      <section className="oi-card oi-stack" style={{ gap: 'var(--oi-space-3)', padding: 'var(--oi-space-4) var(--oi-space-5)' }}>
        <h2 className="oi-card-title" style={{ margin: 0 }}>About</h2>
        <div className="oi-about-row">
          <IPin size={14} aria-hidden="true" />
          <span className="oi-meta" style={{ minWidth: 90 }}>Location</span>
          <span className="oi-body-sm">{place ?? 'Not shared'}</span>
        </div>
        <div className="oi-about-row">
          <IGlobe size={14} aria-hidden="true" />
          <span className="oi-meta" style={{ minWidth: 90 }}>Residency</span>
          <span className="oi-body-sm">
            {isDiplomat
              ? 'Diplomat — accredited coverage across all regions'
              : (residency ?? 'Not shared')}
            {p?.residencyVerified && residency ? ' · verified' : ''}
          </span>
        </div>
        <div className="oi-about-row">
          <IPeople size={14} aria-hidden="true" />
          <span className="oi-meta" style={{ minWidth: 90 }}>Status</span>
          <span className="oi-body-sm">{p?.isVerified ? 'Verified member' : 'Community member'}</span>
        </div>
      </section>

      {/* Reports */}
      <section className="oi-stack" style={{ gap: 'var(--oi-space-3)' }}>
        <h2 className="oi-card-title" style={{ margin: 0 }}>
          Reports{p?.reportCount ? ` · ${p.reportCount}` : ''}
        </h2>
        {reports.length === 0 && !reportsLoading && (
          <p className="oi-caption">{say.nothingHere} No public reports yet.</p>
        )}
        {reports.map((r) => (
          <Link
            key={r.id}
            href={`/intel/${r.publicRef ?? r.id}`}
            className="oi-card oi-row"
            style={{ alignItems: 'center', gap: 'var(--oi-space-3)', textDecoration: 'none', color: 'inherit' }}
          >
            <div className="oi-stack" style={{ flex: 1, gap: 4, minWidth: 0 }}>
              <span className="oi-row" style={{ gap: 'var(--oi-space-2)', alignItems: 'center', flexWrap: 'wrap' }}>
                <span className="oi-card-title" style={{ fontSize: '0.95rem' }}>{r.title}</span>
                {r.verificationStatus && <VerificationBadge status={r.verificationStatus} compact />}
              </span>
              <span className="oi-meta">
                {r.publicRef} · {r.category?.label ?? 'Report'}
                {(r.locality?.name ?? r.adminArea?.name ?? r.country?.name) && ` · ${r.locality?.name ?? r.adminArea?.name ?? r.country?.name}`}
                {' · '}{new Date(r.publishedAt ?? r.createdAt).toLocaleDateString()}
              </span>
              {r._count && (
                <span className="oi-meta">
                  {r._count.confirmations} confirmations · {r._count.comments} comments
                </span>
              )}
            </div>
            <IChevronRight size={14} aria-hidden="true" />
          </Link>
        ))}
        {reportsLoading && <SkeletonCard />}
        {reportsCursor && !reportsLoading && (
          <Button variant="ghost" onClick={() => void loadReports(reportsCursor)}>Load more</Button>
        )}
      </section>
    </div>
  );
}
