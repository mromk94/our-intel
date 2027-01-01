'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Avatar, EmptyState } from '@our-intel/ui';
import { api } from '../../../../../lib/api';
import { ScreenStub } from '../../../../../components/screen-stub';
import { SheriffBadge } from '../../../../../components/sheriff-badge';
import { IClock, IFlag, IPeople } from '../../../../../components/icons';

interface Announcement {
  id: string; body: string; createdAt: string; expiresAt: string | null; level: string;
}

interface Commission {
  id: string; level: string; status: string; isCaretaker: boolean;
  badge: 'ELECTED' | 'CARETAKER' | null;
  commissionRef: string | null; certificationRef: string | null;
  termStartAt: string; termEndsAt: string;
  country: string | null; countryIso: string | null;
  adminArea: string | null; locality: string | null;
  electionId: string | null; electionName: string | null; electionAt: string | null;
  statement: string | null;
  announcements: Announcement[];
}

interface Stats {
  casesHandled: number; casesResolved: number; avgResponseHours: number | null;
  appealsFiled: number; appealsUpheld: number; decisionsOverturned: number;
  totalActions: number; reversedActions: number; reversalRate: number;
  byKind: Record<string, number>;
}

interface SheriffRecord {
  holder: { id: string; handle: string; displayName: string | null; avatarUrl: string | null };
  badge: 'ELECTED' | 'CARETAKER' | null;
  commissions: Commission[];
}

const fmtD = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
const nodeOf = (c: Commission) => c.locality ?? c.adminArea ?? c.country ?? '—';

