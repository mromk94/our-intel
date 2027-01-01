'use client';

import { useEffect, useState } from 'react';
import { EmptyState } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { api } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';
import {
  IAlert, IBolt, IChevronDown,
} from '../../../components/icons';

interface CampaignCard {
  key: string;
  type: string;
  name: string;
  description: string;
  scope: string;
  startsAt: string;
  endsAt: string;
  pointMultiplier: number;
  rankBy: string;
  winnerCount: number;
  status: string;
  entrants?: number;
  mine?: { rank: number; score: number } | null;
}

interface Standing {
  rank: number;
  score: number;
  qualifyingCount: number;
  handle: string;
  me: boolean;
}

interface CampaignDetail extends CampaignCard {
  jurisdictionLabel: string;
  eligibility: { minTrust?: string; minAccountDays?: number; minQualifyingContributions?: number } | null;
  winnerBadgeKey: string | null;
  participantBadgeKey: string | null;
  standings: Standing[];
  mine: { rank: number; score: number; qualifyingCount: number } | null;
  winners: { rank: number; handle: string; note: string | null }[];
}

interface Archived {
  key: string;
  type: string;
  name: string;
  endsAt: string;
  winnerCount: number;
  winners: { rank: number; handle: string }[];
}

const TYPE_LABEL: Record<string, string> = {
  MONTHLY_SEASON: 'Monthly season',
  QUARTERLY_AWARDS: 'Quarterly awards',
  NATIONAL_CAMPAIGN: 'National campaign',
  REGIONAL_CAMPAIGN: 'Regional campaign',
  LOCAL_COMPETITION: 'Neighbourhood competition',
  CULTURAL_HERITAGE: 'Heritage programme',
  AWARENESS_CAMPAIGN: 'Awareness campaign',
};

const STATUS_LABEL: Record<string, string> = {
  SCHEDULED: 'Starts soon', ACTIVE: 'Live', PAUSED: 'Paused',
  COMPLETED: 'Closed', CANCELLED: 'Cancelled',
};

