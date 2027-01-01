'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Avatar, Button, EmptyState, IntelCard, LocationPill, Modal, SkeletonCard, StatCard, useToast,
} from '@our-intel/ui';
import type { IncidentStatus, VerificationStatus } from '@our-intel/shared-types';
import { api, getToken, setToken } from '../../../lib/api';
import { intelVariant, toCardData, type IntelLike } from '../../../lib/intel';
import { Menu } from '../../../components/menu';
import { CivicIdentity, type CivicIdentityData } from '../../../components/civic-identity';
import {
  IBolt, ICamera, ICheck, ICheckCircle, IClock, IFeed, IGlobe, IHeart, IInbox, IMap,
  IMessages, IMore, IPeople, IPin, IProfile, inlineIcon,
} from '../../../components/icons';
import type { IconProps } from '../../../components/icons';
import type { ComponentType } from 'react';

interface MeProfile {
  displayName?: string;
  bio?: string | null;
  avatarUrl?: string | null;
  followerCount: number;
  followingCount: number;
  reportCount: number;
  isVerified: boolean;
  residencyLevel?: string;
  residencyVerified?: boolean;
  country?: { iso2: string; name: string } | null;
  homeLocality?: { name: string } | null;
}

interface Me {
  id: string;
  handle: string;
  email: string;
  emailVerifiedAt: string | null;
  phoneVerifiedAt: string | null;
  createdAt: string;
  profile?: MeProfile | null;
}

interface Contributions {
  reports: number;
  verifiedReports: number;
  evidence: number;
  confirmations: number;
  updates: number;
  comments: number;
  missionsContributed: number;
  areas: { name: string; reports: number }[];
}

interface Achievement {
  key: string;
  icon: string;
  title: string;
  blurb: string;
  target: number;
  progress: number;
  unlocked: boolean;
}

type OwnReport = IntelLike & {
  publicRef: string;
  verificationStatus?: VerificationStatus;
  incidentStatus?: IncidentStatus;
};

const RESIDENCY_LABEL: Record<string, string> = {
  TOURIST: 'Tourist', RESIDENT: 'Resident', CITIZEN: 'Citizen', DIPLOMAT: 'Diplomat',
};

/** Achievement keys → platform glyphs (the API ships emoji; the UI renders icons). */
const ACH_ICON: Record<string, ComponentType<IconProps>> = {
  first_report: IFeed,
  first_evidence: ICamera,
  community_observer: IPeople,
  helpful_neighbour: IHeart,
  location_explorer: IMap,
  consistent_contributor: IClock,
  community_researcher: ICheckCircle,
};

const AchIcon = ({ k }: { k: string }) => {
  const Glyph = ACH_ICON[k] ?? IBolt;
  return <Glyph size={20} style={{ color: 'var(--oi-accent-primary)' }} />;
};

const SEEN_KEY = 'oi-ach-seen';

