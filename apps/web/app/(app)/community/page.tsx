'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Avatar, EmptyState } from '@our-intel/ui';
import { api, getToken } from '../../../lib/api';
import { ScreenStub } from '../../../components/screen-stub';
import { SheriffBadge } from '../../../components/sheriff-badge';
import { IPeople } from '../../../components/icons';

interface Commission {
  id: string; level: string; termStartAt: string; termEndsAt: string;
  isCaretaker: boolean; badge: 'ELECTED' | 'CARETAKER';
  commissionRef: string | null; certificationRef: string | null;
  holder: { id: string; handle: string; profile: { displayName: string | null; avatarUrl: string | null } | null };
}

interface Candidacy { handle: string; displayName: string | null; statement: string | null }

interface Election {
  id: string; level: string; status: string; seats: number; kind?: 'REGULAR' | 'RECALL';
  name: string | null; country: string | null; adminArea: string | null; locality: string | null;
  nominationsOpenAt: string; nominationsCloseAt: string;
  votingOpenAt: string; votingCloseAt: string; certifiedAt: string | null;
  resultRef: string | null;
  candidacies?: Candidacy[];
  winners?: { userId: string; handle: string; displayName: string | null; commissionRef: string | null }[];
  recall?: {
    petitionRef: string; sheriffHandle: string | null; commissionRef: string | null;
    reason: string; choices: Record<string, number> | null;
  } | null;
}

interface Petition {
  id: string; petitionRef: string; level: string; status: string;
  reason: string; threshold: number; signatureCount: number;
  closesAt: string; qualifiedAt: string | null;
  commission: { commissionRef: string | null; user: { handle: string } };
  election: { id: string; status: string } | null;
}

interface Notice {
  id: string; body: string; createdAt: string; expiresAt: string | null; level: string;
  sheriff: { handle: string; displayName: string | null; commissionRef: string | null; caretaker: boolean };
}

interface Jurisdiction {
  commissions: Commission[]; elections: Election[]; results: Election[];
  petitions: Petition[]; announcements: Notice[];
}

interface CommunityStanding {
  champions: {
    current?: {
      holder: { handle: string; displayName?: string | null };
      period: { start: string; end: string }; status: string;
    } | null;
    previous?: {
      holder: { handle: string; displayName?: string | null };
      period: { start: string; end: string }; status: string;
    }[];
  } | null;
  topContributors?: { rank: number; score: number; identity: { label: string } }[] | null;
  milestones: { key: string; name: string; threshold: number; progress: number; achievedAt?: string | null }[];
  contributionSummary: { byStatus: { status: string; count: number }[]; qualifyingLast30d: number };
}

const fmtD = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
const PHASE: Record<string, string> = {
  SCHEDULED: 'Scheduled', NOMINATIONS: 'Nominations open', VOTING: 'Voting open',
  TALLYING: 'Tallying', CHALLENGED: 'Challenged', CERTIFIED: 'Certified', CANCELLED: 'Cancelled',
};
const nodeOf = (e: { adminArea: string | null; locality: string | null; country: string | null }) =>
  e.locality ?? e.adminArea ?? e.country ?? null;

/**
 * Community governance — a jurisdiction's public civic record: who holds
 * office, how they got it, what they're deciding, and what the community
 * has decided before. Recall petitions and election results are public.
 */
