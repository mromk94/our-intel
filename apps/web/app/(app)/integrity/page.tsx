'use client';

import { useEffect, useState } from 'react';
import { EmptyState } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { api } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';
import { IAlert, ICheckCircle, IClock, IEvidence } from '../../../components/icons';

interface IntegrityStatus {
  level: 'CLEAR' | 'REVIEW' | 'WATCH' | 'RESTRICTED';
  provisional: boolean;
  assessedAt: string;
  rewardsUnderReview: number;
  deferredPoints: number;
  holds: { id: string; points: number; status: string; releaseAt: string | null; createdAt: string }[];
  violations: {
    id: string; label: string; severity: string; state: string;
    note: string | null; pointsReversed: number; confirmedAt: string;
    appealable: boolean; appeal: { ref: string; status: string } | null;
  }[];
  appeals: { ref: string; status: string; decisionNote: string | null; decidedAt: string | null; createdAt: string }[];
}

const LEVEL_COPY: Record<string, { label: string; blurb: string }> = {
  CLEAR: { label: 'In good standing', blurb: 'No open integrity concerns on your account.' },
  REVIEW: { label: 'Under routine review', blurb: 'A signal was raised for human review — nothing has changed about your account.' },
  WATCH: { label: 'Rewards under review', blurb: 'New rewards pause briefly while a reviewer checks recent activity. They release on schedule once cleared.' },
  RESTRICTED: { label: 'Rewards under review', blurb: 'New rewards pause while a reviewer checks recent activity. They release on schedule once cleared.' },
};

const VIOLATION_STATE: Record<string, string> = {
  CONFIRMED: 'Confirmed', APPEALED: 'Under appeal', UPHELD: 'Upheld on appeal', OVERTURNED: 'Overturned — restored',
};

const fmt = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** Integrity standing — deferred rewards, violations, the appeal path. */
export default function IntegrityPage() {
  const [status, setStatus] = useState<IntegrityStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [appealing, setAppealing] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = () => {
    void api.get<IntegrityStatus>('/v1/reputation/integrity/me').then((res) => {
      setLoading(false);
      if (res.ok && res.data) setStatus(res.data);
      else setError(friendlyError(res.error, "Couldn't load your standing — try again shortly."));
    });
  };
  useEffect(load, []);

  const appeal = async (violationId: string) => {
    setBusy(true);
    setNote(null);
    const res = await api.post<{ appealRef: string }>('/v1/reputation/integrity/appeals', { violationId, body });
    setBusy(false);
    if (res.ok && res.data) {
      setNote(`Appeal ${res.data.appealRef} filed — an independent reviewer will decide.`);
      setAppealing(null); setBody('');
      load();
    } else {
      setNote(friendlyError(res.error, "Couldn't file the appeal — try again shortly."));
    }
  };

  const copy = status ? LEVEL_COPY[status.level] ?? LEVEL_COPY.CLEAR : null;

  return (
    <ScreenStub
      title="Standing"
      purpose="Your integrity standing — how the platform protects honest participation, and your review path if a decision is wrong."
    >
      {loading && <p className="oi-caption">Loading your standing…</p>}
      {error && (
        <EmptyState icon={<IAlert size={30} />} title="Standing unavailable" body={error}
          action={{ label: 'Retry', onPress: () => location.reload() }} />
      )}

      {status && copy && (
        <>
          <section className={`oi-card oi-int__hero is-${status.level.toLowerCase()}`}>
            <div className="oi-row" style={{ gap: 10 }}>
              <IEvidence size={22} />
              <div className="oi-stack" style={{ gap: 2 }}>
                <span className="oi-card-title">{copy.label}</span>
                <span className="oi-caption">{copy.blurb}{status.provisional ? ' Assessment is still provisional.' : ''}</span>
              </div>
            </div>
          </section>

          {status.rewardsUnderReview > 0 && (
            <section className="oi-card oi-int__section">
              <p className="oi-overline">Rewards under review</p>
              <p className="oi-caption" style={{ marginBottom: 8 }}>
                {status.deferredPoints} Intel Points are paused for a routine check — they release automatically once cleared.
              </p>
              <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
                {status.holds.filter((h) => h.status === 'HELD').map((h) => (
                  <div key={h.id} className="oi-int__hold">
                    <IClock size={14} />
                    <span className="oi-body-sm"><b>+{h.points} Intel Points</b></span>
                    <span className="oi-caption">
                      {h.releaseAt ? `releases by ${fmt(h.releaseAt)}` : 'awaiting review'}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {status.violations.length > 0 && (
            <section className="oi-card oi-int__section">
              <p className="oi-overline">Review decisions</p>
              <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
                {status.violations.map((v) => (
                  <div key={v.id} className="oi-int__vio">
                    <div className="oi-row" style={{ justifyContent: 'space-between' }}>
                      <span className="oi-body-sm"><b>{v.label}</b></span>
                      <span className={`oi-int__state is-${v.state.toLowerCase()}`}>{VIOLATION_STATE[v.state] ?? v.state}</span>
                    </div>
                    {v.note && <span className="oi-caption">{v.note}</span>}
                    <span className="oi-caption">
                      {fmt(v.confirmedAt)}
                      {v.pointsReversed > 0 ? ` · ${v.pointsReversed} points returned` : ''}
                      {v.appeal ? ` · appeal ${v.appeal.ref} (${v.appeal.status.toLowerCase()})` : ''}
                    </span>
                    {v.appealable && (
                      appealing === v.id ? (
                        <div className="oi-stack" style={{ gap: 8, marginTop: 8 }}>
                          <textarea className="oi-int__appealbox" rows={3}
                            placeholder="Explain why this decision should be reviewed…"
                            value={body} onChange={(e) => setBody(e.target.value)} />
                          <div className="oi-row" style={{ gap: 8 }}>
                            <button type="button" className="oi-btn oi-btn--primary" disabled={busy || body.trim().length < 10}
                              onClick={() => void appeal(v.id)}>File appeal</button>
                            <button type="button" className="oi-btn" onClick={() => { setAppealing(null); setBody(''); }}>Cancel</button>
                          </div>
                        </div>
                      ) : (
                        <button type="button" className="oi-btn" style={{ alignSelf: 'flex-start', marginTop: 6 }}
                          onClick={() => setAppealing(v.id)}>Appeal this decision</button>
                      )
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {status.appeals.length > 0 && (
            <section className="oi-card oi-int__section">
              <p className="oi-overline">Your appeals</p>
              <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
                {status.appeals.map((a) => (
                  <div key={a.ref} className="oi-int__hold">
                    <ICheckCircle size={14} />
                    <span className="oi-body-sm"><b>{a.ref}</b> — {a.status.toLowerCase()}</span>
                    {a.decisionNote && <span className="oi-caption">{a.decisionNote}</span>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {status.level === 'CLEAR' && status.violations.length === 0 && status.appeals.length === 0 && (
            <section className="oi-card oi-int__section">
              <p className="oi-caption">
                Honest, careful participation keeps your standing clean. If a reward is ever adjusted
                and you believe it was a mistake, you can appeal here — every decision gets an
                independent human review.
              </p>
            </section>
          )}

          {note && <p className="oi-caption oi-int__note">{note}</p>}
        </>
      )}
    </ScreenStub>
  );
}
