'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { EmptyState, ProfileCard, SkeletonCard } from '@our-intel/ui';
import { api } from '../../../../lib/api';
import { IPeople } from '../../../../components/icons';

interface Entry {
  since: string;
  user: {
    id: string;
    handle: string;
    profile?: {
      displayName?: string;
      avatarUrl?: string | null;
      isVerified?: boolean;
      followerCount?: number;
      country?: { iso2: string; name: string } | null;
    } | null;
  };
}

/** Following list — real API. */
export default function FollowingPage() {
  const [items, setItems] = useState<Entry[] | null>(null);

  useEffect(() => {
    api.get<{ items: Entry[] }>('/v1/social/following').then((res) => {
      setItems(res.ok ? (res.data?.items ?? []) : []);
    });
  }, []);

  if (items === null) {
    return (
      <div className="oi-stack" style={{ gap: 'var(--oi-space-3)' }}>
        <SkeletonCard /><SkeletonCard /><SkeletonCard />
      </div>
    );
  }
  if (!items.length) {
    return (
      <EmptyState
        icon={<IPeople size={30} />}
        title="Not following anyone"
        body="Find people to follow — their reports show up in your Following feed."
      />
    );
  }
  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
      {items.map((e) => (
        <Link key={e.user.id} href={`/u/${e.user.handle}`} style={{ textDecoration: 'none' }}>
          <ProfileCard
            name={e.user.profile?.displayName ?? e.user.handle}
            handle={`@${e.user.handle}`}
            avatarUrl={e.user.profile?.avatarUrl}
            verified={e.user.profile?.isVerified}
            meta={e.user.profile?.country?.name}
          />
        </Link>
      ))}
    </div>
  );
}
