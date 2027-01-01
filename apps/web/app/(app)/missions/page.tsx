'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, EmptyState, FilterChip } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { api, getToken } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';
import { IMissions } from '../../../components/icons';
import { IAlert, ICheckCircle, inlineIcon } from '../../../components/icons';

interface Mission {
  id: string;
  title: string;
  summary: string;
  category?: { key: string; label: string } | null;
  place: string;
  iso2?: string | null;
  goal: number;
  reports: number;
  mine: number;
  endsAt: string;
}

function flagEmoji(iso2?: string | null) {
  if (!iso2 || iso2.length !== 2) return '';
  return String.fromCodePoint(...[...iso2.toUpperCase()].map((c) => 127397 + c.charCodeAt(0)));
}

function daysLeft(iso: string) {
  const d = Math.ceil((new Date(iso).getTime() - Date.now()) / 864e5);
  return d <= 0 ? 'Ending soon' : d === 1 ? '1 day left' : `${d} days left`;
}

/** Community missions — curated calls for reports on a theme. */
export default function MissionsPage() {
  const router = useRouter();
  const [missions, setMissions] = useState<Mission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.get<{ items: Mission[] }>('/v1/community/missions').then((res) => {
      setLoading(false);
      if (res.ok && res.data) setMissions(res.data.items);
      else setError(friendlyError(res.error, "Couldn't load missions — try again shortly."));
    });
  }, []);

  return (
    <ScreenStub title="Missions" purpose="Community missions — report what's happening where you are.">
      {loading && <p className="oi-caption">Loading missions…</p>}
      {error && (
        <EmptyState icon={<IAlert size={30} />} title="Missions unavailable" body={error}
          action={{ label: 'Retry', onPress: () => location.reload() }} />
      )}
      {!loading && !error && missions.length === 0 && (
        <EmptyState
          icon={<IMissions size={30} />}
          title="No missions right now"
          body="New community missions appear here — check back soon."
        />
      )}
      <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
        {missions.map((m) => {
          const pct = Math.min(100, Math.round((m.reports / m.goal) * 100));
          const done = m.reports >= m.goal;
          return (
            <section key={m.id} className="oi-card" style={{ padding: 'var(--oi-space-5)' }}>
              <div className="oi-row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 'var(--oi-space-2)' }}>
                <div className="oi-stack" style={{ gap: 4, flex: 1 }}>
                  <span className="oi-card-title">{m.title}</span>
                  <span className="oi-caption">
                    {[m.category?.label, m.place !== 'Everywhere' ? `${flagEmoji(m.iso2)} ${m.place}` : 'Everywhere', daysLeft(m.endsAt)]
                      .filter(Boolean).join(' · ')}
                  </span>
                </div>
                {m.mine > 0 && (
                  <FilterChip active>{m.mine} from you</FilterChip>
                )}
              </div>
              <p className="oi-body-sm oi-text-secondary" style={{ marginBottom: 'var(--oi-space-4)' }}>{m.summary}</p>
              <div className="oi-mission__bar" role="progressbar" aria-valuenow={m.reports} aria-valuemax={m.goal}
                aria-label={`${m.reports} of ${m.goal} reports`}>
                <span style={{ width: `${pct}%` }} />
              </div>
              <div className="oi-row" style={{ justifyContent: 'space-between', marginTop: 'var(--oi-space-2)', alignItems: 'center' }}>
                <span className="oi-caption">
                  {done ? <><ICheckCircle size={13} style={inlineIcon} /> Goal reached — keep them coming</> : `${m.reports} of ${m.goal} reports`}
                </span>
                <Button variant="secondary" size="sm" onClick={() => router.push('/report')}>
                  Add a report
                </Button>
              </div>
            </section>
          );
        })}
      </div>
    </ScreenStub>
  );
}
