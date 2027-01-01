'use client';

import { useEffect, useState } from 'react';
import { EmptyState } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { api } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';
import {
  IAlert, IBolt, ICheck, ICheckCircle, IChevronDown, IPeople,
} from '../../../components/icons';

interface ProgrammeCard {
  key: string;
  category: string;
  categoryLabel: string;
  name: string;
  description: string;
  motif: string | null;
  palette: { accent?: string } | null;
  localized: boolean;
  missionsTotal: number;
  missionsDone: number;
  completed: boolean;
  completionBadge: { key: string; name: string; held?: boolean } | null;
}

interface Mission {
  key: string;
  title: string;
  description: string;
  safetyNote: string;
  required: number;
  actual: number;
  completed: boolean;
  completedAt: string | null;
}

interface ProgrammeDetail extends ProgrammeCard {
  missions: Mission[];
  milestones: Milestone[];
}

interface Milestone {
  key: string;
  name: string;
  description: string;
  threshold: number;
  progress: number;
  achieved: boolean;
  achievedAt: string | null;
}

interface Spotlight {
  id: string;
  period: string;
  reason: string;
  user: { handle: string; displayName: string | null; avatarUrl: string | null };
  programme: { key: string; name: string } | null;
}

function pct(done: number, total: number) {
  return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
}

/** Civic Heritage Programme — discovery, missions, milestones, spotlights. */
export default function HeritagePage() {
  const [programmes, setProgrammes] = useState<ProgrammeCard[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [spotlights, setSpotlights] = useState<Spotlight[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProgrammeDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api.get<ProgrammeCard[]>('/v1/heritage/programmes'),
      api.get<Milestone[]>('/v1/heritage/milestones'),
      api.get<Spotlight[]>('/v1/heritage/spotlights'),
    ]).then(([p, m, s]) => {
      setLoading(false);
      if (p.ok && p.data) setProgrammes(p.data);
      else setError(friendlyError(p.error, "Couldn't load programmes — try again shortly."));
      if (m.ok && m.data) setMilestones(m.data);
      if (s.ok && s.data) setSpotlights(s.data);
    });
  }, []);

  const toggle = (key: string) => {
    if (open === key) { setOpen(null); setDetail(null); return; }
    setOpen(key);
    setDetail(null);
    void api.get<ProgrammeDetail>(`/v1/heritage/programmes/${key}`).then((res) => {
      if (res.ok && res.data) setDetail(res.data);
    });
  };

  return (
    <ScreenStub
      title="Heritage"
      purpose="The Civic Heritage Programme — celebrate participation, local knowledge and culture. Recognition, never authority."
    >
      {loading && <p className="oi-caption">Loading programmes…</p>}
      {error && (
        <EmptyState icon={<IAlert size={30} />} title="Programmes unavailable" body={error}
          action={{ label: 'Retry', onPress: () => location.reload() }} />
      )}

      {/* ── Community milestones ─────────────────────────────────── */}
      {milestones.length > 0 && (
        <section className="oi-card oi-her__section">
          <p className="oi-overline">Community milestones</p>
          <div className="oi-stack" style={{ gap: 'var(--oi-space-3)' }}>
            {milestones.map((m) => (
              <div key={m.key} className={`oi-her__ms${m.achieved ? ' is-done' : ''}`}>
                <div className="oi-row" style={{ justifyContent: 'space-between' }}>
                  <span className="oi-body-sm"><b>{m.name}</b></span>
                  <span className="oi-caption">
                    {m.achieved ? 'Reached' : `${m.progress.toLocaleString()} / ${m.threshold.toLocaleString()}`}
                  </span>
                </div>
                <div className="oi-mission__bar" role="progressbar"
                  aria-valuenow={pct(m.progress, m.threshold)} aria-valuemin={0} aria-valuemax={100}
                  aria-label={m.name}>
                  <span style={{ width: `${pct(m.progress, m.threshold)}%` }} />
                </div>
                <span className="oi-caption">{m.description}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Programmes ───────────────────────────────────────────── */}
      <section className="oi-her__grid">
        {programmes.map((p) => {
          const accent = p.palette?.accent;
          const isOpen = open === p.key;
          const d = isOpen ? detail : null;
          return (
            <article key={p.key} className={`oi-card oi-her__prog${p.completed ? ' is-done' : ''}`}
              style={accent ? ({ ['--oi-her-accent' as never]: accent } as never) : undefined}>
              <button type="button" className="oi-her__proghead" onClick={() => toggle(p.key)}
                aria-expanded={isOpen}>
                <div className="oi-her__proptitle">
                  <span className="oi-her__cat">{p.categoryLabel}</span>
                  <span className="oi-card-title">{p.name}</span>
                  <span className="oi-her__desc">{p.description}</span>
                </div>
                <div className="oi-her__progside">
                  {p.completed ? (
                    <span className="oi-her__done"><ICheckCircle size={14} /> Complete</span>
                  ) : (
                    <span className="oi-caption">{p.missionsDone} / {p.missionsTotal}</span>
                  )}
                  <IChevronDown size={16} style={isOpen ? { transform: 'rotate(180deg)' } : undefined} />
                </div>
              </button>
              {!p.completed && p.missionsTotal > 0 && (
                <div className="oi-mission__bar" role="progressbar"
                  aria-valuenow={pct(p.missionsDone, p.missionsTotal)} aria-valuemin={0} aria-valuemax={100}
                  aria-label={`${p.name} progress`}>
                  <span style={{ width: `${pct(p.missionsDone, p.missionsTotal)}%` }} />
                </div>
              )}
              {p.completionBadge && (
                <p className="oi-caption" style={{ margin: '8px 0 0' }}>
                  {p.completionBadge.held ? 'You hold' : 'Completion badge'} — <b>{p.completionBadge.name}</b>
                </p>
              )}

              {isOpen && (
                <div className="oi-her__missions">
                  {!d && <p className="oi-caption">Loading missions…</p>}
                  {d?.missions.map((m) => (
                    <div key={m.key} className={`oi-her__mission${m.completed ? ' is-done' : ''}`}>
                      <div className="oi-row" style={{ gap: 8 }}>
                        {m.completed ? <ICheck size={14} /> : <IBolt size={14} />}
                        <span className="oi-body-sm"><b>{m.title}</b></span>
                        <span className="oi-caption" style={{ marginLeft: 'auto' }}>
                          {m.completed ? 'Done' : `${m.actual} / ${m.required}`}
                        </span>
                      </div>
                      <span className="oi-caption">{m.description}</span>
                      <span className="oi-her__safety">{m.safetyNote}</span>
                    </div>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </section>

      {/* ── Spotlights ───────────────────────────────────────────── */}
      {spotlights.length > 0 && (
        <section className="oi-card oi-her__section">
          <p className="oi-overline">Contributor spotlights</p>
          <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
            {spotlights.map((s) => (
              <div key={s.id} className="oi-her__spot">
                <IPeople size={16} style={{ color: 'var(--oi-accent-primary)', flexShrink: 0 }} />
                <div className="oi-stack" style={{ gap: 1, minWidth: 0 }}>
                  <span className="oi-body-sm">
                    <b>{s.user.displayName ?? s.user.handle}</b>
                    {s.programme ? ` · ${s.programme.name}` : ''}
                  </span>
                  <span className="oi-caption">{s.reason} · {s.period}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </ScreenStub>
  );
}
