'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { EmptyState, FilterChip, SkeletonCard } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { Hint, LoadingNote } from '../../../components/plain-ux';
import { api } from '../../../lib/api';
import { say } from '../../../lib/delight';
import { markExplored } from '../../../lib/learn';
import { friendlyError } from '../../../lib/plain';
import { flagEmoji } from '../../../lib/intel';
import { IAlert, IChevronRight } from '../../../components/icons';

type IncidentStatus = 'UNKNOWN' | 'DEVELOPING' | 'ACTIVE' | 'RESOLVED' | 'CLOSED';

interface IncidentRow {
  id: string; publicRef: string; title: string; summary: string | null;
  status: IncidentStatus; startedAt: string; resolvedAt: string | null;
  country: { iso2: string; name: string } | null;
  adminArea: { name: string } | null;
  _count: { reports: number };
}

const STATUS_META: Record<IncidentStatus, { label: string; cls: string }> = {
  UNKNOWN: { label: 'Unclassified', cls: 'unknown' },
  DEVELOPING: { label: 'Developing', cls: 'developing' },
  ACTIVE: { label: 'Active', cls: 'active' },
  RESOLVED: { label: 'Resolved', cls: 'resolved' },
  CLOSED: { label: 'Closed', cls: 'closed' },
};

const FILTERS: { key: string; label: string; match: (s: IncidentStatus) => boolean }[] = [
  { key: 'all', label: 'All rooms', match: () => true },
  { key: 'live', label: 'Live', match: (s) => s === 'DEVELOPING' || s === 'ACTIVE' },
  { key: 'resolved', label: 'Resolved', match: (s) => s === 'RESOLVED' || s === 'CLOSED' },
];

const relTime = (iso?: string | null) => {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

/** Incident Rooms index — every open space, filterable by lifecycle. */
export default function IncidentsPage() {
  const [items, setItems] = useState<IncidentRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    markExplored('incidents');

    void (async () => {
      const r = await api.get<{ items: IncidentRow[] }>('/v1/incidents?limit=50');
      if (r.ok && r.data) setItems(r.data.items);
      else setError(friendlyError(r.error, 'Incident rooms are unavailable right now.'));
    })();
  }, []);

  const match = FILTERS.find((f) => f.key === filter) ?? FILTERS[0];
  const shown = (items ?? []).filter((i) => match.match(i.status));

  return (
    <ScreenStub
      title="Incident Rooms"
      purpose="Follow developing situations — one organized, continuously updated space per incident."
    >
      <Hint id="incident-rooms">
        A room gathers every report, update, piece of evidence and discussion about one incident
        into a single timeline. Follow a room to get notified when it changes.
      </Hint>

      <div className="oi-strip" role="tablist" aria-label="Filter rooms" style={{ marginBottom: 'var(--oi-space-4)' }}>
        {FILTERS.map((f) => (
          <FilterChip key={f.key} role="tab" aria-selected={filter === f.key} active={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label}
          </FilterChip>
        ))}
      </div>

      {error && (
        <EmptyState title="Couldn't load rooms" body={error} />
      )}
      {!error && items === null && (
        <>
          <div className="oi-stack">{[0, 1, 2].map((i) => <SkeletonCard key={i} />)}</div>
          <LoadingNote label={say.loadingIncidents} />
        </>
      )}
      {!error && items !== null && shown.length === 0 && (
        <EmptyState
          title={filter === 'all' ? 'No incident rooms yet' : `No ${match.label.toLowerCase()} rooms`}
          body="Moderators open a room when several reports describe the same situation. When that happens near you, it lands here."
        />
      )}

      <div className="oi-stack">
        {shown.map((i) => {
          const sm = STATUS_META[i.status] ?? STATUS_META.UNKNOWN;
          return (
            <Link key={i.id} href={`/incidents/${i.publicRef}`} className="oi-room-card">
              <span className={`oi-room-status oi-room-status--${sm.cls}`}>
                <IAlert size={13} /> {sm.label}
              </span>
              <div className="oi-room-card__main">
                <strong>{i.title}</strong>
                {i.summary && <p>{i.summary.slice(0, 140)}{i.summary.length > 140 ? '…' : ''}</p>}
                <span className="oi-room-card__meta">
                  {i.publicRef} · {[i.adminArea?.name, i.country ? `${flagEmoji(i.country.iso2)} ${i.country.name}` : null].filter(Boolean).join(', ') || 'Unlocated'}
                  {' · '}{i._count.reports} {i._count.reports === 1 ? 'report' : 'reports'}
                  {' · '}started {relTime(i.startedAt)}
                  {i.resolvedAt ? ` · resolved ${relTime(i.resolvedAt)}` : ''}
                </span>
              </div>
              <IChevronRight size={16} />
            </Link>
          );
        })}
      </div>
    </ScreenStub>
  );
}
