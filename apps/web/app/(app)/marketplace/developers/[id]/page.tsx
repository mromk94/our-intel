'use client';

import { use, useEffect, useState } from 'react';
import { EmptyState, SkeletonCard } from '@our-intel/ui';
import { api } from '../../../../../lib/api';
import { ScreenStub } from '../../../../../components/screen-stub';
import { ListingTile, type ListingCard } from '../../shared';

interface DevProfile {
  id: string; displayName: string; bio?: string | null; website?: string | null; verified: boolean;
  createdAt: string;
  listings: ListingCard[];
}

/** Public developer identity — what they publish, never their private data. */
export default function DeveloperPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [dev, setDev] = useState<DevProfile | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    void api.get<DevProfile>(`/v1/marketplace/developers/${id}`).then((r) => {
      if (r.ok && r.data) setDev(r.data); else setMissing(true);
    });
  }, [id]);

  if (missing) {
    return (
      <ScreenStub title="Developer" purpose="">
        <EmptyState title="Developer not found" body="This developer has no public marketplace profile." />
      </ScreenStub>
    );
  }
  if (!dev) return <ScreenStub title="Developer" purpose=""><SkeletonCard /></ScreenStub>;

  return (
    <ScreenStub title={dev.displayName} purpose={dev.bio ?? 'Marketplace developer'}>
      <div style={{ display: 'grid', gap: 'var(--oi-space-4)' }}>
        <div className="oi-card oi-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span>
            {dev.verified && <span className="oi-badge" style={{ color: 'var(--oi-ok, #3fb27f)', borderColor: 'currentColor', marginRight: 8 }}>✓ Verified developer</span>}
            <span className="oi-caption">Publishing since {new Date(dev.createdAt).toLocaleDateString()}</span>
          </span>
          {dev.website && (
            <a className="oi-caption" href={dev.website} target="_blank" rel="noreferrer">{dev.website}</a>
          )}
        </div>
        <p className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', margin: 0 }}>
          PUBLISHED AGENTS ({dev.listings.length})
        </p>
        {dev.listings.length === 0 && <EmptyState title="Nothing published yet" body="This developer hasn't shipped an agent yet." />}
        <div style={{ display: 'grid', gap: 'var(--oi-space-3)', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
          {dev.listings.map((l) => <ListingTile key={l.id} l={l} />)}
        </div>
      </div>
    </ScreenStub>
  );
}
