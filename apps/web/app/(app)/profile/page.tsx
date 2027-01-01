'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Avatar, Button, EmptyState, LocationPill, StatCard, useToast } from '@our-intel/ui';
import { api, getToken, setToken } from '../../../lib/api';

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

/** Own profile — real data, edit dialog, followers/following entries. */
export default function ProfilePage() {
  const router = useRouter();
  const { toast } = useToast();
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    api.get<Me>('/v1/users/me').then((res) => {
      setLoading(false);
      if (res.ok && res.data) setMe(res.data);
    });
  }, []);

  if (!loading && !me) {
    return (
      <EmptyState
        icon="👤"
        title="Not signed in"
        body="Sign in to view your profile and reports."
        action={{ label: 'Sign in', onPress: () => router.push('/auth') }}
      />
    );
  }

  const p = me?.profile;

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
      <div className="oi-row" style={{ alignItems: 'center' }}>
        <Avatar name={p?.displayName ?? me?.handle ?? '?'} size={56} src={p?.avatarUrl ?? undefined} />
        <div className="oi-stack" style={{ flex: 1, gap: 2 }}>
          <span className="oi-card-title">{p?.displayName ?? me?.handle}</span>
          <span className="oi-meta">@{me?.handle}</span>
          {p?.country && (
            <span>
              <LocationPill
                countryCode={p.country.iso2}
                label={p.homeLocality?.name ?? p.country.name}
              />
            </span>
          )}
        </div>
        <Button variant="secondary" size="sm" onClick={() => {
          setDisplayName(p?.displayName ?? '');
          setBio(p?.bio ?? '');
          setEditing(true);
        }}>
          Edit profile
        </Button>
      </div>

      {p?.bio && <p className="oi-body-sm oi-text-secondary">{p.bio}</p>}

      <div className="oi-grid oi-grid--4" style={{ margin: 'var(--oi-space-4) 0' }}>
        <StatCard label="Reports" value={String(p?.reportCount ?? 0)} />
        <Link href="/profile/followers" style={{ textDecoration: 'none' }}>
          <StatCard label="Followers" value={String(p?.followerCount ?? 0)} />
        </Link>
        <Link href="/profile/following" style={{ textDecoration: 'none' }}>
          <StatCard label="Following" value={String(p?.followingCount ?? 0)} />
        </Link>
        <StatCard
          label="Residency"
          value={p?.residencyVerified ? `✓ ${p.residencyLevel}` : (p?.residencyLevel ?? '—')}
        />
      </div>

      <p className="oi-meta">
        {me?.emailVerifiedAt ? '✓ Email verified' : 'Email unverified'}
        {' · '}
        {me?.phoneVerifiedAt ? '✓ Phone verified' : 'Phone unverified'}
        {' · '}Joined {me ? new Date(me.createdAt).toLocaleDateString() : ''}
      </p>

      <EmptyState
        icon="📄"
        title="No reports yet"
        body="Your published reports will appear here."
      />

      <Button variant="ghost" onClick={logout}>Sign out</Button>

      {editing && (
        <div className="oi-glass oi-glass--floating oi-stack" style={{ gap: 'var(--oi-space-3)', position: 'fixed', inset: 'auto 0 0 0', padding: 'var(--oi-space-5)', zIndex: 50, borderRadius: 'var(--oi-radius-xl) var(--oi-radius-xl) 0 0' }}>
          <span className="oi-card-title">Edit profile</span>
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
          <div className="oi-row" style={{ gap: 'var(--oi-space-2)', justifyContent: 'flex-end' }}>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
            <Button size="sm" loading={saving} onClick={save}>Save</Button>
          </div>
        </div>
      )}
    </div>
  );
}
