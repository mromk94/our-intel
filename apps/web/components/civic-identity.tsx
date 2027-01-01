'use client';

/**
 * Civic Identity — the shared reputation portrait rendered on profiles.
 * `own` adds display-pref controls; the public variant renders exactly
 * what the API's shaped DTO carries (absent keys = member chose hidden).
 */
import { useState } from 'react';
import { Button, Modal, StatCard, useToast } from '@our-intel/ui';
import { api } from '../lib/api';
import {
  IBolt, ICheckCircle, IClock, IFlag, IPeople, ISpark, inlineIcon,
} from './icons';

export interface CivicIdentityData {
  rank?: {
    key: string; name: string; description?: string | null;
    icon?: string | null; artwork?: string | null;
    accent?: string | null; since?: string | null;
  } | null;
  rankHistory?: { rank: string; key: string; status: string; earnedAt: string; endedAt: string | null }[];
  points?: { available: number; lifetime: number };
  trust?: { score?: number; label: string; provisional: boolean };
  stats?: {
    qualifyingReports: number; validatedReports: number;
    confirmedValidations: number; acceptedCorrections: number;
    corroborations: number; distinctTypes: number;
    streak: number; accountDays: number;
  };
  badges?: {
    id: string; status: string; reason?: string;
    badge: { key: string; name: string; category?: string };
    period?: { start: string; end: string | null };
  }[];
  distinctions?: {
    active: { id: string; status: string; title: { name: string };
      jurisdiction?: Record<string, string>; period: { start: string; end: string } }[];
    historical: { id: string; status: string; title: { name: string };
      jurisdiction?: Record<string, string>; period: { start: string; end: string } }[];
  };
  positions?: {
    category: string; period: string; scope: string;
    rank: number; score: number;
  }[];
  timeline?: { at: string; kind: string; title: string; detail?: string }[];
  benefits?: {
    rankEmblem?: string | null; profileFrame?: string | null;
    availableFrames: string[]; featuredEligible: boolean;
    spotlightEligible: boolean; achievementShowcase: boolean;
    publicPortfolio: boolean; historicalArchive: boolean;
    championPlacement: boolean;
  };
  prefs?: IdentityPrefs;
}

export interface IdentityPrefs {
  showPoints: boolean; showBadges: boolean; showStats: boolean;
  showDistinctions: boolean; showBoardPositions: boolean;
  hiddenBadgeKeys: string[]; selectedFrame: string | null;
}

const FRAME_LABEL: Record<string, string> = {
  'frames/bronze': 'Bronze frame', 'frames/silver': 'Silver frame',
  'frames/gold': 'Gold frame', 'frames/platinum': 'Platinum frame',
  'frames/heritage': 'Heritage frame',
};
const frameLabel = (f: string) => FRAME_LABEL[f] ?? f.replace('frames/', '').replace(/^./, (c) => c.toUpperCase()) + ' frame';

const KIND_ICON: Record<string, typeof IBolt> = {
  FIRST_CONTRIBUTION: ISpark,
  RANK: IBolt,
  BADGE: ICheckCircle,
  CHAMPION: IFlag,
};

const SCOPE_LABEL: Record<string, string> = {
  GLOBAL: 'Global', COUNTRY: 'Country', ADMIN_AREA: 'Region', LOCALITY: 'Locality',
};
const CATEGORY_LABEL: Record<string, string> = {
  OVERALL: 'Overall', MOST_VALIDATED: 'Most validated', TOP_VALIDATORS: 'Top validators',
  COMMUNITY_IMPACT: 'Community impact', RISING: 'Rising', MONTHLY_CHAMPIONS: 'Monthly champions',
  ALL_TIME: 'All-time',
};
const PERIOD_LABEL: Record<string, string> = {
  DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly',
  QUARTERLY: 'quarterly', ANNUAL: 'annual', ALL_TIME: 'all-time',
};

const place = (j?: Record<string, string>) =>
  j?.locality ?? j?.adminArea ?? j?.country ?? 'jurisdiction';

const fmt = (d: string) =>
  new Date(d).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
const fmtDay = (d: string) =>
  new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** The civic identity card — one section, public + owner variants. */