/** Own profile — same editorial standard as public profiles, plus account rows. */
export default function ProfilePage() {
  const router = useRouter();
  const { toast } = useToast();
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [saving, setSaving] = useState(false);
  const [contrib, setContrib] = useState<Contributions | null>(null);
  const [identity, setIdentity] = useState<CivicIdentityData | null>(null);
  const [achievements, setAchievements] = useState<Achievement[]>([]);
  const [celebrating, setCelebrating] = useState<Achievement | null>(null);
  const [reports, setReports] = useState<OwnReport[]>([]);
  const [reportsCursor, setReportsCursor] = useState<string | null>(null);
  const [reportsLoading, setReportsLoading] = useState(false);

  const loadReports = async (handle: string, cursor?: string | null) => {
    setReportsLoading(true);
    const r = await api.get<{ items: OwnReport[]; nextCursor: string | null }>(
      `/v1/users/${handle}/reports${cursor ? `?cursor=${cursor}` : ''}`,
    );
    setReportsLoading(false);
    if (!r.ok || !r.data) return;
    setReports((prev) => (cursor ? [...prev, ...r.data!.items] : r.data!.items));
    setReportsCursor(r.data.nextCursor);
  };

  useEffect(() => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    api.get<Me>('/v1/users/me').then((res) => {
      setLoading(false);
      if (res.ok && res.data) {
        setMe(res.data);
        void loadReports(res.data.handle);
      }
    });
    void loadIdentity();
    void api.get<Contributions>('/v1/community/contributions').then((res) => {
      if (res.ok && res.data) setContrib(res.data);
    });
    void api.get<{ items: Achievement[] }>('/v1/community/achievements').then((res) => {
      if (!res.ok || !res.data) return;
      setAchievements(res.data.items);
      // Celebrate milestones unlocked since this profile was last viewed.
      try {
        const seen = new Set<string>(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]'));
        const fresh = res.data.items.find((a) => a.unlocked && !seen.has(a.key));
        if (fresh) {
          setCelebrating(fresh);
          setTimeout(() => setCelebrating(null), 4500);
        }
        localStorage.setItem(
          SEEN_KEY,
          JSON.stringify(res.data.items.filter((a) => a.unlocked).map((a) => a.key)),
        );
      } catch { /* ignore */ }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!loading && !me) {
    return (
      <EmptyState
        icon={<IProfile size={30} />}
        title="Not signed in"
        body="Sign in to view your profile and reports."
        action={{ label: 'Sign in', onPress: () => router.push('/auth') }}
      />
    );
  }
  if (loading) {
    return (
      <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
        <SkeletonCard />
        <SkeletonCard />
      </div>
    );
  }

  const loadIdentity = async () => {
    const res = await api.get<CivicIdentityData>('/v1/reputation/identity/me');
    if (res.ok && res.data) setIdentity(res.data);
  };

  const p = me?.profile;
  const isDiplomat = p?.residencyLevel === 'DIPLOMAT';
  const residency = p?.residencyLevel && p.residencyLevel !== 'UNDECLARED' ? RESIDENCY_LABEL[p.residencyLevel] : null;
  const place = p?.homeLocality?.name ?? p?.country?.name ?? null;

  async function save() {
    setSaving(true);
    const res = await api.patch('/v1/users/me', { displayName, bio });
    setSaving(false);
    if (res.ok) {
      toast('Profile saved', 'success');
      setEditing(false);
      const fresh = await api.get<Me>('/v1/users/me');
      if (fresh.ok && fresh.data) setMe(fresh.data);
    } else {
      toast(res.error ?? 'Save failed', 'error');
    }
  }

  async function logout() {
    await api.post('/v1/auth/logout');
    setToken(null);
    router.push('/auth');
  }

  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-5)' }}>
      {/* Hero — same editorial structure as public profiles */}
      <section className="oi-profile-hero">
        <span className="oi-profile-hero__kicker">
          {isDiplomat ? 'Accredited diplomat' : p?.isVerified ? 'Verified correspondent' : 'Correspondent'}
        </span>
        <div className="oi-profile-hero__main">
          <span className="oi-profile-hero__avatar">
            <Avatar name={p?.displayName ?? me?.handle ?? '?'} size={84} src={p?.avatarUrl ?? undefined} />
          </span>
          <div className="oi-stack" style={{ flex: 1, minWidth: 220, gap: 6 }}>
            <h1 className="oi-profile-hero__name">
              {p?.displayName ?? me?.handle}
              {p?.isVerified && <ICheck size={16} strokeWidth={2.4} style={inlineIcon} aria-label="Verified member" />}
            </h1>
            <span className="oi-profile-hero__meta">
              @{me?.handle}
              {' · '}
              <IClock size={12} style={inlineIcon} aria-hidden="true" /> Member since{' '}
              {me ? new Date(me.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : ''}
            </span>
            <span className="oi-row" style={{ gap: 'var(--oi-space-2)', flexWrap: 'wrap' }}>
              {identity?.rank && (
                <span
                  className="oi-chip"
                  style={{ color: identity.rank.accent ?? undefined, borderColor: 'currentColor' }}
                >
                  <IBolt size={12} style={inlineIcon} /> {identity.rank.name}
                </span>
              )}
              {p?.country && (
                <LocationPill countryCode={p.country.iso2} label={place ?? p.country.name} />
              )}
              {isDiplomat ? (
                <span className="oi-chip oi-chip--diplomat">
                  <IGlobe size={12} style={inlineIcon} /> Diplomat
                </span>
              ) : (
                residency && <span className="oi-chip">{residency}</span>
              )}
            </span>
          </div>
          <div className="oi-row" style={{ gap: 'var(--oi-space-2)' }}>
            <Button variant="secondary" onClick={() => {
              setDisplayName(p?.displayName ?? '');
              setBio(p?.bio ?? '');
              setEditing(true);
            }}>
              Edit profile
            </Button>
            <Menu
              label="Account options"
              align="end"
              trigger={<IMore size={14} />}
              items={[{
                label: 'Sign out',
                danger: true,
                onSelect: () => void logout(),
              }]}
            />
          </div>
        </div>
        {p?.bio && <p className="oi-profile-hero__bio">{p.bio}</p>}
        <div className="oi-profile-stats">
          <div className="oi-profile-stat"><b>{p?.reportCount ?? 0}</b><span>Reports</span></div>
          <Link href="/profile/followers" className="oi-profile-stat" style={{ textDecoration: 'none', color: 'inherit' }}>
            <b>{p?.followerCount ?? 0}</b><span>Followers</span>
          </Link>
          <Link href="/profile/following" className="oi-profile-stat" style={{ textDecoration: 'none', color: 'inherit' }}>
            <b>{p?.followingCount ?? 0}</b><span>Following</span>
          </Link>
        </div>
      </section>

      {/* Civic identity — the member's recognition portrait */}
      {identity && (
        <CivicIdentity data={identity} own onPrefsSaved={() => void loadIdentity()} />
      )}

      {/* About — account rows */}
      <section className="oi-card oi-stack" style={{ gap: 'var(--oi-space-3)', padding: 'var(--oi-space-4) var(--oi-space-5)' }}>
        <h2 className="oi-card-title" style={{ margin: 0 }}>About</h2>
        <div className="oi-about-row">
          <IPin size={14} aria-hidden="true" />
          <span className="oi-meta" style={{ minWidth: 90 }}>Location</span>
          <span className="oi-body-sm">{place ?? 'Not set'}</span>
        </div>
        <div className="oi-about-row">
          <IGlobe size={14} aria-hidden="true" />
          <span className="oi-meta" style={{ minWidth: 90 }}>Residency</span>
          <span className="oi-body-sm">
            {isDiplomat
              ? 'Diplomat — accredited coverage across all regions'
              : (residency ?? 'Undeclared')}
            {p?.residencyVerified && residency ? ' · verified' : ''}
          </span>
        </div>
        <div className="oi-about-row">
          <IInbox size={14} aria-hidden="true" />
          <span className="oi-meta" style={{ minWidth: 90 }}>Email</span>
          <span className="oi-body-sm">
            {me?.emailVerifiedAt ? 'Verified' : 'Not verified'}
          </span>
        </div>
        <div className="oi-about-row">
          <IMessages size={14} aria-hidden="true" />
          <span className="oi-meta" style={{ minWidth: 90 }}>Phone</span>
          <span className="oi-body-sm">{me?.phoneVerifiedAt ? 'Verified' : 'Not verified'}</span>
        </div>
      </section>

      {/* Contributions */}
      {contrib && (
        <section>
          <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-3)' }}>Your contributions</p>
          <div className="oi-grid oi-grid--4" style={{ marginBottom: 'var(--oi-space-4)' }}>
            <StatCard label="Reports" value={String(contrib.reports)} />
            <StatCard label="Verified reports" value={String(contrib.verifiedReports)} />
            <StatCard label="Evidence added" value={String(contrib.evidence)} />
            <StatCard label="Updates" value={String(contrib.updates)} />
            <StatCard label="Confirmations" value={String(contrib.confirmations)} />
            <StatCard label="Comments" value={String(contrib.comments)} />
            <StatCard label="Missions joined" value={String(contrib.missionsContributed)} />
            <StatCard label="Areas covered" value={String(contrib.areas.length)} />
          </div>
          {contrib.areas.length > 0 && (
            <p className="oi-caption">
              You&rsquo;ve reported from: {contrib.areas.map((a) => `${a.name} (${a.reports})`).join(' · ')}
            </p>
          )}
        </section>
      )}

      {/* Achievements */}
      {achievements.length > 0 && (
        <section>
          <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-3)' }}>Achievements</p>
          <div className="oi-grid oi-grid--4">
            {achievements.map((a) => (
              <div key={a.key} className={`oi-ach${a.unlocked ? '' : ' oi-ach--locked'}`}>
                <span className="oi-ach__icon" aria-hidden="true"><AchIcon k={a.key} /></span>
                <span className="oi-ach__title">{a.title}</span>
                <span className="oi-ach__blurb">{a.blurb}</span>
                <span className="oi-ach__progress">
                  {a.unlocked ? 'Unlocked' : `${a.progress} of ${a.target}`}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Your reports — same standard cards as every other surface */}
      <section className="oi-stack" style={{ gap: 'var(--oi-space-3)' }}>
        <h2 className="oi-card-title" style={{ margin: 0 }}>
          Your reports{reports.length ? ` · ${p?.reportCount ?? reports.length}` : ''}
        </h2>
        {reports.length === 0 && !reportsLoading && (
          <EmptyState
            icon={<IFeed size={30} />}
            title="No reports yet"
            body="Your published reports will appear here."
            action={{ label: 'File a report', onPress: () => router.push('/report') }}
          />
        )}
        {reports.map((r) => (
          <div key={r.id} onMouseEnter={() => router.prefetch(`/intel/${r.id}`)}>
            <IntelCard
              variant={intelVariant(r)}
              intel={toCardData(r, {
                username: me!.handle,
                displayName: p?.displayName,
                avatarUrl: p?.avatarUrl ?? undefined,
                verified: p?.isVerified,
              })}
              onPress={(id) => { router.prefetch(`/intel/${id}`); router.push(`/intel/${id}`); }}
            />
          </div>
        ))}
        {reportsLoading && <SkeletonCard />}
        {reportsCursor && !reportsLoading && (
          <Button variant="ghost" onClick={() => void loadReports(me!.handle, reportsCursor)}>Load more</Button>
        )}
      </section>

      {celebrating && (
        <div className="oi-celebrate" role="status">
          <span className="oi-celebrate__icon" aria-hidden="true"><AchIcon k={celebrating.key} /></span>
          <span className="oi-stack" style={{ gap: 2 }}>
            <span className="oi-card-title">{celebrating.title} unlocked</span>
            <span className="oi-caption">{celebrating.blurb}</span>
          </span>
        </div>
      )}

      {/* Edit — platform modal (Esc + overlay dismiss) */}
      <Modal
        open={editing}
        onClose={() => setEditing(false)}
        title="Edit profile"
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
            <Button loading={saving} onClick={save}>Save</Button>
          </>
        }
      >
        <div className="oi-stack" style={{ gap: 'var(--oi-space-3)' }}>
          <input
            className="oi-input"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Display name"
          />
          <textarea
            className="oi-input"
            rows={3}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Bio"
          />
        </div>
      </Modal>
    </div>
  );
}
