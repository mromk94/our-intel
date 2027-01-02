'use client';

import { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, EmptyState, SkeletonCard, useToast } from '@our-intel/ui';
import { api } from '../../../../lib/api';
import { ScreenStub } from '../../../../components/screen-stub';
import { Stars } from '../shared';

interface Permission { key: string; description: string; tier: 'AUTO' | 'APPROVAL' | 'RESTRICTED' }
interface VersionRow { id: string; version: string; changelog?: string | null; createdAt: string }
interface Listing {
  id: string; agentId: string; category: string; tagline: string;
  description: string; icon?: string | null; version: string;
  capabilities: string[]; dataAccess: string[]; requestedScopes: string[];
  preset?: string | null; backgroundActivity?: string | null;
  externalDeps: string[]; permissions: Permission[];
  status: string; installCount: number; ratingAvg: number; ratingCount: number;
  changelog?: string | null;
  versions: VersionRow[];
  agent: { id: string; name: string; provider: string; agentType: string; status: string };
  developer: { id: string; displayName: string; bio?: string | null; website?: string | null; verified: boolean };
}
interface Review {
  id: string; rating: number; body?: string | null;
  developerReply?: string | null; createdAt: string;
  user: { handle: string; profile?: { displayName?: string; avatarUrl?: string } | null };
}

const TIER_LABEL: Record<string, { text: string; color: string }> = {
  AUTO: { text: 'Runs automatically', color: 'var(--oi-ok, #3fb27f)' },
  APPROVAL: { text: 'Asks you each time', color: 'var(--oi-warn, #d9a441)' },
  RESTRICTED: { text: 'Always needs approval', color: 'var(--oi-danger, #e06666)' },
};

const rel = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 86400) return `${Math.max(1, Math.floor(s / 3600))}h ago`;
  return new Date(iso).toLocaleDateString();
};

function Disclosure({ title, items, empty }: { title: string; items: string[]; empty?: string }) {
  if (!items.length && !empty) return null;
  return (
    <div>
      <p className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', margin: '0 0 6px' }}>{title}</p>
      {items.length ? (
        <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
          {items.map((c, i) => <li key={i} className="oi-body" style={{ fontSize: 14 }}>{c}</li>)}
        </ul>
      ) : <p className="oi-caption">{empty}</p>}
    </div>
  );
}