function CommunityInner() {
  const sp = useSearchParams();
  const [data, setData] = useState<Jurisdiction | null>(null);
  const [standing, setStanding] = useState<CommunityStanding | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'empty'>('loading');

  const q = new URLSearchParams();
  const countryId = sp.get('countryId'); const adminAreaId = sp.get('adminAreaId'); const localityId = sp.get('localityId');
  if (countryId) q.set('countryId', countryId);
  if (adminAreaId) q.set('adminAreaId', adminAreaId);
  if (localityId) q.set('localityId', localityId);
  const qs = q.toString();

  useEffect(() => {
    const load = async (query: string) => {
      const r = await api.get<Jurisdiction>(`/v1/governance/jurisdictions?${query}`);
      if (r.ok && r.data) { setData(r.data); setState('ok'); return true; }
      return false;
    };
    const loadStanding = async (query: string) => {
      const p = new URLSearchParams(query);
      const s = p.get('localityId') ? 'LOCALITY' : p.get('adminAreaId') ? 'ADMIN_AREA' : 'COUNTRY';
      const sid = p.get('localityId') ?? p.get('adminAreaId') ?? p.get('countryId');
      if (!sid) return;
      const r = await api.get<CommunityStanding>(
        `/v1/reputation/archive/community?scope=${s}&scopeId=${sid}`,
      );
      if (r.ok && r.data) setStanding(r.data);
    };
    void (async () => {
      if (qs) {
        void loadStanding(qs);
        if (await load(qs)) return;
      }
      // Fall back to the member's home node.
      if (getToken()) {
        const m = await api.get<{ profile?: { countryId?: string; homeLocalityId?: string } | null }>('/v1/users/me');
        const p = m.data?.profile;
        if (p?.countryId) {
          const query = p.homeLocalityId ? `localityId=${p.homeLocalityId}` : `countryId=${p.countryId}`;
          void loadStanding(query);
          if (await load(query)) return;
        }
      }
      setState('empty');
    })();
  }, [qs]);

  const place = data
    ? nodeOf({ adminArea: data.elections[0]?.adminArea ?? data.results[0]?.adminArea ?? null, locality: data.elections[0]?.locality ?? data.results[0]?.locality ?? null, country: data.elections[0]?.country ?? data.results[0]?.country ?? null })
    : null;

  return (
    <ScreenStub
      title={place ? `Governance — ${place}` : 'Community governance'}
      purpose="Who holds office here, how they got it, and what the community decides."
    >
      {state === 'loading' ? <p className="oi-meta">Loading the public record…</p> : null}
      {state === 'empty' ? (
        <EmptyState
          icon={<IPeople size={30} />}
          title="No community found"
          body="Set your residency in Settings to see your community's governance record."
        />
      ) : null}
      {data ? (
        <div style={{ display: 'grid', gap: 'var(--oi-space-5)' }}>

          {/* Current officeholders */}
          <section className="oi-card" style={{ display: 'grid', gap: 10 }}>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>CURRENT OFFICE</div>
            {data.commissions.length === 0 ? (
              <p className="oi-meta">No active commission — watch for the next election below.</p>
            ) : data.commissions.map((c) => (
              <div key={c.id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                <Avatar name={c.holder.profile?.displayName ?? c.holder.handle} size={44} src={c.holder.profile?.avatarUrl} />
                <div style={{ display: 'grid', gap: 3, minWidth: 160 }}>
                  <Link href={`/sheriff/users/${c.holder.id}`} style={{ fontWeight: 600, color: 'inherit' }}>
                    {c.holder.profile?.displayName ?? `@${c.holder.handle}`}
                  </Link>
                  <SheriffBadge kind={c.badge} jurisdiction={c.level.toLowerCase()} size="sm" />
                </div>
                <span className="oi-meta" style={{ marginLeft: 'auto', textAlign: 'right' }}>
                  {c.commissionRef ?? ''}<br />
                  term {fmtD(c.termStartAt)} → {fmtD(c.termEndsAt)}
                </span>
              </div>
            ))}
          </section>

          {/* Community standing — the civic recognition record for this node */}
          {standing ? (
            <section className="oi-card" style={{ display: 'grid', gap: 10 }}>
              <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>COMMUNITY STANDING</div>
              {standing.champions?.current ? (
                <div>
                  <span className="oi-badge" style={{ color: 'var(--oi-accent)', borderColor: 'currentColor' }}>
                    community champion
                  </span>{' '}
                  <span style={{ fontSize: 14, fontWeight: 600 }}>
                    {standing.champions.current.holder.displayName ?? `@${standing.champions.current.holder.handle}`}
                  </span>
                  <span className="oi-meta">
                    {' '}· term {fmtD(standing.champions.current.period.start)} → {fmtD(standing.champions.current.period.end)}
                  </span>
                </div>
              ) : null}
              {(standing.champions?.previous?.length ?? 0) > 0 ? (
                <span className="oi-meta">
                  Previously: {standing.champions!.previous!.slice(0, 3).map((t) =>
                    t.holder.displayName ?? `@${t.holder.handle}`).join(', ')}
                </span>
              ) : null}
              {(standing.topContributors?.length ?? 0) > 0 ? (
                <div style={{ display: 'grid', gap: 4 }}>
                  <span className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>TOP THIS MONTH</span>
                  {standing.topContributors!.slice(0, 5).map((e) => (
                    <div key={e.rank} style={{ display: 'flex', gap: 10, fontSize: 13, alignItems: 'baseline' }}>
                      <span className="oi-meta" style={{ fontFamily: 'monospace', minWidth: 28 }}>#{e.rank}</span>
                      <span>{e.identity.label}</span>
                      <span className="oi-meta" style={{ marginLeft: 'auto' }}>{e.score} pts</span>
                    </div>
                  ))}
                </div>
              ) : null}
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 13 }}>
                <span className="oi-meta">
                  <strong style={{ color: 'var(--oi-text-primary)' }}>{standing.contributionSummary.qualifyingLast30d}</strong>
                  {' '}qualifying contributions · 30d
                </span>
                {standing.contributionSummary.byStatus.map((s) => (
                  <span key={s.status} className="oi-meta">
                    <strong style={{ color: 'var(--oi-text-primary)' }}>{s.count}</strong> {s.status.toLowerCase()}
                  </span>
                ))}
              </div>
              {standing.milestones.filter((m) => m.achievedAt).length > 0 ? (
                <div style={{ display: 'grid', gap: 3 }}>
                  <span className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>MILESTONES REACHED</span>
                  {standing.milestones.filter((m) => m.achievedAt).map((m) => (
                    <span key={m.key} className="oi-meta">
                      ✓ {m.name} — {fmtD(m.achievedAt!)}
                    </span>
                  ))}
                </div>
              ) : null}
              <Link href="/archive" className="oi-meta" style={{ color: 'var(--oi-accent)' }}>
                Open the full civic archive →
              </Link>
            </section>
          ) : null}

          {/* Live recall petitions */}
          {data.petitions.length > 0 ? (
            <section className="oi-card" style={{ display: 'grid', gap: 10 }}>
              <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>RECALL NOTICES</div>
              {data.petitions.map((p) => (
                <div key={p.id} style={{ display: 'grid', gap: 4 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="oi-badge" style={{ color: 'var(--oi-danger)', borderColor: 'currentColor' }}>
                      {p.status.toLowerCase()}
                    </span>
                    <span style={{ fontSize: 14 }}>Recall @{p.commission.user.handle}</span>
                    <span className="oi-meta" style={{ marginLeft: 'auto', fontFamily: 'monospace', fontSize: 11 }}>{p.petitionRef}</span>
                  </div>
                  <span className="oi-meta">
                    {p.signatureCount}/{p.threshold} signatures
                    {p.status === 'COLLECTING' ? ` · closes ${fmtD(p.closesAt)}` : ''}
                    {p.election ? ` · recall vote scheduled` : ''}
                  </span>
                  {p.election ? (
                    <Link href={`/elections/${p.election.id}`} className="oi-meta" style={{ color: 'var(--oi-accent)' }}>
                      Go to the recall vote →
                    </Link>
                  ) : null}
                </div>
              ))}
            </section>
          ) : null}

          {/* Upcoming + open elections, with public candidacies */}
          <section className="oi-card" style={{ display: 'grid', gap: 10 }}>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>ELECTIONS</div>
            {data.elections.length === 0 ? (
              <p className="oi-meta">No open or upcoming elections.</p>
            ) : data.elections.map((e) => (
              <div key={e.id} style={{ display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <Link href={`/elections/${e.id}`} style={{ fontSize: 15, fontWeight: 600, color: 'var(--oi-accent)' }}>
                    {e.name ?? 'Sheriff election'}
                  </Link>
                  {e.kind === 'RECALL' ? (
                    <span className="oi-badge" style={{ color: 'var(--oi-danger)', borderColor: 'currentColor' }}>recall</span>
                  ) : null}
                  <span className="oi-badge">{PHASE[e.status] ?? e.status}</span>
                  <span className="oi-meta" style={{ marginLeft: 'auto' }}>
                    voting {fmtD(e.votingOpenAt)}–{fmtD(e.votingCloseAt)}
                  </span>
                </div>
                {(e.candidacies?.length ?? 0) > 0 ? (
                  <div style={{ display: 'grid', gap: 6 }}>
                    {e.candidacies!.map((c) => (
                      <div key={c.handle} style={{
                        padding: '8px 12px', borderRadius: 'var(--oi-radius-md)',
                        border: '1px solid var(--oi-border-subtle)', fontSize: 13,
                      }}>
                        <Link href={`/u/${c.handle}`} style={{ fontWeight: 600, color: 'inherit' }}>
                          {c.displayName ?? `@${c.handle}`}
                        </Link>
                        {c.statement ? <div className="oi-meta" style={{ marginTop: 3 }}>{c.statement}</div> : null}
                      </div>
                    ))}
                  </div>
                ) : e.kind === 'RECALL' ? (
                  <p className="oi-meta">The community votes RECALL or RETAIN — there are no candidacies.</p>
                ) : null}
              </div>
            ))}
          </section>

          {/* Certified results */}
          {data.results.length > 0 ? (
            <section className="oi-card" style={{ display: 'grid', gap: 10 }}>
              <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>DECIDED</div>
              {data.results.map((e) => (
                <div key={e.id} style={{ display: 'grid', gap: 3 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                    <Link href={`/elections/${e.id}`} style={{ fontSize: 14, fontWeight: 600, color: 'inherit' }}>
                      {e.name ?? 'Sheriff election'}
                    </Link>
                    <span className="oi-meta" style={{ fontFamily: 'monospace', fontSize: 11 }}>{e.resultRef}</span>
                    <span className="oi-meta" style={{ marginLeft: 'auto' }}>certified {fmtD(e.certifiedAt)}</span>
                  </div>
                  {e.kind === 'RECALL' && e.recall ? (
                    <span className="oi-meta">
                      Recall of @{e.recall.sheriffHandle} —{' '}
                      {e.recall.choices
                        ? `RECALL ${e.recall.choices.RECALL ?? 0} · RETAIN ${e.recall.choices.RETAIN ?? 0}`
                        : 'tally sealed'}
                      {(e.recall.choices?.RECALL ?? 0) > (e.recall.choices?.RETAIN ?? 0)
                        ? ' — commission recalled'
                        : ' — sheriff retained'}
                    </span>
                  ) : (e.winners?.length ?? 0) > 0 ? (
                    <span className="oi-meta">
                      Elected:{' '}
                      {e.winners!.map((w, i) => (
                        <span key={w.userId}>
                          {i > 0 ? ', ' : ''}
                          <Link href={`/sheriff/users/${w.userId}`} style={{ color: 'var(--oi-accent)' }}>
                            @{w.handle}
                          </Link>
                        </span>
                      ))}
                    </span>
                  ) : null}
                </div>
              ))}
            </section>
          ) : null}

          {/* Community notices */}
          {data.announcements.length > 0 ? (
            <section className="oi-card" style={{ display: 'grid', gap: 10 }}>
              <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>COMMUNITY ANNOUNCEMENTS</div>
              {data.announcements.map((a) => (
                <div key={a.id} style={{
                  padding: '10px 12px', borderRadius: 'var(--oi-radius-md)',
                  border: '1px solid var(--oi-border-subtle)', borderLeft: '3px solid var(--oi-accent)',
                }}>
                  <div className="oi-caption" style={{ color: 'var(--oi-accent)', marginBottom: 4 }}>
                    Community Sheriff{a.sheriff.caretaker ? ' (caretaker)' : ''} · @{a.sheriff.handle}
                    {a.sheriff.commissionRef ? ` · ${a.sheriff.commissionRef}` : ''}
                  </div>
                  <div style={{ fontSize: 14 }}>{a.body}</div>
                  <div className="oi-meta" style={{ marginTop: 4 }}>
                    {fmtD(a.createdAt)}{a.expiresAt ? ` · expires ${fmtD(a.expiresAt)}` : ''}
                  </div>
                </div>
              ))}
            </section>
          ) : null}
        </div>
      ) : null}
    </ScreenStub>
  );
}

export default function CommunityPage() {
  return (
    <Suspense>
      <CommunityInner />
    </Suspense>
  );
}
