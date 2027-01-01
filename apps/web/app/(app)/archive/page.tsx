'use client';

import { useEffect, useMemo, useState } from 'react';
import { EmptyState } from '@our-intel/ui';
import { api } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';

/* ---- types ---- */

interface Jurisdiction { id: string; iso2: string; name: string }
interface ChampTerm {
  id: string; status: string;
  period?: { start: string; end: string } | null;
  title?: { key: string; name: string } | null;
  holder?: { handle: string; displayName?: string | null; verified?: boolean } | null;
}
interface Entry {
  rank: number; score: number; periodPoints?: number; qualifyingCount?: number;
  identity: { kind: string; label: string; avatarUrl?: string | null; userId?: string | null };
}
interface Board { entries: Entry[]; total?: number }
interface RankRow {
  key: string; name: string; description?: string | null; position: number;
  accent?: string | null; icon?: string | null;
  currentMembers: number; allTimeAwards: number;
}
interface Milestone {
  key: string; name: string; description: string; scope: string;
  threshold: number; progress: number; achievedAt?: string | null;
  programme?: { key: string; name: string } | null;
}
interface Archived {
  key: string; name: string; type: string; endsAt: string;
  winners: { rank: number; handle: string; note?: string | null }[];
}
interface Heritage {
  spotlights: { id: string; period: string; reason: string;
    user: { handle: string; displayName?: string | null };
    programme?: { key: string; name: string } | null }[];
  missionCompletions: { mission: string; programme?: { name: string } | null; completions: number }[];
}
interface BadgeRow {
  key: string; name: string; description?: string | null; category: string;
  artwork?: Record<string, string> | null; uniqueTitle: boolean; issuingAuthority: string;
}
interface Holders {
  badge: { name: string };
  holders: { issuedAt?: string; status?: string; holder: { handle: string } }[];
}
interface Explained {
  points: { summary: string; rates: { event: string; basePoints: number; dailyCap: number | null; perSourceCap: number | null }[] };
  ranks: { summary: string };
  champions: { summary: string; periods: string[] };
  history: { summary: string };
  review: { summary: string };
  neverPublished: string[];
}

const fmt = (s?: string | null) => (s ?? '').replace(/_/g, ' ').toLowerCase();
const fdate = (s?: string | null) =>
  s ? new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—';

const BOARDS = [
  { key: 'contributors', label: 'Top contributors', category: 'OVERALL', period: 'ALL_TIME' },
  { key: 'validators', label: 'Top validators', category: 'VALIDATORS', period: 'MONTHLY' },
  { key: 'rising', label: 'Rising contributors', category: 'RISING', period: 'MONTHLY' },
] as const;