const fmt = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Civic seasons & campaigns — discovery, standings, winners archive. */
export default function CampaignsPage() {
  const [cards, setCards] = useState<CampaignCard[]>([]);
  const [archive, setArchive] = useState<Archived[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<CampaignDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api.get<CampaignCard[]>('/v1/campaigns'),
      api.get<Archived[]>('/v1/campaigns/archive'),
    ]).then(([c, a]) => {
      setLoading(false);
      if (c.ok && c.data) setCards(c.data);
      else setError(friendlyError(c.error, "Couldn't load campaigns — try again shortly."));
      if (a.ok && a.data) setArchive(a.data);
    });
  }, []);

  const toggle = (key: string) => {
    if (open === key) { setOpen(null); setDetail(null); return; }
    setOpen(key);
    setDetail(null);
    void api.get<CampaignDetail>(`/v1/campaigns/${key}`).then((res) => {
      if (res.ok && res.data) setDetail(res.data);
    });
  };

  const live = cards.filter((c) => c.status === 'ACTIVE' || c.status === 'PAUSED');
  const upcoming = cards.filter((c) => c.status === 'SCHEDULED');

  const card = (c: CampaignCard) => {
    const isOpen = open === c.key;
    const d = isOpen ? detail : null;
    const live = c.status === 'ACTIVE';
    return (
      <article key={c.key} className={`oi-card oi-camp__card${live ? ' is-live' : ''}`}>
        <button type="button" className="oi-camp__head" onClick={() => toggle(c.key)} aria-expanded={isOpen}>
          <div className="oi-camp__title">
            <span className="oi-camp__type">{TYPE_LABEL[c.type] ?? c.type}</span>
            <span className="oi-card-title">{c.name}</span>
            <span className="oi-camp__desc">{c.description}</span>
          </div>
          <div className="oi-camp__side">
            <span className={`oi-camp__status is-${c.status.toLowerCase()}`}>{STATUS_LABEL[c.status] ?? c.status}</span>
            <IChevronDown size={16} style={isOpen ? { transform: 'rotate(180deg)' } : undefined} />
          </div>
        </button>
        <div className="oi-camp__meta">
          <span>{fmt(c.startsAt)} – {fmt(c.endsAt)}</span>
          {c.pointMultiplier > 1 && <span>· {c.pointMultiplier}× season points</span>}
          {c.entrants !== undefined && <span>· {c.entrants} participating</span>}
          {c.mine && <span className="oi-camp__mine"><IBolt size={12} /> You're #{c.mine.rank}</span>}
        </div>

        {isOpen && (
          <div className="oi-camp__detail">
            {!d && <p className="oi-caption">Loading standings…</p>}
            {d && (
              <>
                <p className="oi-caption">
                  {d.jurisdictionLabel}
                  {d.eligibility?.minTrust ? ` · Trust ${d.eligibility.minTrust.toLowerCase().replace('_', ' ')}+` : ''}
                  {d.eligibility?.minQualifyingContributions
                    ? ` · ${d.eligibility.minQualifyingContributions}+ qualifying contributions to rank` : ''}
                </p>
                <p className="oi-caption">
                  {d.standings.length === 0
                    ? 'No qualifying contributions yet — responsible reports, validations and corrections count.'
                    : 'Standings count qualifying contributions only — never volume or severity.'}
                </p>
                {d.standings.length > 0 && (
                  <ol className="oi-camp__board">
                    {d.standings.map((s) => (
                      <li key={s.rank} className={s.me ? 'is-me' : ''}>
                        <span className="oi-camp__rank">#{s.rank}</span>
                        <span className="oi-camp__handle">{s.handle}{s.me ? ' (you)' : ''}</span>
                        <span className="oi-caption">{s.score} pts · {s.qualifyingCount} qualifying</span>
                      </li>
                    ))}
                  </ol>
                )}
                {d.winners.length > 0 && (
                  <div className="oi-camp__winners">
                    <p className="oi-overline">Winners</p>
                    {d.winners.map((w) => (
                      <p key={w.rank} className="oi-body-sm"><b>#{w.rank}</b> {w.handle}</p>
                    ))}
                  </div>
                )}
                {d.mine && d.status === 'ACTIVE' && (
                  <p className="oi-caption">Your position: #{d.mine.rank} · {d.mine.score} pts</p>
                )}
              </>
            )}
          </div>
        )}
      </article>
    );
  };

  return (
    <ScreenStub
      title="Campaigns"
      purpose="Civic seasons and community campaigns — celebrate participation and care. Qualifying contributions count; recognition, never authority."
    >
      {loading && <p className="oi-caption">Loading campaigns…</p>}
      {error && (
        <EmptyState icon={<IAlert size={30} />} title="Campaigns unavailable" body={error}
          action={{ label: 'Retry', onPress: () => location.reload() }} />
      )}

      {!loading && !error && cards.length === 0 && archive.length === 0 && (
        <EmptyState icon={<IBolt size={30} />} title="No campaigns yet"
          body="Seasons and community campaigns will appear here when they begin. Your everyday qualifying contributions already build your standing." />
      )}

      {live.length > 0 && (
        <section className="oi-camp__section">
          <p className="oi-overline">Live now</p>
          <div className="oi-camp__grid">{live.map(card)}</div>
        </section>
      )}
      {upcoming.length > 0 && (
        <section className="oi-camp__section">
          <p className="oi-overline">Starting soon</p>
          <div className="oi-camp__grid">{upcoming.map(card)}</div>
        </section>
      )}

      {archive.length > 0 && (
        <section className="oi-card oi-camp__section">
          <p className="oi-overline">Winners archive</p>
          <div className="oi-stack" style={{ gap: 'var(--oi-space-3)' }}>
            {archive.map((a) => (
              <div key={a.key} className="oi-camp__arch">
                <div className="oi-row" style={{ justifyContent: 'space-between' }}>
                  <span className="oi-body-sm"><b>{a.name}</b></span>
                  <span className="oi-caption">closed {fmt(a.endsAt)}</span>
                </div>
                <span className="oi-caption">
                  {TYPE_LABEL[a.type] ?? a.type} · {a.winnerCount} honoured
                </span>
                {a.winners.length > 0 && (
                  <span className="oi-caption">
                    {a.winners.map((w) => `#${w.rank} ${w.handle}`).join(' · ')}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </ScreenStub>
  );
}