export function CivicIdentity({ data, own, onPrefsSaved }: {
  data: CivicIdentityData;
  own?: boolean;
  onPrefsSaved?: () => void;
}) {
  const accent = data.rank?.accent ?? 'var(--oi-accent-primary)';
  const active = data.distinctions?.active ?? [];
  const historical = data.distinctions?.historical ?? [];
  const [prefsOpen, setPrefsOpen] = useState(false);

  return (
    <section
      className={`oi-civic${data.benefits?.profileFrame ? ` oi-civic--framed` : ''}`}
      style={{ '--oi-civic-accent': accent } as React.CSSProperties}
    >
      {/* Card header — rank emblem + name + trust */}
      <div className="oi-civic__head">
        <span className="oi-civic__emblem" aria-hidden="true"><IBolt size={22} /></span>
        <div className="oi-civic__title">
          <span className="oi-overline">Civic identity</span>
          <h2 className="oi-civic__rank">
            {data.rank ? data.rank.name : 'Unranked'}
            {data.trust && (
              <span className="oi-civic__trust">
                {data.trust.label}{data.trust.provisional ? ' · provisional' : ''}
              </span>
            )}
          </h2>
          {data.rank?.since && (
            <span className="oi-caption">Rank held since {fmt(data.rank.since)}</span>
          )}
        </div>
        <div className="oi-civic__headside">
          {data.points && (
            <div className="oi-civic__points">
              <b>{data.points.lifetime}</b>
              <span>Intel Points</span>
            </div>
          )}
          {own && data.prefs && (
            <Button variant="ghost" onClick={() => setPrefsOpen(true)}>Visibility</Button>
          )}
        </div>
      </div>

      {/* Champion banner — the top recognition slot */}
      {active.map((d) => (
        <div key={d.id} className="oi-civic__champion">
          <IFlag size={16} style={inlineIcon} aria-hidden="true" />
          <span>
            <b>{d.title.name}</b> — {place(d.jurisdiction)}
            <span className="oi-caption" style={{ display: 'block' }}>
              Recognition {fmtDay(d.period.start)} → {fmtDay(d.period.end)}
              {d.status === 'UPCOMING' ? ' · begins soon' : ' · current'}
            </span>
          </span>
        </div>
      ))}

      {/* Standing stats */}
      {data.stats && (
        <div className="oi-grid oi-grid--4" style={{ marginTop: 'var(--oi-space-3)' }}>
          <StatCard label="Qualifying reports" value={String(data.stats.qualifyingReports)} />
          <StatCard label="Validated" value={String(data.stats.validatedReports)} />
          <StatCard label="Corroborated" value={String(data.stats.corroborations)} />
          <StatCard label="Corrections accepted" value={String(data.stats.acceptedCorrections)} />
          <StatCard label="Day streak" value={String(data.stats.streak)} />
          <StatCard label="Contribution types" value={String(data.stats.distinctTypes)} />
        </div>
      )}

      {/* Badge shelf */}
      {data.badges && data.badges.length > 0 && (
        <div className="oi-civic__block">
          <p className="oi-overline">Badges · {data.badges.filter((b) => b.status === 'ACTIVE').length} active</p>
          <div className="oi-civic__badges">
            {data.badges.map((b) => (
              <span key={b.id} className={`oi-civic__badge${b.status !== 'ACTIVE' ? ' oi-civic__badge--past' : ''}`}>
                <ICheckCircle size={13} style={inlineIcon} aria-hidden="true" />
                {b.badge.name}
                {b.status !== 'ACTIVE' && <em> · {b.status.toLowerCase()}</em>}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Historical distinctions + board positions */}
      {(historical.length > 0 || (data.positions?.length ?? 0) > 0) && (
        <div className="oi-civic__cols">
          {historical.length > 0 && (
            <div className="oi-civic__block">
              <p className="oi-overline">Past distinctions</p>
              {historical.map((d) => (
                <div key={d.id} className="oi-civic__row">
                  <IFlag size={13} style={inlineIcon} aria-hidden="true" />
                  <span>{d.title.name} — {place(d.jurisdiction)}</span>
                  <span className="oi-caption">{fmt(d.period.start)} → {fmt(d.period.end)}</span>
                </div>
              ))}
            </div>
          )}
          {(data.positions?.length ?? 0) > 0 && (
            <div className="oi-civic__block">
              <p className="oi-overline">Leaderboards</p>
              {data.positions!.slice(0, 6).map((p, i) => (
                <div key={i} className="oi-civic__row">
                  <IPeople size={13} style={inlineIcon} aria-hidden="true" />
                  <span>
                    #{p.rank} — {CATEGORY_LABEL[p.category] ?? p.category.toLowerCase()}
                  </span>
                  <span className="oi-caption">
                    {PERIOD_LABEL[p.period] ?? p.period.toLowerCase()} · {SCOPE_LABEL[p.scope] ?? p.scope.toLowerCase()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Achievement timeline — the personal civic history */}
      {(data.timeline?.length ?? 0) > 0 && (
        <div className="oi-civic__block">
          <p className="oi-overline">Civic history</p>
          <div className="oi-civic__timeline">
            {data.timeline!.slice(0, 8).map((t, i) => {
              const Glyph = KIND_ICON[t.kind] ?? ISpark;
              return (
                <div key={i} className="oi-civic__event">
                  <span className="oi-civic__eventdot" aria-hidden="true"><Glyph size={12} /></span>
                  <span className="oi-civic__eventbody">
                    <span className="oi-body-sm">{t.title}{t.detail ? <em className="oi-caption"> — {t.detail}</em> : null}</span>
                    <span className="oi-caption"><IClock size={11} style={inlineIcon} aria-hidden="true" /> {fmtDay(t.at)}</span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {own && data.prefs && (
        <IdentityPrefsModal
          open={prefsOpen}
          onClose={() => setPrefsOpen(false)}
          data={data}
          onSaved={() => { setPrefsOpen(false); onPrefsSaved?.(); }}
        />
      )}
    </section>
  );
}

/** Owner display prefs — what the public identity card shows. */
function IdentityPrefsModal({ open, onClose, data, onSaved }: {
  open: boolean; onClose: () => void; data: CivicIdentityData; onSaved: () => void;
}) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [prefs, setPrefs] = useState<IdentityPrefs>(data.prefs!);
  const frames = data.benefits?.availableFrames ?? [];

  const toggle = (k: keyof IdentityPrefs) => (
    <label className="oi-pref" key={k}>
      <input
        type="checkbox"
        checked={prefs[k] as boolean}
        onChange={(e) => setPrefs((p) => ({ ...p, [k]: e.target.checked }))}
      />
      <span>{{
        showPoints: 'Show Intel Points', showBadges: 'Show badges',
        showStats: 'Show contribution stats', showDistinctions: 'Show distinctions & rank history',
        showBoardPositions: 'Show leaderboard positions',
      }[k as string]}</span>
    </label>
  );

  async function save() {
    setSaving(true);
    const res = await api.put('/v1/reputation/me/identity-prefs', prefs);
    setSaving(false);
    if (res.ok) { toast('Visibility saved', 'success'); onSaved(); }
    else toast(res.error ?? 'Save failed', 'error');
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Civic identity visibility"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={saving} onClick={save}>Save</Button>
        </>
      }
    >
      <div className="oi-stack" style={{ gap: 'var(--oi-space-3)' }}>
        <p className="oi-caption">
          Control what your public civic identity shows. Internal integrity
          records are unaffected — this shapes display only.
        </p>
        {(['showPoints', 'showBadges', 'showStats', 'showDistinctions', 'showBoardPositions'] as const).map(toggle)}
        {(data.badges?.length ?? 0) > 0 && (
          <div>
            <p className="oi-overline" style={{ marginBottom: 6 }}>Hide specific badges</p>
            <div className="oi-civic__badges">
              {data.badges!.map((b) => {
                const hidden = prefs.hiddenBadgeKeys.includes(b.badge.key);
                return (
                  <button
                    key={b.id}
                    type="button"
                    className={`oi-civic__badge oi-civic__badge--pick${hidden ? ' is-hidden' : ''}`}
                    onClick={() => setPrefs((p) => ({
                      ...p,
                      hiddenBadgeKeys: hidden
                        ? p.hiddenBadgeKeys.filter((k) => k !== b.badge.key)
                        : [...p.hiddenBadgeKeys, b.badge.key],
                    }))}
                  >
                    {b.badge.name}{hidden ? ' · hidden' : ''}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {frames.length > 0 && (
          <label className="oi-pref" style={{ alignItems: 'flex-start' }}>
            <span style={{ minWidth: 110 }}>Profile frame</span>
            <select
              className="oi-input"
              value={prefs.selectedFrame ?? ''}
              onChange={(e) => setPrefs((p) => ({ ...p, selectedFrame: e.target.value || null }))}
            >
              <option value="">Rank default</option>
              {frames.map((f) => <option key={f} value={f}>{frameLabel(f)}</option>)}
            </select>
          </label>
        )}
      </div>
    </Modal>
  );
}