export default function ArchivePage() {
  const [jurisdictions, setJurisdictions] = useState<Jurisdiction[]>([]);
  const [country, setCountry] = useState('');
  const [champions, setChampions] = useState<ChampTerm[]>([]);
  const [boardKey, setBoardKey] = useState(0);
  const [board, setBoard] = useState<Board | null>(null);
  const [ranks, setRanks] = useState<RankRow[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [campaigns, setCampaigns] = useState<Archived[]>([]);
  const [heritage, setHeritage] = useState<Heritage | null>(null);
  const [badges, setBadges] = useState<BadgeRow[]>([]);
  const [holders, setHolders] = useState<Holders | null>(null);
  const [explained, setExplained] = useState<Explained | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const safe = <T,>(p: Promise<{ ok: boolean; data?: T }>, set: (d: T) => void) =>
      p.then((r) => { if (r.ok && r.data) set(r.data); }).catch(() => undefined);
    void safe(api.get<Jurisdiction[]>('/v1/reputation/archive/jurisdictions'), setJurisdictions);
    void safe(api.get<RankRow[]>('/v1/reputation/archive/ranks'), setRanks);
    void safe(api.get<Milestone[]>('/v1/reputation/archive/milestones'), setMilestones);
    void safe(api.get<Archived[]>('/v1/reputation/archive/campaigns'), setCampaigns);
    void safe(api.get<Heritage>('/v1/reputation/archive/heritage'), setHeritage);
    void safe(api.get<BadgeRow[]>('/v1/reputation/archive/badges'), setBadges);
    void safe(api.get<Explained>('/v1/reputation/archive/explained'), setExplained);
    api.get<Jurisdiction[]>('/v1/reputation/archive/jurisdictions').catch(() => undefined);
  }, []);

  // Champions — first jurisdiction by default, re-fetches on change.
  useEffect(() => {
    const id = country || jurisdictions[0]?.id;
    if (!id) return;
    if (!country) setCountry(id);
    void api.get<{ current?: ChampTerm; previous?: ChampTerm[] }>(
      `/v1/reputation/archive/champions?scope=COUNTRY&scopeId=${id}`,
    ).then((r) => {
      if (!r.ok || !r.data) { if (!r.ok) setError(friendlyError(r.error)); return; }
      setChampions([r.data.current, ...(r.data.previous ?? [])].filter(Boolean) as ChampTerm[]);
    });
  }, [country, jurisdictions]);

  // Boards — tabbed.
  useEffect(() => {
    const b = BOARDS[boardKey];
    setBoard(null);
    void api.get<Board>(
      `/v1/reputation/archive/board?category=${b.category}&period=${b.period}&scope=GLOBAL&pageSize=10`,
    ).then((r) => { if (r.ok && r.data) setBoard(r.data); else setError(friendlyError(r.error)); });
  }, [boardKey]);

  const achieved = useMemo(() => milestones.filter((m) => m.achievedAt), [milestones]);
  const pending = useMemo(() => milestones.filter((m) => !m.achievedAt), [milestones]);
  const maxRank = Math.max(1, ...ranks.map((r) => r.allTimeAwards));

  const holder = (t: ChampTerm) => t.holder?.displayName ?? t.holder?.handle ?? '—';

  return (
    <div className="oi-page">
      <header className="oi-page__head">
        <p className="oi-overline">Recognition</p>
        <h1>Civic archive</h1>
        <p className="oi-text-secondary">
          The community's historical record — champions, contributors, ranks,
          milestones and awards, preserved as they were earned.
        </p>
      </header>
      {error ? <p className="oi-error">{error}</p> : null}

      {/* Champions */}
      <section className="oi-card oi-arc__section">
        <div className="oi-arc__head">
          <h2>Community champions</h2>
          {jurisdictions.length > 1 ? (
            <select className="oi-select" value={country} onChange={(e) => setCountry(e.target.value)}>
              {jurisdictions.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
            </select>
          ) : null}
        </div>
        {champions.length === 0 ? (
          <EmptyState title="No champions on record" body="Champions are recognised for a period — when the first selection completes, the wall fills in." />
        ) : (
          <div className="oi-arc__champs">
            {champions.map((t) => (
              <article key={t.id} className={`oi-arc__champ${t.status === 'ACTIVE' ? ' is-current' : ''}`}>
                <p className="oi-arc__champ-status">{fmt(t.status)}</p>
                <strong>{holder(t)}</strong>
                <p className="oi-caption oi-text-secondary">{t.title?.name ?? 'Community Champion'}</p>
                <p className="oi-caption oi-text-tertiary">{fdate(t.period?.start)} → {fdate(t.period?.end)}</p>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Boards */}
      <section className="oi-card oi-arc__section">
        <div className="oi-arc__head">
          <h2>Standing</h2>
          <div className="oi-arc__tabs">
            {BOARDS.map((b, i) => (
              <button key={b.key} className={i === boardKey ? 'is-active' : ''}
                onClick={() => setBoardKey(i)}>{b.label}</button>
            ))}
          </div>
        </div>
        {!board ? <EmptyState title="Computing…" body="Snapshots refresh from the ledger." /> : board.entries.length === 0 ? (
          <EmptyState title="Board not yet computed" body="This board fills as qualifying contributions arrive." />
        ) : (
          <ol className="oi-arc__board">
            {board.entries.map((e) => (
              <li key={e.rank}>
                <span className="oi-arc__rank">#{e.rank}</span>
                <span className="oi-arc__who">{e.identity.label}</span>
                <span className="oi-arc__score">{e.score} pts</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* Rank distribution */}
      <section className="oi-card oi-arc__section">
        <div className="oi-arc__head"><h2>Civic ranks</h2></div>
        {ranks.map((r) => (
          <div key={r.key} className="oi-arc__rankrow">
            <div className="oi-arc__rankinfo">
              <span className="oi-arc__rankdot" style={{ background: r.accent ?? 'var(--oi-accent-primary)' }} />
              <strong>{r.name}</strong>
              <span className="oi-caption oi-text-secondary">{r.description ?? ''}</span>
            </div>
            <div className="oi-arc__rankbar">
              <div style={{
                width: `${r.allTimeAwards / maxRank * 100}%`,
                background: r.accent ?? 'var(--oi-accent-primary)',
              }} />
            </div>
            <span className="oi-caption oi-text-secondary">{r.currentMembers} now · {r.allTimeAwards} all-time</span>
          </div>
        ))}
      </section>

      {/* Seasonal winners */}
      <section className="oi-card oi-arc__section">
        <div className="oi-arc__head"><h2>Seasonal award winners</h2></div>
        {campaigns.length === 0 ? (
          <EmptyState title="No completed seasons yet" body="Closed campaigns archive their winners here permanently." />
        ) : campaigns.map((c) => (
          <div key={c.key} className="oi-arc__season">
            <div className="oi-arc__head">
              <strong>{c.name}</strong>
              <span className="oi-caption oi-text-tertiary">{fmt(c.type)} · closed {fdate(c.endsAt)}</span>
            </div>
            {c.winners.length === 0 ? (
              <p className="oi-caption oi-text-secondary">No qualifying winners in the window.</p>
            ) : (
              <ol className="oi-arc__board">
                {c.winners.map((a) => (
                  <li key={a.rank}>
                    <span className="oi-arc__rank">#{a.rank}</span>
                    <span className="oi-arc__who">{a.handle}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ))}
      </section>

      {/* Milestones */}
      <section className="oi-card oi-arc__section">
        <div className="oi-arc__head"><h2>Community milestones</h2></div>
        {achieved.length === 0 && pending.length === 0 ? (
          <EmptyState title="No milestones defined" body="Collective targets appear here as they're configured." />
        ) : (
          <>
            {achieved.map((m) => (
              <div key={m.key} className="oi-arc__mile is-achieved">
                <span className="oi-arc__mile-mark">✓</span>
                <div>
                  <strong>{m.name}</strong>
                  <p className="oi-caption oi-text-secondary">
                    {m.progress.toLocaleString()} qualifying contributions · reached {fdate(m.achievedAt)}
                    {m.programme ? ` · ${m.programme.name}` : ''}
                  </p>
                </div>
              </div>
            ))}
            {pending.map((m) => (
              <div key={m.key} className="oi-arc__mile">
                <span className="oi-arc__mile-mark">{Math.min(99, Math.round(m.progress / m.threshold * 100))}%</span>
                <div>
                  <strong>{m.name}</strong>
                  <p className="oi-caption oi-text-secondary">{m.progress.toLocaleString()} / {m.threshold.toLocaleString()}</p>
                </div>
              </div>
            ))}
          </>
        )}
      </section>

      {/* Heritage */}
      <section className="oi-card oi-arc__section">
        <div className="oi-arc__head"><h2>Heritage achievements</h2></div>
        {!heritage || (heritage.spotlights.length === 0 && heritage.missionCompletions.length === 0) ? (
          <EmptyState title="No heritage records yet" body="Spotlights and programme completions appear here." />
        ) : (
          <>
            {heritage.missionCompletions.map((m, i) => (
              <p key={i} className="oi-arc__heritage-line">
                <strong>{m.completions}×</strong> {m.mission}
                {m.programme ? <span className="oi-text-secondary"> — {m.programme.name}</span> : null}
              </p>
            ))}
            {heritage.spotlights.map((s) => (
              <div key={s.id} className="oi-arc__spot">
                <strong>{s.user.displayName ?? s.user.handle}</strong>
                <span className="oi-caption oi-text-tertiary">{s.period}{s.programme ? ` · ${s.programme.name}` : ''}</span>
                <p className="oi-text-secondary" style={{ margin: '4px 0 0', fontSize: 13 }}>{s.reason}</p>
              </div>
            ))}
          </>
        )}
      </section>

      {/* Badges */}
      <section className="oi-card oi-arc__section">
        <div className="oi-arc__head"><h2>Badge record</h2></div>
        <div className="oi-arc__badges">
          {badges.map((b) => (
            <button key={b.key} className="oi-arc__badge" onClick={() =>
              void api.get<Holders>(`/v1/reputation/archive/badges/${b.key}/holders`)
                .then((r) => { if (r.ok && r.data) setHolders(r.data); })
            }>
              <strong>{b.name}</strong>
              <span className="oi-caption oi-text-tertiary">{fmt(b.category)}</span>
            </button>
          ))}
        </div>
        {holders ? (
          <div className="oi-arc__holders">
            <div className="oi-arc__head">
              <strong>{holders.badge.name} — holders</strong>
              <button className="oi-arc__close" onClick={() => setHolders(null)}>Close</button>
            </div>
            {holders.holders.length === 0 ? (
              <p className="oi-caption oi-text-secondary">No awards on record.</p>
            ) : holders.holders.map((h, i) => (
              <p key={i} className="oi-arc__heritage-line">
                <strong>{h.holder.handle}</strong>
                <span className="oi-text-secondary"> — awarded {fdate(h.issuedAt)}{h.status && h.status !== 'ACTIVE' ? ` · ${fmt(h.status)}` : ''}</span>
              </p>
            ))}
          </div>
        ) : null}
      </section>

      {/* Transparency */}
      {explained ? (
        <section className="oi-card oi-arc__section">
          <div className="oi-arc__head"><h2>How recognition works</h2></div>
          <div className="oi-arc__expl">
            <div><h3>Points</h3><p>{explained.points.summary}</p>
              <table className="oi-arc__rates">
                <thead><tr><th>Contribution</th><th>Points</th><th>Daily cap</th></tr></thead>
                <tbody>
                  {explained.points.rates.map((r) => (
                    <tr key={r.event}>
                      <td>{fmt(r.event)}</td><td>{r.basePoints}</td>
                      <td>{r.dailyCap ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div><h3>Ranks</h3><p>{explained.ranks.summary}</p></div>
            <div><h3>Champions</h3><p>{explained.champions.summary}</p></div>
            <div><h3>History</h3><p>{explained.history.summary}</p></div>
            <div><h3>Reviews</h3><p>{explained.review.summary}</p></div>
            <div><h3>Never published</h3>
              <ul>{explained.neverPublished.map((n) => <li key={n}>{n}</li>)}</ul>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
