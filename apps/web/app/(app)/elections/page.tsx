'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button, EmptyState, FilterChip, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../lib/api';
import { ScreenStub } from '../../../components/screen-stub';

interface Election {
  id: string; level: string; status: string; seats: number;
  name: string | null; description: string | null;
  country: string | null; countryIso: string | null;
  adminArea: string | null; locality: string | null;
  nominationsOpenAt: string; nominationsCloseAt: string;
  votingOpenAt: string; votingCloseAt: string;
  publishedAt: string | null;
}

interface JurisdictionComm {
  id: string; level: string; termEndsAt: string; isCaretaker: boolean;
  holder: { handle: string; profile: { displayName: string | null; avatarUrl: string | null } | null };
}

interface SheriffNotice {
  id: string; body: string; createdAt: string; expiresAt: string | null;
  level: string; issuedBy: string;
  sheriff: { handle: string; displayName: string | null; commissionRef: string | null; caretaker: boolean };
}

const STATUS_TONE: Record<string, string> = {
  NOMINATIONS: 'var(--oi-warn, #d9a441)', VOTING: 'var(--oi-accent)',
  TALLYING: 'var(--oi-warn, #d9a441)', CHALLENGED: 'var(--oi-danger)',
  CERTIFIED: 'var(--oi-success, #2da56f)', SCHEDULED: 'var(--oi-text-tertiary)',
  CANCELLED: 'var(--oi-danger)',
};
const PHASE_LABEL: Record<string, string> = {
  SCHEDULED: 'Scheduled', NOMINATIONS: 'Nominations open', VOTING: 'Voting open',
  TALLYING: 'Tallying', CHALLENGED: 'Challenged', CERTIFIED: 'Certified', CANCELLED: 'Cancelled',
};
const FILTERS = ['', 'NOMINATIONS', 'VOTING', 'TALLYING', 'CERTIFIED'];

const fmtD = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—';
const nodeOf = (e: Election) => e.locality ?? e.adminArea ?? e.country ?? '—';

/**
 * Community elections — the public ballot box. Every scheduled, open, and
 * decided sheriff election is inspectable; signed-in members can stand,
 * vote, and challenge through each election's page.
 */
