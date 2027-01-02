'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Button, EmptyState, FilterChip, SkeletonCard } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { api } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';
import { flagEmoji } from '../../../lib/intel';
import { IAlert, IX } from '../../../components/icons';

type GeoType = 'COUNTRY' | 'ADMIN_AREA' | 'LOCALITY' | 'LANDMARK';

interface GeoHit {
  id: string;
  type: GeoType;
  name: string;
  path?: string[];
}

interface GeoFollowRow {
  id: string;
  targetType: GeoType;
  target?: { id?: string; name?: string; iso2?: string } | null;
  frequency: 'INSTANT' | 'DIGEST' | 'MUTED';
  categoryKeys: string[];
  country?: { id: string; iso2: string; name: string } | null;
  adminArea?: { id: string; name: string } | null;
  locality?: { id: string; name: string } | null;
  landmark?: { id: string; name: string } | null;
}

interface CollectionRow {
  id: string;
  name: string;
  kind: 'SAVED' | 'CUSTOM' | 'WATCH';
  visibility?: 'RESTRICTED' | 'PUBLIC';
  authoredVia?: string;
  authorAgent?: { id: string; clientId: string; name: string; provider?: string } | null;
  refreshIntervalMin?: number | null;
  nextRefreshAt?: string | null;
  lastRefreshAt?: string | null;
  _count?: { items: number; geoFollows: number; members?: number; events?: number };
  geoFollows?: GeoFollowRow[];
}

interface CollectionDetailData {
  id: string;
  name: string;
  description?: string | null;
  kind: string;
  visibility: 'RESTRICTED' | 'PUBLIC';
  authoredVia?: string;
  authorAgent?: { id: string; name: string } | null;
  refreshSpec?: Record<string, unknown> | null;
  refreshIntervalMin?: number | null;
  nextRefreshAt?: string | null;
  lastRefreshAt?: string | null;
  owner: { handle: string; profile?: { displayName?: string } };
  viewerRole?: 'OWNER' | 'EDITOR' | 'VIEWER' | null;
  viewerId?: string | null;
  members: {
    userId: string; role: 'VIEWER' | 'EDITOR';
    user: { handle: string; profile?: { displayName?: string } };
    addedByAgent?: { id: string; name: string } | null;
  }[];
  items: {
    id: string; addedAt: string; addedVia?: string;
    addedByAgent?: { id: string; name: string } | null;
    addedBy?: { handle: string } | null;
    report: {
      id: string; publicRef: string; title?: string | null; description?: string;
      verificationStatus: string; publishedAt?: string;
      category?: { key: string; label: string }; country?: { name: string; iso2: string };
    };
  }[];
}

interface CollectionEventRow {
  id: string; action: string; createdAt: string; metadata?: Record<string, unknown> | null;
  actor?: { handle: string; profile?: { displayName?: string } } | null;
  agent?: { id: string; name: string } | null;
}

const VIA_LABEL: Record<string, string> = {
  AI_ASSISTED: 'AI-assisted',
  AI_PREPARED_HUMAN_APPROVED: 'AI-assisted · human-approved',
  AGENT_SUBMITTED: 'AI agent · delegated',
  AGENT_SCHEDULED: 'AI agent · scheduled',
};

const EVENT_LABEL: Record<string, string> = {
  'created': 'Created',
  'updated': 'Updated',
  'deleted': 'Deleted',
  'items.added': 'Reports added',
  'items.removed': 'Report removed',
  'member.added': 'Member added',
  'member.removed': 'Member removed',
  'refresh.configured': 'Auto-update configured',
  'refresh.disabled': 'Auto-update disabled',
  'refresh.ran': 'Auto-update ran',
  'refresh.failed': 'Auto-update failed',
};

