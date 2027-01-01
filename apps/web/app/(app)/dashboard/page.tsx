'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { EmptyState } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { api } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';
import {
  IAlert, IBolt, ICheck, ICheckCircle, IGlobe, IPin, IPeople,
  inlineIcon,
} from '../../../components/icons';

interface Check {
  criterion: string;
  required: number | string;
  actual: number | string;
  met?: boolean;
}

interface DashData {
  member: { isNew: boolean };
  rank: { key: string; name: string; position: number; accent: string | null; icon: string | null; since: string | null } | null;
  points: { available: number; lifetime: number };
  trust: { label: string; provisional: boolean };
  positions: {
    local: { rank: number; period: string } | null;
    national: { rank: number; period: string } | null;
    global: { rank: number; period: string } | null;
    optedOut: boolean;
  };
  validation: { made: number; confirmedAccurate: number };
  progress: {
    nextRank: { key: string; name: string; position: number } | null;
    met: number;
    total: number;
    checks: (Check & { met: boolean })[];
    nextSteps: (Check & { guidance: string })[];
  };
  badges: {
    held: { id: string; status: string; badge: { key: string; name: string; category?: string } }[];
    available: { key: string; name: string; category: string; description: string; checks: Check[] }[];
  };
  distinctions: {
    active: { id: string; status: string; title: { name: string }; jurisdiction?: Record<string, string> }[];
  };
  activity: HistoryRow[];
  history: HistoryRow[];
}