export default function ElectionsPage() {
  const { toast } = useToast();
  const [status, setStatus] = useState('VOTING');
  const [items, setItems] = useState<Election[] | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [home, setHome] = useState<{
    commissions: JurisdictionComm[]; elections: Election[]; announcements?: SheriffNotice[];
  } | null>(null);
  const [sheriff, setSheriff] = useState(false);

  useEffect(() => setSignedIn(!!getToken()), []);

  useEffect(() => {
    void api.get<{ items: Election[] }>(`/v1/governance/elections${status ? `?status=${status}` : ''}`).then((r) => {
      if (r.ok && r.data) setItems(r.data.items);
      else { setItems([]); if (r.error) toast(r.error, 'error'); }
    });
  }, [status, toast]);

  // Home-node commissions + open elections — the member's own jurisdiction.
  useEffect(() => {
    if (!signedIn) return;
    void api.get<{ profile?: { countryId?: string; homeLocalityId?: string } | null }>('/v1/users/me').then(async (m) => {
      const p = m.data?.profile;
      if (!p?.countryId) return;
      const q = p.homeLocalityId
        ? `localityId=${p.homeLocalityId}`
        : `countryId=${p.countryId}`;
      const j = await api.get<{
        commissions: JurisdictionComm[]; elections: Election[]; announcements?: SheriffNotice[];
      }>(`/v1/governance/jurisdictions?${q}`);
      if (j.ok && j.data) setHome(j.data);
    });
    void api.get<{ isSheriff: boolean }>('/v1/governance/sheriff/mine').then((r) => {
      if (r.ok && r.data) setSheriff(r.data.isSheriff);
    });
  }, [signedIn]);

  return (
    <ScreenStub
      title="Community Elections"
      purpose="Sheriffs are elected by the community they serve — stand, vote, and hold them accountable."
      actions={sheriff ? (
        <Link href="/sheriff"><Button size="sm">Sheriff console</Button></Link>
      ) : undefined}
    >
      {home && (home.commissions.length > 0 || home.elections.length > 0 || (home.announcements?.length ?? 0) > 0) && (
        <section className="oi-card" style={{ marginBottom: 'var(--oi-space-6)' }}>
          <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 8 }}>
            YOUR COMMUNITY
          </div>
          {(home.announcements ?? []).map((a) => (
            <div key={a.id} style={{
              padding: '10px 12px', marginBottom: 8, borderRadius: 'var(--oi-radius-md)',
              border: '1px solid var(--oi-border-subtle)', borderLeft: '3px solid var(--oi-accent)',
            }}>
              <div className="oi-caption" style={{ color: 'var(--oi-accent)', marginBottom: 4 }}>
                Community Sheriff{a.sheriff.caretaker ? ' (caretaker)' : ''} · @{a.sheriff.handle}
                {a.sheriff.commissionRef ? ` · ${a.sheriff.commissionRef}` : ''}
              </div>
              <div style={{ fontSize: 14 }}>{a.body}</div>
              <div className="oi-meta" style={{ marginTop: 4 }}>{fmtD(a.createdAt)}</div>
            </div>
          ))}
          {home.commissions.map((c) => (
            <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0' }}>
              <span style={{ fontSize: 14 }}>
                <strong>@{c.holder.handle}</strong> — community sheriff · {c.level.toLowerCase()}
                {c.isCaretaker ? <span className="oi-badge" style={{ marginLeft: 8 }}>caretaker</span> : null}
              </span>
              <span className="oi-meta" style={{ marginLeft: 'auto' }}>term ends {fmtD(c.termEndsAt)}</span>
            </div>
          ))}
          {home.elections.map((e) => (
            <div key={e.id} style={{ padding: '4px 0' }}>
              <Link href={`/elections/${e.id}`} style={{ fontSize: 14 }}>
                {e.name ?? 'Sheriff election'} — {PHASE_LABEL[e.status] ?? e.status}
              </Link>
            </div>
          ))}
        </section>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 'var(--oi-space-4)', flexWrap: 'wrap' }}>
        {FILTERS.map((s) => (
          <FilterChip key={s || 'all'} active={status === s} onClick={() => setStatus(s)}>
            {s ? (PHASE_LABEL[s] ?? s) : 'All'}
          </FilterChip>
        ))}
      </div>

      {!items && <p className="oi-meta">Loading elections…</p>}
      {items && items.length === 0 && (
        <EmptyState
          title="No elections here yet"
          body="When your community schedules a sheriff election it will appear here."
        />
      )}
      <div style={{ display: 'grid', gap: 'var(--oi-space-4)' }}>
        {(items ?? []).map((e) => (
          <Link key={e.id} href={`/elections/${e.id}`} style={{ textDecoration: 'none', color: 'inherit' }}>
            <article className="oi-card" style={{ display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <h2 className="oi-title" style={{ fontSize: 17, margin: 0 }}>
                  {e.name ?? 'Community sheriff election'}
                </h2>
                <span className="oi-badge" style={{ color: STATUS_TONE[e.status], borderColor: 'currentColor' }}>
                  {PHASE_LABEL[e.status] ?? e.status}
                </span>
                {e.seats > 1 ? <span className="oi-meta">{e.seats} seats</span> : null}
              </div>
              <div className="oi-meta">
                {nodeOf(e)} · {e.level.toLowerCase()} jurisdiction
              </div>
              {e.description ? (
                <p className="oi-meta" style={{ color: 'var(--oi-text-secondary)', margin: 0 }}>{e.description}</p>
              ) : null}
              <div className="oi-meta">
                Nominations {fmtD(e.nominationsOpenAt)}–{fmtD(e.nominationsCloseAt)} ·
                Voting {fmtD(e.votingOpenAt)}–{fmtD(e.votingCloseAt)}
              </div>
            </article>
          </Link>
        ))}
      </div>
    </ScreenStub>
  );
}