export default function ListingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { toast } = useToast();
  const [l, setL] = useState<Listing | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [installed, setInstalled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  const [myRating, setMyRating] = useState(0);
  const [myBody, setMyBody] = useState('');

  const load = useCallback(async () => {
    const [d, rv, inst] = await Promise.all([
      api.get<Listing>(`/v1/marketplace/agents/${id}`),
      api.get<{ items: Review[] }>(`/v1/marketplace/agents/${id}/reviews`),
      api.get<{ id: string; installedListing?: { id: string } | null }[]>('/v1/marketplace/installed'),
    ]);
    if (d.ok && d.data) setL(d.data); else setMissing(true);
    if (rv.ok && rv.data) setReviews(rv.data.items);
    if (inst.ok && inst.data) setInstalled(inst.data.some((c) => c.installedListing?.id === id));
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const install = async () => {
    setBusy(true);
    const r = await api.post(`/v1/marketplace/agents/${id}/install`, {});
    setBusy(false);
    if (r.ok) {
      toast('Agent connected — grant credentials are ready in Connect AI.');
      setInstalled(true);
    } else {
      toast(r.error ?? 'Install failed', 'error');
      if ((r.error ?? '').includes('Already connected')) setInstalled(true);
    }
  };

  const submitReview = async () => {
    if (!myRating) return;
    const r = await api.post(`/v1/marketplace/agents/${id}/reviews`, { rating: myRating, body: myBody.trim() || undefined });
    if (r.ok) { toast('Review posted'); setMyRating(0); setMyBody(''); void load(); }
    else toast(r.error ?? 'Could not post review', 'error');
  };

  if (missing) {
    return (
      <ScreenStub title="Agent" purpose="">
        <EmptyState title="Listing not found" body="This agent is not published on the marketplace." />
      </ScreenStub>
    );
  }
  if (!l) return <ScreenStub title="Agent" purpose=""><SkeletonCard /></ScreenStub>;

  return (
    <ScreenStub
      title={l.agent.name}
      purpose={l.tagline}
      actions={
        installed ? (
          <Button size="sm" variant="secondary" onClick={() => router.push('/connect')}>Manage connection</Button>
        ) : (
          <Button size="sm" disabled={busy} onClick={() => void install()}>Install agent</Button>
        )
      }
    >
      <div style={{ display: 'grid', gap: 'var(--oi-space-4)', gridTemplateColumns: 'minmax(0,1fr)' }}>

        {/* ---- headline ---- */}
        <div className="oi-card" style={{ display: 'flex', gap: 'var(--oi-space-3)', alignItems: 'flex-start' }}>
          <span aria-hidden="true" style={{
            flex: 'none', width: 52, height: 52, borderRadius: 'var(--oi-radius-md)',
            display: 'grid', placeItems: 'center', fontSize: 24, fontWeight: 700,
            color: 'var(--oi-accent-primary)', background: 'var(--oi-bg-accent-subtle)',
          }}>
            {l.icon ?? l.agent.name.slice(0, 1).toUpperCase()}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Stars avg={l.ratingAvg} count={l.ratingCount} />
            <p className="oi-caption" style={{ margin: '4px 0 0' }}>
              v{l.version} · {l.installCount} install{l.installCount === 1 ? '' : 's'} ·{' '}
              <Link href={`/marketplace?category=${l.category}`}>{l.category.replace(/_/g, ' ').toLowerCase()}</Link>
            </p>
          </div>
          <Link href={`/marketplace/developers/${l.developer.id}`} style={{ textDecoration: 'none' }}>
            <span className="oi-badge" title="Developer">
              {l.developer.verified ? '✓ ' : ''}{l.developer.displayName}
            </span>
          </Link>
        </div>

        <p className="oi-body" style={{ margin: 0 }}>{l.description}</p>

        {/* ---- security disclosure ---- */}
        <section className="oi-card" style={{ borderLeft: '3px solid var(--oi-accent-primary)', display: 'grid', gap: 'var(--oi-space-4)' }}>
          <p className="oi-card-title" style={{ margin: 0 }}>Before you install</p>
          <Disclosure title="WHAT THIS AGENT DOES" items={l.capabilities} />
          <div>
            <p className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', margin: '0 0 6px' }}>PERMISSIONS IT WILL REQUEST</p>
            {l.permissions.length === 0 && <p className="oi-caption">No permissions declared</p>}
            <div style={{ display: 'grid', gap: 6 }}>
              {l.permissions.map((p) => (
                <div key={p.key} className="oi-row" style={{ justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ minWidth: 0 }}>
                    <code style={{ fontSize: 12 }}>{p.key}</code>
                    <span className="oi-caption" style={{ display: 'block' }}>{p.description}</span>
                  </span>
                  <span className="oi-badge" style={{ color: TIER_LABEL[p.tier].color, borderColor: 'currentColor', flex: 'none' }}>
                    {TIER_LABEL[p.tier].text}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <Disclosure title="DATA IT CAN ACCESS" items={l.dataAccess} empty="Declared: no additional data access beyond the permissions above." />
          {l.backgroundActivity && (
            <div>
              <p className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', margin: '0 0 6px' }}>BACKGROUND ACTIVITY</p>
              <p className="oi-body" style={{ margin: 0, fontSize: 14 }}>{l.backgroundActivity}</p>
            </div>
          )}
          <Disclosure title="EXTERNAL SERVICES" items={l.externalDeps} empty="Declared: no external service dependencies." />
        </section>

        {/* ---- install ---- */}
        {!installed && (
          <div className="oi-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <p className="oi-caption" style={{ margin: 0, maxWidth: 420 }}>
              Installing creates a Connect AI authorization with exactly the permissions listed —
              you can tighten them, revoke, or remove the agent any time from Connect AI.
            </p>
            <Button disabled={busy} onClick={() => void install()}>Install agent</Button>
          </div>
        )}

        {/* ---- versions ---- */}
        {l.versions.length > 0 && (
          <section className="oi-card">
            <p className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', margin: '0 0 8px' }}>VERSION HISTORY</p>
            {l.versions.map((v) => (
              <div key={v.id} className="oi-row" style={{ justifyContent: 'space-between', padding: '6px 0', borderTop: '1px solid var(--oi-border-subtle)' }}>
                <span><strong>v{v.version}</strong>{v.changelog ? <span className="oi-caption"> — {v.changelog}</span> : null}</span>
                <span className="oi-caption">{rel(v.createdAt)}</span>
              </div>
            ))}
          </section>
        )}

        {/* ---- reviews ---- */}
        <section className="oi-card">
          <p className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', margin: '0 0 10px' }}>
            REVIEWS ({l.ratingCount})
          </p>
          {installed && (
            <div style={{ marginBottom: 'var(--oi-space-4)', padding: 'var(--oi-space-3)', border: '1px solid var(--oi-border-subtle)', borderRadius: 'var(--oi-radius-md)' }}>
              <div className="oi-row" style={{ gap: 4, marginBottom: 8 }}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n} type="button" aria-label={`${n} stars`}
                    onClick={() => setMyRating(n)}
                    style={{
                      background: 'none', border: 'none', cursor: 'pointer', fontSize: 20, padding: 2,
                      color: n <= myRating ? 'var(--oi-warn, #d9a441)' : 'var(--oi-text-tertiary)',
                    }}
                  >★</button>
                ))}
              </div>
              <textarea
                className="oi-input" placeholder="How is this agent working for you? (optional)"
                style={{ minHeight: 70, resize: 'vertical', width: '100%' }}
                value={myBody} onChange={(e) => setMyBody(e.target.value)}
              />
              <div style={{ marginTop: 8 }}>
                <Button size="sm" disabled={!myRating} onClick={() => void submitReview()}>Post review</Button>
              </div>
            </div>
          )}
          {reviews.length === 0 && <p className="oi-caption">No reviews yet.</p>}
          {reviews.map((r) => (
            <div key={r.id} style={{ padding: '10px 0', borderTop: '1px solid var(--oi-border-subtle)' }}>
              <div className="oi-row" style={{ justifyContent: 'space-between' }}>
                <span>
                  <span aria-hidden="true" style={{ color: 'var(--oi-warn, #d9a441)' }}>{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</span>
                  <span className="oi-caption"> · {r.user.profile?.displayName ?? `@${r.user.handle}`}</span>
                </span>
                <span className="oi-caption">{rel(r.createdAt)}</span>
              </div>
              {r.body && <p className="oi-body" style={{ margin: '6px 0 0', fontSize: 14 }}>{r.body}</p>}
              {r.developerReply && (
                <p className="oi-caption" style={{
                  margin: '8px 0 0', padding: '8px 10px', borderRadius: 'var(--oi-radius-sm, 8px)',
                  background: 'var(--oi-bg-elevated)', borderLeft: '2px solid var(--oi-accent-primary)',
                }}>
                  <strong>Developer:</strong> {r.developerReply}
                </p>
              )}
            </div>
          ))}
        </section>
      </div>
    </ScreenStub>
  );
}