const tile = (label: string, value: string | number) => (
  <div key={label} style={{
    padding: '10px 12px', borderRadius: 'var(--oi-radius-md)',
    border: '1px solid var(--oi-border-subtle)', display: 'grid', gap: 2,
  }}>
    <span style={{ fontSize: 20, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
    <span className="oi-meta" style={{ fontSize: 11 }}>{label}</span>
  </div>
);

/**
 * Public sheriff record — the member's claim to community office is
 * inspectable by anyone: badge (live-derived), jurisdiction, term,
 * election provenance, candidacy statement, public notices, and
 * resolution/oversight aggregates. Confidential material never loads here.
 */
export default function SheriffRecordPage() {
  const params = useParams<{ id: string }>();
  const [rec, setRec] = useState<SheriffRecord | null>(null);
  const [stats, setStats] = useState<globalThis.Record<string, Stats>>({});
  const [state, setState] = useState<'loading' | 'ok' | 'notfound'>('loading');
  const userId = params.id;

  useEffect(() => {
    void api.get<SheriffRecord>(`/v1/governance/sheriff/users/${userId}/record`).then(async (r) => {
      if (!r.ok || !r.data) { setState('notfound'); return; }
      setRec(r.data); setState('ok');
      for (const c of r.data.commissions) {
        void api.get<Stats>(`/v1/governance/sheriff/commissions/${c.id}/accountability`).then((s) => {
          if (s.ok && s.data) setStats((p) => ({ ...p, [c.id]: s.data! }));
        });
      }
    });
  }, [userId]);

  if (state === 'loading') {
    return <ScreenStub title="Sheriff record" purpose="Loading the public commission record…"><p className="oi-meta">Loading…</p></ScreenStub>;
  }
  if (state === 'notfound' || !rec) {
    return (
      <ScreenStub title="Sheriff record" purpose="Public commission record.">
        <EmptyState icon={<IFlag size={30} />} title="No sheriff record" body="This member holds no commissions, or the profile is unavailable." />
      </ScreenStub>
    );
  }

  const live = rec.commissions.filter((c) => c.badge);
  const past = rec.commissions.filter((c) => !c.badge);

  const commissionCard = (c: Commission) => {
    const s = stats[c.id];
    return (
      <section key={c.id} className="oi-card" style={{ display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <SheriffBadge kind={c.badge} jurisdiction={nodeOf(c)} />
          {!c.badge ? <span className="oi-badge" style={{ color: 'var(--oi-text-tertiary)' }}>{c.status.toLowerCase()}</span> : null}
          <span className="oi-meta" style={{ marginLeft: 'auto', fontFamily: 'monospace', fontSize: 11 }}>
            {c.commissionRef ?? 'no ref'}
          </span>
        </div>

        <div className="oi-meta" style={{ display: 'grid', gap: 3 }}>
          <span><IPeople size={12} style={{ verticalAlign: -1 }} /> Jurisdiction: {nodeOf(c)} · {c.level.toLowerCase()}</span>
          <span><IClock size={12} style={{ verticalAlign: -1 }} /> Term: {fmtD(c.termStartAt)} → {fmtD(c.termEndsAt)}</span>
          {c.electionId ? (
            <span>
              <IFlag size={12} style={{ verticalAlign: -1 }} /> Mandate:{' '}
              <Link href={`/elections/${c.electionId}`} style={{ color: 'var(--oi-accent)' }}>
                {c.electionName ?? 'community election'}
              </Link>
              {c.electionAt ? ` · certified ${fmtD(c.electionAt)}` : ''}
              {c.certificationRef ? ` · ${c.certificationRef}` : ''}
            </span>
          ) : (
            <span><IFlag size={12} style={{ verticalAlign: -1 }} /> Mandate: direct appointment (no election)</span>
          )}
        </div>

        {c.statement ? (
          <blockquote style={{
            margin: 0, padding: '10px 12px',
            borderLeft: '3px solid var(--oi-accent)', borderRadius: 'var(--oi-radius-md)',
            background: 'var(--oi-surface-2, rgba(255,255,255,0.03))',
          }}>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 4 }}>CANDIDATE STATEMENT</div>
            <div style={{ fontSize: 14 }}>{c.statement}</div>
          </blockquote>
        ) : null}

        {c.announcements.length > 0 ? (
          <div style={{ display: 'grid', gap: 6 }}>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>COMMUNITY ANNOUNCEMENTS</div>
            {c.announcements.map((a) => (
              <div key={a.id} style={{
                padding: '8px 12px', borderRadius: 'var(--oi-radius-md)',
                border: '1px solid var(--oi-border-subtle)', borderLeft: '3px solid var(--oi-accent)',
                fontSize: 13,
              }}>
                {a.body}
                <div className="oi-meta" style={{ marginTop: 4 }}>
                  community sheriff{c.isCaretaker ? ' (caretaker)' : ''} · {fmtD(a.createdAt)}
                  {a.expiresAt ? ` · expires ${fmtD(a.expiresAt)}` : ''}
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {s ? (
          <div>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 6 }}>
              PUBLIC RECORD — resolution and oversight, not volume
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
              {tile('Cases handled', s.casesHandled)}
              {tile('Cases resolved', s.casesResolved)}
              {tile('Avg response', s.avgResponseHours === null ? '—' : `${s.avgResponseHours}h`)}
              {tile('Appeals filed', s.appealsFiled)}
              {tile('Appeals upheld', s.appealsUpheld)}
              {tile('Decisions overturned', s.decisionsOverturned)}
            </div>
          </div>
        ) : null}
      </section>
    );
  };

  return (
    <ScreenStub
      title={rec.holder.displayName ?? `@${rec.holder.handle}`}
      purpose="Public sheriff record — community office, mandate, and accountability."
    >
      <div style={{ display: 'grid', gap: 'var(--oi-space-4)' }}>
        {/* Identity */}
        <section className="oi-card" style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <Avatar name={rec.holder.displayName ?? rec.holder.handle} size={72} src={rec.holder.avatarUrl} />
          <div style={{ display: 'grid', gap: 6, minWidth: 200 }}>
            <h2 className="oi-title" style={{ margin: 0, fontSize: 20 }}>
              {rec.holder.displayName ?? `@${rec.holder.handle}`}
            </h2>
            <Link href={`/u/${rec.holder.handle}`} className="oi-meta" style={{ color: 'var(--oi-accent)' }}>
              @{rec.holder.handle} — public profile →
            </Link>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <SheriffBadge kind={rec.badge} jurisdiction={live[0] ? nodeOf(live[0]) : null} />
              {!rec.badge ? <span className="oi-badge" style={{ color: 'var(--oi-text-tertiary)' }}>no active commission</span> : null}
            </div>
          </div>
        </section>

        {live.length > 0 ? (
          <>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>CURRENT OFFICE</div>
            {live.map(commissionCard)}
          </>
        ) : null}
        {past.length > 0 ? (
          <>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>PREVIOUS COMMISSIONS</div>
            {past.map(commissionCard)}
          </>
        ) : null}
      </div>
    </ScreenStub>
  );
}