interface HistoryRow {
  id: string;
  activity: string;
  points: number;
  outcome: string;
  date: string;
  jurisdiction: string | null;
  explanation: string;
  reversed: boolean;
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

const CRITERION_LABEL: Record<string, string> = {
  minPoints: 'Intel Points',
  minQualifyingReports: 'Qualifying reports',
  minValidated: 'Validated reports',
  minTrust: 'Trust classification',
  minAccountDays: 'Membership days',
  minDistinctTypes: 'Contribution kinds',
  minCorroborations: 'Corroborations',
  minCorrections: 'Accepted corrections',
  minStreak: 'Contribution streak',
};
const criterionLabel = (c: string) => CRITERION_LABEL[c] ?? c;

/** Personal contribution dashboard — standing, progress, recognition, history. */
export default function DashboardPage() {
  const [data, setData] = useState<DashData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void api.get<DashData>('/v1/reputation/dashboard').then((res) => {
      setLoading(false);
      if (res.ok && res.data) setData(res.data);
      else setError(friendlyError(res.error, "Couldn't load your dashboard — try again shortly."));
    });
  }, []);

  const accent = data?.rank?.accent ?? undefined;
  const progressPct =
    data && data.progress.total > 0 ? Math.round((data.progress.met / data.progress.total) * 100) : 0;

  return (
    <ScreenStub
      title="Your Dashboard"
      purpose="Your civic contribution record — standing, progress and recognition, built entirely from your real activity."
    >
      {loading && <p className="oi-caption">Loading your dashboard…</p>}
      {error && (
        <EmptyState icon={<IAlert size={30} />} title="Dashboard unavailable" body={error}
          action={{ label: 'Retry', onPress: () => location.reload() }} />
      )}

      {data && (
        <div className="oi-dash" style={accent ? ({ ['--oi-civic-accent' as never]: accent } as never) : undefined}>
          {/* ── Newcomer onboarding ──────────────────────────────────── */}
          {data.member.isNew && (
            <section className="oi-card oi-dash__onboard">
              <p className="oi-overline" style={{ color: 'var(--oi-civic-accent)' }}>Welcome aboard</p>
              <h2 className="oi-dash__onboard-title">Your civic record starts here</h2>
              <p className="oi-dash__onboard-body">
                Every member begins with a clean record. When you file a report about something
                you genuinely observe — or confirm someone else&apos;s — it enters your history
                here. Reports that pass independent validation earn Intel Points and build your
                trust classification. There&apos;s nothing to catch up on: contribute when it
                matters, and this page keeps the record.
              </p>
              {data.progress.nextRank && (
                <p className="oi-caption">
                  Your first milestone — <b>{data.progress.nextRank.name}</b> — unlocks through
                  the steps below.
                </p>
              )}
            </section>
          )}

          {/* ── Progress hero ────────────────────────────────────────── */}
          <section className="oi-card oi-dash__hero">
            <div className="oi-dash__hero-top">
              <span className="oi-civic__emblem" aria-hidden>
                <IBolt size={20} />
              </span>
              <div className="oi-dash__hero-id">
                <span className="oi-dash__rankname">{data.rank?.name ?? 'Unranked'}</span>
                <span className="oi-caption">
                  {data.trust.label}
                  {data.trust.provisional ? ' · provisional' : ''}
                  {data.rank?.since ? ` · since ${fmtDate(data.rank.since)}` : ''}
                </span>
              </div>
              <div className="oi-dash__points">
                <b>{data.points.lifetime.toLocaleString()}</b>
                <span>Intel Points</span>
              </div>
            </div>

            {data.progress.nextRank ? (
              <div className="oi-dash__progress">
                <div className="oi-row" style={{ justifyContent: 'space-between' }}>
                  <span className="oi-body-sm">
                    Next rank — <b>{data.progress.nextRank.name}</b>
                  </span>
                  <span className="oi-caption">{data.progress.met} of {data.progress.total}</span>
                </div>
                <div className="oi-mission__bar" role="progressbar"
                  aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}
                  aria-label={`Progress to ${data.progress.nextRank.name}`}>
                  <span style={{ width: `${progressPct}%` }} />
                </div>
                <ul className="oi-dash__steps">
                  {data.progress.checks.map((c) => (
                    <li key={c.criterion} className={c.met ? 'is-met' : ''}>
                      {c.met ? <ICheck size={14} /> : <IBolt size={14} />}
                      <span>
                        {criterionLabel(c.criterion)} — {String(c.actual)} / {String(c.required)}
                      </span>
                    </li>
                  ))}
                </ul>
                {data.progress.nextSteps.length > 0 && (
                  <div className="oi-dash__guidance">
                    {data.progress.nextSteps.map((s) => (
                      <p key={s.criterion} className="oi-caption">
                        <b>{criterionLabel(s.criterion)}:</b> {s.guidance}.
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="oi-caption" style={{ marginTop: 'var(--oi-space-3)' }}>
                {data.rank ? 'You hold the highest rank currently available.' : 'Ranks unlock as your verified contributions accumulate.'}
              </p>
            )}
          </section>

          {/* ── Standing grid ────────────────────────────────────────── */}
          <section className="oi-dash__grid">
            <div className="oi-card oi-dash__stat">
              <IPin size={16} style={{ color: 'var(--oi-civic-accent)' }} />
              <b>{data.positions.optedOut ? '—' : data.positions.local ? `#${data.positions.local.rank}` : 'Unranked'}</b>
              <span>Local board</span>
            </div>
            <div className="oi-card oi-dash__stat">
              <IGlobe size={16} style={{ color: 'var(--oi-civic-accent)' }} />
              <b>{data.positions.optedOut ? '—' : data.positions.national ? `#${data.positions.national.rank}` : 'Unranked'}</b>
              <span>National board</span>
            </div>
            <div className="oi-card oi-dash__stat">
              <ICheckCircle size={16} style={{ color: 'var(--oi-civic-accent)' }} />
              <b>{data.validation.confirmedAccurate} / {data.validation.made}</b>
              <span>Validations confirmed</span>
            </div>
            <div className="oi-card oi-dash__stat">
              <IPeople size={16} style={{ color: 'var(--oi-civic-accent)' }} />
              <b>{data.badges.held.length}</b>
              <span>Badges held</span>
            </div>
          </section>
          {data.positions.optedOut && (
            <p className="oi-caption" style={{ marginTop: '-8px' }}>
              You&apos;re opted out of public leaderboards — positions aren&apos;t tracked.
            </p>
          )}

          {/* ── Active distinctions ──────────────────────────────────── */}
          {data.distinctions.active.length > 0 && (
            <section className="oi-dash__distinctions">
              {data.distinctions.active.map((d) => (
                <div key={d.id} className="oi-civic__champion">
                  <b>{d.title.name}</b>
                  <span className="oi-caption">
                    {[d.jurisdiction?.locality, d.jurisdiction?.adminArea, d.jurisdiction?.country]
                      .filter(Boolean).join(', ')}
                    {d.status === 'UPCOMING' ? ' · begins soon' : ' · current'}
                  </span>
                </div>
              ))}
            </section>
          )}

          {/* ── Badge collection ─────────────────────────────────────── */}
          <section className="oi-card oi-dash__section">
            <p className="oi-overline">Badge collection</p>
            {data.badges.held.length > 0 ? (
              <div className="oi-civic__badges" style={{ marginBottom: 'var(--oi-space-3)' }}>
                {data.badges.held.map((b) => (
                  <span key={b.id} className={`oi-civic__badge${b.status !== 'ACTIVE' ? ' oi-civic__badge--past' : ''}`}>
                    {b.badge.name}
                    {b.status !== 'ACTIVE' && <em> · {b.status.toLowerCase()}</em>}
                  </span>
                ))}
              </div>
            ) : (
              <p className="oi-caption" style={{ marginBottom: 'var(--oi-space-3)' }}>
                No badges yet — they arrive as your contributions hit milestones.
              </p>
            )}
            {data.badges.available.length > 0 && (
              <>
                <p className="oi-caption" style={{ marginBottom: 'var(--oi-space-2)' }}>Still to earn</p>
                <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
                  {data.badges.available.map((b) => {
                    const met = b.checks.filter((c) => c.met).length;
                    return (
                      <div key={b.key} className="oi-dash__avail">
                        <div className="oi-row" style={{ justifyContent: 'space-between' }}>
                          <span className="oi-body-sm"><b>{b.name}</b></span>
                          {b.checks.length > 0 && (
                            <span className="oi-caption">{met} / {b.checks.length}</span>
                          )}
                        </div>
                        <span className="oi-caption">{b.description}</span>
                        {b.checks.length > 0 && (
                          <div className="oi-mission__bar">
                            <span style={{ width: `${Math.round((met / b.checks.length) * 100)}%` }} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>

          {/* ── Recent activity ──────────────────────────────────────── */}
          <section className="oi-card oi-dash__section">
            <div className="oi-row" style={{ justifyContent: 'space-between' }}>
              <p className="oi-overline">Contribution history</p>
              {data.history.length > 0 && (
                <span className="oi-caption">{data.history.length} entries</span>
              )}
            </div>
            {data.history.length === 0 ? (
              <p className="oi-caption">
                Nothing recorded yet — your reports, validations and milestones will
                appear here with their point outcomes.
              </p>
            ) : (
              <div className="oi-dash__history">
                {data.history.map((h) => (
                  <div key={h.id} className={`oi-dash__hrow${h.reversed ? ' is-reversed' : ''}`}>
                    <div className="oi-dash__hmain">
                      <span className="oi-body-sm">{h.activity}</span>
                      <span className="oi-caption">
                        {fmtDate(h.date)}
                        {h.jurisdiction ? ` · ${h.jurisdiction}` : ''}
                      </span>
                      <span className="oi-dash__hexp">{h.explanation}</span>
                    </div>
                    <div className="oi-dash__hpoints">
                      <b className={h.points > 0 ? 'is-earned' : ''}>
                        {h.points > 0 ? `+${h.points}` : '—'}
                      </b>
                      <span className="oi-caption">{h.outcome}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <p className="oi-caption" style={{ textAlign: 'center' }}>
            Manage what others see on your <Link href="/profile">profile</Link>.
          </p>
        </div>
      )}
    </ScreenStub>
  );
}
