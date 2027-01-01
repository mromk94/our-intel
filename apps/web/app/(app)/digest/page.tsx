'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, EmptyState, useToast } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { Hint } from '../../../components/plain-ux';
import { api } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';
import { IAlert, ICheckCircle, IMissions, inlineIcon } from '../../../components/icons';

interface DigestReport {
  id: string;
  publicRef: string;
  title?: string | null;
  adminArea?: { name: string } | null;
  country?: { name: string; iso2: string } | null;
}

interface Digest {
  optedIn: boolean;
  since: string;
  mostReported: { name: string; iso2?: string | null; reports: number }[];
  verified: DigestReport[];
  recentlyResolved: DigestReport[];
  missions: { id: string; title: string; reports: number; goal: number; endsAt: string }[];
}

function flagEmoji(iso2?: string | null) {
  if (!iso2 || iso2.length !== 2) return '';
  return String.fromCodePoint(...[...iso2.toUpperCase()].map((c) => 127397 + c.charCodeAt(0)));
}

const placeOf = (r: DigestReport) =>
  [r.adminArea?.name, r.country?.name].filter(Boolean).join(', ') || 'Somewhere';

/** Weekly community digest — popular vs verified clearly separated. */
export default function DigestPage() {
  const { toast } = useToast();
  const [d, setD] = useState<Digest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.get<Digest>('/v1/community/digest').then((res) => {
      setLoading(false);
      if (res.ok && res.data) setD(res.data);
      else setError(friendlyError(res.error, "Couldn't load the digest — try again shortly."));
    });
  }, []);

  const toggle = async () => {
    if (!d) return;
    const next = !d.optedIn;
    setD({ ...d, optedIn: next });
    const res = await api.patch('/v1/community/digest-optin', { enabled: next });
    if (!res.ok) {
      setD({ ...d, optedIn: !next });
      toast("Couldn't save that — try again", 'error');
    } else {
      toast(next ? 'Weekly digest on' : 'Weekly digest off', 'success');
    }
  };

  return (
    <ScreenStub title="Weekly digest" purpose="The last seven days in community intelligence.">
      <Hint id="digest-verified">
        &ldquo;Most reported&rdquo; shows what people are talking about — only the verified
        section has passed review. Popular doesn&rsquo;t mean confirmed.
      </Hint>

      {loading && <p className="oi-caption">Putting the week together…</p>}
      {error && <EmptyState icon={<IAlert size={30} />} title="Digest unavailable" body={error}
        action={{ label: 'Retry', onPress: () => location.reload() }} />}

      {d && (
        <>
          <div className="oi-row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--oi-space-5)' }}>
            <span className="oi-caption">
              Covering {new Date(d.since).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} — today
            </span>
            <Button variant={d.optedIn ? 'secondary' : 'primary'} size="sm" onClick={toggle}>
              {d.optedIn ? <><ICheckCircle size={13} style={inlineIcon} /> Getting the weekly digest</> : 'Get this weekly'}
            </Button>
          </div>

          {d.mostReported.length > 0 && (
            <section style={{ marginBottom: 'var(--oi-space-6)' }}>
              <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-2)' }}>Most reported this week</p>
              <p className="oi-caption" style={{ marginBottom: 'var(--oi-space-3)' }}>
                Where the most reports came from — volume, not verdict.
              </p>
              <div className="oi-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                {d.mostReported.map((a) => (
                  <span key={a.name} className="oi-tag">{flagEmoji(a.iso2)} {a.name} · {a.reports}</span>
                ))}
              </div>
            </section>
          )}

          <section style={{ marginBottom: 'var(--oi-space-6)' }}>
            <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-2)' }}>Verified this week</p>
            <p className="oi-caption" style={{ marginBottom: 'var(--oi-space-3)' }}>
              Reports that passed evidence review.
            </p>
            {d.verified.length === 0 && <p className="oi-caption">Nothing reached verified status this week.</p>}
            <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
              {d.verified.map((r) => (
                <Link key={r.id} href={`/intel/${r.id}`} style={{ textDecoration: 'none' }}
                  className="oi-row" >
                  <span className="oi-card-title" style={{ flex: 1 }}>{r.title ?? r.publicRef}</span>
                  <span className="oi-caption"><ICheckCircle size={12} style={inlineIcon} /> {placeOf(r)}</span>
                </Link>
              ))}
            </div>
          </section>

          {d.recentlyResolved.length > 0 && (
            <section style={{ marginBottom: 'var(--oi-space-6)' }}>
              <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-2)' }}>Recently resolved</p>
              <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
                {d.recentlyResolved.map((r) => (
                  <Link key={r.id} href={`/intel/${r.id}`} style={{ textDecoration: 'none' }}
                    className="oi-row">
                    <span className="oi-card-title" style={{ flex: 1 }}>{r.title ?? r.publicRef}</span>
                    <span className="oi-caption">{placeOf(r)}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {d.missions.length > 0 && (
            <section>
              <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-2)' }}>Active missions</p>
              <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
                {d.missions.map((m) => (
                  <Link key={m.id} href="/missions" style={{ textDecoration: 'none' }}
                    className="oi-row">
                    <span className="oi-card-title" style={{ flex: 1 }}><IMissions size={14} style={inlineIcon} /> {m.title}</span>
                    <span className="oi-caption">{m.reports}/{m.goal}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </ScreenStub>
  );
}