const relShort = (iso?: string | null) => {
  if (!iso) return '—';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

const FREQ_LABEL: Record<GeoFollowRow['frequency'], string> = {
  INSTANT: 'Straight away',
  DIGEST: 'Digest',
  MUTED: 'Off',
};

function followName(f: GeoFollowRow) {
  const t = f.country ?? f.adminArea ?? f.locality ?? f.landmark;
  return { name: t?.name ?? 'Place', iso2: f.country?.iso2 ?? null, geoId: t?.id ?? '' };
}

/** Expandable collection detail — items, members, auto-update, activity. */
function CollectionDetail({ id, onChanged }: {
  id: string; onChanged: () => void;
}) {
  const [detail, setDetail] = useState<CollectionDetailData | null>(null);
  const [events, setEvents] = useState<CollectionEventRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [shareHandle, setShareHandle] = useState('');
  const [shareRole, setShareRole] = useState<'VIEWER' | 'EDITOR'>('VIEWER');
  const [refreshOpen, setRefreshOpen] = useState(false);
  const [refreshQ, setRefreshQ] = useState('');
  const [refreshMin, setRefreshMin] = useState(360);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'items' | 'members' | 'updates' | 'activity'>('items');

  const load = useCallback(async () => {
    const [d, e] = await Promise.all([
      api.get<CollectionDetailData>(`/v1/collections/${id}`),
      api.get<{ items: CollectionEventRow[] }>(`/v1/collections/${id}/events?limit=15`),
    ]);
    if (d.ok && d.data) {
      setDetail(d.data);
      const spec = d.data.refreshSpec as { q?: string; intervalMin?: number } | null;
      if (spec) { setRefreshQ(spec.q ?? ''); setRefreshMin(spec.intervalMin ?? 360); }
    } else setErr(d.error ?? 'Could not load this collection');
    if (e.ok && e.data) setEvents(e.data.items);
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  if (err) return <p className="oi-caption" style={{ padding: 'var(--oi-space-3) 0' }}>{err}</p>;
  if (!detail) return <p className="oi-caption" style={{ padding: 'var(--oi-space-3) 0' }}>Loading…</p>;

  const editable = detail.viewerRole === 'OWNER' || detail.viewerRole === 'EDITOR';
  const isOwner = detail.viewerRole === 'OWNER';
  const attr = detail.authoredVia && detail.authoredVia !== 'HUMAN'
    ? (VIA_LABEL[detail.authoredVia] ?? 'AI-assisted') + (detail.authorAgent ? ` · ${detail.authorAgent.name}` : '')
    : null;

  const share = async () => {
    const h = shareHandle.trim().replace(/^@/, '');
    if (!h || busy) return;
    setBusy(true);
    const r = await api.post(`/v1/collections/${id}/members`, { handle: h, role: shareRole });
    setBusy(false);
    if (r.ok) { setShareHandle(''); void load(); }
    else setErr(r.error ?? 'Could not add that member');
  };

  const unshare = async (userId: string) => {
    await api.del(`/v1/collections/${id}/members/${userId}`);
    void load(); onChanged();
  };

  const saveRefresh = async () => {
    setBusy(true);
    const r = await api.put(`/v1/collections/${id}/refresh`, {
      intervalMin: refreshMin, ...(refreshQ.trim() ? { q: refreshQ.trim() } : {}),
    });
    setBusy(false);
    if (r.ok) { setRefreshOpen(false); void load(); }
    else setErr(r.error ?? 'Could not save auto-update');
  };

  const disableRefresh = async () => {
    await api.del(`/v1/collections/${id}/refresh`);
    void load();
  };

  const runNow = async () => {
    setBusy(true);
    await api.post(`/v1/collections/${id}/refresh/run`, {});
    setBusy(false);
    void load();
  };

  const removeItem = async (reportId: string) => {
    await api.del(`/v1/collections/${id}/items/${reportId}`);
    void load(); onChanged();
  };

  return (
    <div style={{
      margin: 'var(--oi-space-2) 0 var(--oi-space-4)',
      border: '1px solid var(--oi-border-subtle)', borderRadius: 'var(--oi-radius-md)',
      padding: 'var(--oi-space-4)',
    }}>
      {attr && (
        <p className="oi-caption" style={{ margin: '0 0 var(--oi-space-3)' }}>
          <span className="oi-comment__attr">{attr}</span>
        </p>
      )}
      {detail.description && <p className="oi-caption" style={{ margin: '0 0 var(--oi-space-3)' }}>{detail.description}</p>}

      <div className="oi-row" style={{ gap: 'var(--oi-space-2)', marginBottom: 'var(--oi-space-3)', flexWrap: 'wrap' }}>
        <FilterChip active={tab === 'items'} onClick={() => setTab('items')}>Reports ({detail.items.length})</FilterChip>
        <FilterChip active={tab === 'members'} onClick={() => setTab('members')}>Members ({detail.members.length})</FilterChip>
        <FilterChip active={tab === 'updates'} onClick={() => setTab('updates')}>
          Auto-update{detail.refreshSpec ? ' · on' : ''}
        </FilterChip>
        <FilterChip active={tab === 'activity'} onClick={() => setTab('activity')}>Activity</FilterChip>
      </div>

      {tab === 'items' && (
        detail.items.length === 0
          ? <p className="oi-caption">No reports yet — add one from a report page, or let auto-update fill this set.</p>
          : <div className="oi-stack" style={{ gap: 2 }}>
              {detail.items.map((it) => (
                <div key={it.id} className="oi-row" style={{
                  justifyContent: 'space-between', gap: 'var(--oi-space-3)',
                  padding: 'var(--oi-space-2) 0', borderBottom: '1px solid var(--oi-border-subtle)',
                }}>
                  <span style={{ minWidth: 0 }}>
                    <Link href={`/intel/${it.report.id}`} style={{ fontWeight: 600 }}>
                      {it.report.title ?? it.report.publicRef}
                    </Link>
                    <span className="oi-caption">
                      {' · '}{it.report.country?.name ?? ''}{' · '}{relShort(it.report.publishedAt)}
                      {it.addedVia && it.addedVia !== 'HUMAN' && (
                        <>
                          {' · '}added {VIA_LABEL[it.addedVia] ?? 'via AI'}
                          {it.addedByAgent ? ` by ${it.addedByAgent.name}` : ''}
                        </>
                      )}
                    </span>
                  </span>
                  {editable && (
                    <Button variant="ghost" size="sm" onClick={() => void removeItem(it.report.id)}>Remove</Button>
                  )}
                </div>
              ))}
            </div>
      )}

      {tab === 'members' && (
        <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
          <p className="oi-caption" style={{ margin: 0 }}>
            Owner: {detail.owner.profile?.displayName ?? `@${detail.owner.handle}`}
          </p>
          {detail.members.map((m) => (
            <div key={m.userId} className="oi-row" style={{ justifyContent: 'space-between' }}>
              <span>
                {m.user.profile?.displayName ?? `@${m.user.handle}`}
                <span className="oi-caption"> · {m.role.toLowerCase()}
                  {m.addedByAgent ? ` · added by ${m.addedByAgent.name}` : ''}</span>
              </span>
              {(isOwner || m.userId === detail.viewerId) && (
                <Button variant="ghost" size="sm" onClick={() => void unshare(m.userId)}>
                  {m.userId === detail.viewerId ? 'Leave' : 'Remove'}
                </Button>
              )}
            </div>
          ))}
          {isOwner && (
            <div className="oi-row" style={{ gap: 'var(--oi-space-2)', marginTop: 'var(--oi-space-2)', flexWrap: 'wrap' }}>
              <input
                className="oi-input" style={{ flex: '1 1 160px' }}
                placeholder="@handle to share with"
                value={shareHandle} onChange={(e) => setShareHandle(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void share(); }}
              />
              <select className="oi-select" value={shareRole}
                onChange={(e) => setShareRole(e.target.value as 'VIEWER' | 'EDITOR')}>
                <option value="VIEWER">Can view</option>
                <option value="EDITOR">Can edit</option>
              </select>
              <Button size="sm" onClick={() => void share()} disabled={busy || !shareHandle.trim()}>Share</Button>
            </div>
          )}
        </div>
      )}

      {tab === 'updates' && (
        <div>
          {detail.refreshSpec ? (
            <div>
              <p className="oi-caption" style={{ margin: '0 0 var(--oi-space-2)' }}>
                Re-checks every {detail.refreshIntervalMin} min
                {(detail.refreshSpec as { q?: string }).q ? ` · “${(detail.refreshSpec as { q?: string }).q}”` : ''}
                {' · '}last ran {relShort(detail.lastRefreshAt)}
                {' · '}next {detail.nextRefreshAt ? new Date(detail.nextRefreshAt).toLocaleTimeString() : '—'}
              </p>
              {editable && (
                <div className="oi-row" style={{ gap: 'var(--oi-space-2)' }}>
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => void runNow()}>Run now</Button>
                  <Button variant="ghost" size="sm" onClick={() => void disableRefresh()}>Turn off</Button>
                </div>
              )}
            </div>
          ) : (
            <p className="oi-caption" style={{ margin: '0 0 var(--oi-space-2)' }}>
              Auto-update is off — the set only changes when someone adds reports.
            </p>
          )}
          {editable && !refreshOpen && !detail.refreshSpec && (
            <Button variant="ghost" size="sm" onClick={() => setRefreshOpen(true)}>Set up auto-update</Button>
          )}
          {editable && (refreshOpen || !detail.refreshSpec) && refreshOpen && (
            <div className="oi-stack" style={{ gap: 'var(--oi-space-2)', marginTop: 'var(--oi-space-2)' }}>
              <input className="oi-input" placeholder='Search to keep fresh — e.g. "infrastructure Lagos"'
                value={refreshQ} onChange={(e) => setRefreshQ(e.target.value)} />
              <div className="oi-row" style={{ gap: 'var(--oi-space-2)', alignItems: 'center' }}>
                <span className="oi-caption">Every</span>
                <select className="oi-select" value={refreshMin} onChange={(e) => setRefreshMin(Number(e.target.value))}>
                  <option value={60}>hour</option>
                  <option value={360}>6 hours</option>
                  <option value={720}>12 hours</option>
                  <option value={1440}>day</option>
                </select>
                <Button size="sm" disabled={busy} onClick={() => void saveRefresh()}>Save</Button>
                <Button variant="ghost" size="sm" onClick={() => setRefreshOpen(false)}>Cancel</Button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'activity' && (
        events.length === 0
          ? <p className="oi-caption">No activity yet.</p>
          : <div className="oi-stack" style={{ gap: 2 }}>
              {events.map((e) => (
                <p key={e.id} className="oi-caption" style={{ margin: 0, padding: '3px 0' }}>
                  {EVENT_LABEL[e.action] ?? e.action}
                  {' — '}{e.actor ? (e.actor.profile?.displayName ?? `@${e.actor.handle}`) : 'system'}
                  {e.agent ? ` via ${e.agent.name}` : ''}
                  {' · '}{relShort(e.createdAt)}
                </p>
              ))}
            </div>
      )}
    </div>
  );

}

/** Collections — saved report sets + named watchlists of places you follow. */
export default function CollectionsPage() {
  const [collections, setCollections] = useState<CollectionRow[]>([]);
  const [follows, setFollows] = useState<GeoFollowRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<'CUSTOM' | 'WATCH'>('WATCH');
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [openCol, setOpenCol] = useState<string | null>(null);
  const [geoQuery, setGeoQuery] = useState('');
  const [geoHits, setGeoHits] = useState<GeoHit[]>([]);
  const geoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const [c, f] = await Promise.all([
      api.get<{ items: CollectionRow[] }>('/v1/collections?limit=50'),
      api.get<GeoFollowRow[]>('/v1/social/geo/following'),
    ]);
    setLoading(false);
    if (c.ok && c.data) setCollections(c.data.items);
    else setError(friendlyError(c.error, "Couldn't load your collections — try again shortly."));
    if (f.ok && f.data) setFollows(f.data);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const createCollection = async () => {
    const name = newName.trim();
    if (!name) return;
    const res = await api.post<CollectionRow>('/v1/collections', { name, kind: newKind });
    if (res.ok) { setNewName(''); void load(); }
  };

  const searchGeo = (q: string) => {
    setGeoQuery(q);
    if (geoTimer.current) clearTimeout(geoTimer.current);
    if (q.trim().length < 2) { setGeoHits([]); return; }
    geoTimer.current = setTimeout(async () => {
      const res = await api.get<{ items?: GeoHit[] } | GeoHit[]>(
        `/v1/geography/search?q=${encodeURIComponent(q.trim())}&limit=6`);
      const rows = Array.isArray(res.data) ? res.data : (res.data?.items ?? []);
      if (res.ok) setGeoHits(rows);
    }, 250);
  };

  const addArea = async (collectionId: string, hit: GeoHit) => {
    const res = await api.post(`/v1/collections/${collectionId}/areas`, { type: hit.type, geoId: hit.id });
    if (res.ok) { setAddingTo(null); setGeoQuery(''); setGeoHits([]); void load(); }
  };

  const removeArea = async (collectionId: string, followId: string) => {
    await api.del(`/v1/collections/${collectionId}/areas/${followId}`);
    void load();
  };

  const setFrequency = async (f: GeoFollowRow, frequency: GeoFollowRow['frequency']) => {
    const { geoId } = followName(f);
    if (!geoId) return;
    await api.patch(`/v1/social/geo/${f.targetType}/${geoId}/follow`, { frequency });
    void load();
  };

  const unfollow = async (f: GeoFollowRow) => {
    const { geoId } = followName(f);
    if (!geoId) return;
    await api.del(`/v1/social/geo/${f.targetType}/${geoId}/follow`);
    void load();
  };

  const watches = collections.filter((c) => c.kind === 'WATCH');
  const saved = collections.filter((c) => c.kind !== 'WATCH');
  const collectedIds = new Set(watches.flatMap((w) => (w.geoFollows ?? []).map((g) => g.id)));
  const loose = follows.filter((f) => !collectedIds.has(f.id));

  return (
    <ScreenStub title="Collections" purpose="Saved report sets and places you're keeping an eye on.">
      {loading && (
        <div className="oi-stack" style={{ gap: 'var(--oi-space-3)' }}>
          <SkeletonCard />
          <SkeletonCard />
        </div>
      )}
      {error && <EmptyState icon={<IAlert size={30} />} title="Collections unavailable" body={error}
        action={{ label: 'Retry', onPress: () => location.reload() }} />}

      {/* ---- create ---- */}
      <div className="oi-row" style={{ flexWrap: 'wrap', gap: 'var(--oi-space-2)', marginBottom: 'var(--oi-space-5)' }}>
        <input
          className="oi-input"
          style={{ flex: '1 1 220px' }}
          placeholder="Name a collection — e.g. Flooding Watch"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void createCollection(); }}
        />
        <FilterChip active={newKind === 'WATCH'} onClick={() => setNewKind('WATCH')}>Places</FilterChip>
        <FilterChip active={newKind === 'CUSTOM'} onClick={() => setNewKind('CUSTOM')}>Saved reports</FilterChip>
        <Button size="sm" onClick={() => void createCollection()} disabled={!newName.trim()}>
          Create
        </Button>
      </div>

      {/* ---- watch collections ---- */}
      <section style={{ marginBottom: 'var(--oi-space-6)' }}>
        <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-3)' }}>Watchlists — places you follow</p>
        {watches.length === 0 && (
          <p className="oi-caption">Group places you follow into named watchlists like &ldquo;My Neighbourhood&rdquo; or &ldquo;Lagos Traffic Watch&rdquo;.</p>
        )}
        <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
          {watches.map((c) => (
            <div key={c.id} className="oi-card" style={{ padding: 'var(--oi-space-4)' }}>
              <div className="oi-row" style={{ justifyContent: 'space-between', marginBottom: 'var(--oi-space-3)' }}>
                <span className="oi-card-title">{c.name}</span>
                <span className="oi-row" style={{ gap: 'var(--oi-space-2)' }}>
                  <Button variant="ghost" size="sm" onClick={() => setAddingTo(addingTo === c.id ? null : c.id)}>
                    + Add a place
                  </Button>
                  <Button variant="ghost" size="sm" onClick={async () => {
                    if (confirm(`Delete "${c.name}"? Places stay followed.`)) {
                      await api.del(`/v1/collections/${c.id}`); void load();
                    }
                  }}>Delete</Button>
                </span>
              </div>
              {(c.geoFollows ?? []).length > 0 && (
                <div className="oi-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  {(c.geoFollows ?? []).map((f) => (
                    <span key={f.id} className="oi-chip">
                      {flagEmoji(f.country?.iso2)} {followName(f).name}
                      <button type="button" aria-label={`Stop watching ${followName(f).name}`}
                        style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--oi-text-tertiary)', padding: '0 0 0 4px' }}
                        onClick={() => void removeArea(c.id, f.id)}><IX size={12} /></button>
                    </span>
                  ))}
                </div>
              )}
              {(c.geoFollows ?? []).length === 0 && (
                <p className="oi-caption">No places yet — add one below.</p>
              )}
              {addingTo === c.id && (
                <div style={{ marginTop: 'var(--oi-space-3)' }}>
                  <input
                    className="oi-input"
                    autoFocus
                    placeholder="Search for a place…"
                    value={geoQuery}
                    onChange={(e) => searchGeo(e.target.value)}
                  />
                  {geoHits.length > 0 && (
                    <div className="oi-stack" style={{ gap: 2, marginTop: 4 }}>
                      {geoHits.map((h) => (
                        <button key={`${h.type}-${h.id}`} type="button" className="oi-qa__item"
                          onClick={() => void addArea(c.id, h)}>
                          <span>{h.name}</span>
                          <span className="oi-caption">{h.type.toLowerCase().replace(/_/g, ' ')}{h.path?.length ? ` · ${h.path.join(' › ')}` : ''}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* ---- ungrouped follows ---- */}
      <section style={{ marginBottom: 'var(--oi-space-6)' }}>
        <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-3)' }}>Places you follow</p>
        {loose.length === 0 && (
          <p className="oi-caption">
            You&rsquo;re not following any places yet — follow one from a report, the map, or a watchlist above.
          </p>
        )}
        <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
          {loose.map((f) => {
            const { name, iso2 } = followName(f);
            return (
              <div key={f.id} className="oi-row" style={{
                justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--oi-space-2)',
                padding: 'var(--oi-space-3) 0', borderBottom: '1px solid var(--oi-border-subtle)',
              }}>
                <span>{flagEmoji(iso2)} {name} <span className="oi-caption">· {f.targetType.toLowerCase().replace(/_/g, ' ')}</span></span>
                <span className="oi-row" style={{ gap: 6, alignItems: 'center' }}>
                  <span className="oi-caption">Alerts</span>
                  <select
                    className="oi-select"
                    aria-label={`Alerts for ${name}`}
                    value={f.frequency}
                    onChange={(e) => void setFrequency(f, e.target.value as GeoFollowRow['frequency'])}
                  >
                    {(Object.keys(FREQ_LABEL) as GeoFollowRow['frequency'][]).map((k) => (
                      <option key={k} value={k}>{FREQ_LABEL[k]}</option>
                    ))}
                  </select>
                  <Button variant="ghost" size="sm" onClick={() => void unfollow(f)}>Unfollow</Button>
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* ---- saved-report collections ---- */}
      <section>
        <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-3)' }}>Saved report sets</p>
        {saved.length === 0 && (
          <p className="oi-caption">Group saved reports into sets — save a report, then file it here.</p>
        )}
        <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
          {saved.map((c) => (
            <div key={c.id}>
              <div className="oi-row" style={{
                justifyContent: 'space-between',
                padding: 'var(--oi-space-3) 0', borderBottom: '1px solid var(--oi-border-subtle)',
              }}>
                <span style={{ minWidth: 0 }}>
                  <button type="button" className="oi-card-title" style={{
                    background: 'none', border: 'none', padding: 0, font: 'inherit',
                    cursor: 'pointer', textAlign: 'left',
                  }} onClick={() => setOpenCol(openCol === c.id ? null : c.id)}>
                    {c.name}
                  </button>
                  {c.authoredVia && c.authoredVia !== 'HUMAN' && (
                    <span className="oi-caption">
                      {' · '}{VIA_LABEL[c.authoredVia] ?? 'AI-assisted'}
                      {c.authorAgent ? ` · ${c.authorAgent.name}` : ''}
                    </span>
                  )}
                </span>
                <span className="oi-row" style={{ gap: 'var(--oi-space-3)', alignItems: 'center' }}>
                  {c.refreshIntervalMin && (
                    <span className="oi-badge" style={{ color: 'var(--oi-ok, #3fb27f)', borderColor: 'currentColor' }}>
                      auto-updates
                    </span>
                  )}
                  <span className="oi-caption">{c._count?.items ?? 0} saved{(c._count?.members ?? 0) > 0 ? ` · ${c._count?.members} member${(c._count?.members ?? 0) > 1 ? 's' : ''}` : ''}</span>
                  <Button variant="ghost" size="sm" onClick={() => setOpenCol(openCol === c.id ? null : c.id)}>
                    {openCol === c.id ? 'Close' : 'Open'}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={async () => {
                    if (confirm(`Delete "${c.name}"? Saved reports stay saved.`)) {
                      await api.del(`/v1/collections/${c.id}`); void load();
                    }
                  }}>Delete</Button>
                </span>
              </div>
              {openCol === c.id && (
                <CollectionDetail id={c.id} onChanged={() => void load()} />
              )}
            </div>
          ))}
        </div>
      </section>
    </ScreenStub>
  );
}
