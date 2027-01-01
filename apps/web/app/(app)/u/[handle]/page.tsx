'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Avatar, Button, EmptyState, LocationPill, StatCard, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../../lib/api';
import { IProfile } from '../../../../components/icons';
import { ICheck, inlineIcon } from '../../../../components/icons';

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

/** Public profile — real data + follow/block. */
export default function PublicProfilePage() {
  const params = useParams<{ handle: string }>();
  const { toast } = useToast();
  const [user, setUser] = useState<PublicUser | null>(null);
  const [rel, setRel] = useState<Rel | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'notfound'>('loading');

  const handle = decodeURIComponent(params.handle ?? '').replace(/^@/, '');

  useEffect(() => {
    api.get<PublicUser>(`/v1/users/${handle}`).then(async (res) => {
      if (!res.ok || !res.data) {
        setState('notfound');
        return;
      }
      setUser(res.data);
      setState('ok');
      if (getToken()) {
        const r = await api.get<Rel>(`/v1/social/relationship/${res.data.id}`);
        if (r.ok && r.data) setRel(r.data);
      }
    });
  }, [handle]);

  if (state === 'notfound') {
    return <EmptyState icon={<IProfile size={30} />} title="User not found" body="This profile is unavailable or private." />;
  }

  const p = user?.profile;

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
    }
  }

  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-5)' }}>
      <div className="oi-row" style={{ alignItems: 'center' }}>
        <Avatar name={p?.displayName ?? user?.handle ?? '?'} size={56} src={p?.avatarUrl} />
        <div className="oi-stack" style={{ flex: 1, gap: 2 }}>
          <span className="oi-card-title">{p?.displayName ?? user?.handle}</span>
          <span className="oi-meta">@{user?.handle}{p?.isVerified && <> <ICheck size={12} strokeWidth={2.2} style={inlineIcon} /></>}</span>
          {p?.country && (
            <span>
              <LocationPill countryCode={p.country.iso2} label={p.homeLocality?.name ?? p.country.name} />
            </span>
          )}
        </div>
        {getToken() && (
          <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
            <Button variant={rel?.following ? 'secondary' : 'primary'} size="sm" onClick={toggleFollow}>
              {rel?.following ? 'Following' : rel?.followedBy ? 'Follow back' : 'Follow'}
            </Button>
            <Button variant="ghost" size="sm" onClick={toggleBlock}>
              {rel?.blocked ? 'Unblock' : 'Block'}
            </Button>
          </div>
        )}
      </div>

      {p?.bio && <p className="oi-body-sm oi-text-secondary">{p.bio}</p>}

      <div className="oi-grid oi-grid--3" style={{ margin: 'var(--oi-space-4) 0' }}>
        <StatCard label="Reports" value={String(p?.reportCount ?? 0)} />
        <StatCard label="Followers" value={String(p?.followerCount ?? 0)} />
        <StatCard label="Following" value={String(p?.followingCount ?? 0)} />
      </div>

      <p className="oi-meta">Joined {user ? new Date(user.createdAt).toLocaleDateString() : ''}</p>
    </div>
  );
}
