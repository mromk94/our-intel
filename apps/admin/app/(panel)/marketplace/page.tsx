'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { STAFF, TRUST_SAFETY, useAuth } from '../../../lib/auth';
import { Badge, Btn, Card, Empty, Input, Modal, Table, Td } from '../../../components/ui';

interface QueueItem {
  id: string; category: string; tagline: string; version: string;
  requestedScopes: string[]; capabilities: string[]; dataAccess: string[];
  backgroundActivity: string | null; externalDeps: string[]; preset: string | null;
  agent: { id: string; name: string; provider: string; status: string; createdAt: string };
  developer: { id: string; displayName: string; verified: boolean; user: { handle: string; createdAt: string } };
}

const CAT: Record<string, string> = {
  ROUTE_SCOUT: 'Route Scout', NEIGHBOURHOOD_WATCH: 'Neighbourhood Watch',
  RESEARCH_AGENT: 'Research Agent', COMMUNITY_REPORTER: 'Community Reporter',
  INFRASTRUCTURE_WATCH: 'Infrastructure Watch', TRAVEL_INTELLIGENCE: 'Travel Intelligence',
};

const fdate = (s?: string | null) => (s ? new Date(s).toLocaleDateString() : '—');

/** Marketplace review queue — publish gate + suspension for agent listings. */
export default function MarketplacePanel() {
  const { can } = useAuth();
  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [inspect, setInspect] = useState<QueueItem | null>(null);
  const [note, setNote] = useState('');
  const [suspendFor, setSuspendFor] = useState<string | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const isReviewer = can(TRUST_SAFETY);

  const load = useCallback(async () => {
    const r = await api.get<{ items: QueueItem[] }>('/v1/marketplace/staff/queue');
    if (r.ok && r.data) setQueue(r.data.items);
    else setErr(r.error ?? 'Failed to load queue');
  }, []);
  useEffect(() => { void load(); }, [load]);

  const review = async (id: string, approve: boolean) => {
    const r = await api.post(`/v1/marketplace/staff/listings/${id}/review`, { approve, note: note.trim() || undefined });
    if (r.ok) { setInspect(null); setNote(''); void load(); }
    else setErr(r.error ?? 'Review failed');
  };

  const suspend = async (id: string) => {
    const r = await api.post(`/v1/marketplace/staff/listings/${id}/suspend`, { reason: suspendReason.trim() });
    if (r.ok) { setSuspendFor(null); setSuspendReason(''); void load(); }
    else setErr(r.error ?? 'Suspend failed');
  };

  if (!can(STAFF)) return <Empty>Staff only.</Empty>;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card title="Agent marketplace — review queue">
        {err && <Badge tone="danger">{err}</Badge>}
        {queue === null && !err && <Empty>Loading…</Empty>}
        {queue && queue.length === 0 && <Empty>No listings awaiting review.</Empty>}
        {queue && queue.length > 0 && (
          <Table head={['Agent', 'Category', 'Version', 'Developer', 'Permissions', '']}>
            {queue.map((l) => (
              <tr key={l.id}>
                <Td><strong>{l.agent.name}</strong><div style={{ opacity: 0.6, fontSize: 12 }}>{l.tagline.slice(0, 60)}</div></Td>
                <Td>{CAT[l.category] ?? l.category}</Td>
                <Td mono>v{l.version}</Td>
                <Td>{l.developer.displayName}{l.developer.verified ? ' ✓' : ''}<div style={{ opacity: 0.6, fontSize: 12 }}>@{l.developer.user.handle} · joined {fdate(l.developer.user.createdAt)}</div></Td>
                <Td mono style={{ fontSize: 12 }}>{l.requestedScopes.slice(0, 3).join(', ')}{l.requestedScopes.length > 3 ? ` +${l.requestedScopes.length - 3}` : ''}</Td>
                <Td><Btn sm onClick={() => { setInspect(l); setNote(''); }}>Inspect</Btn></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {/* ---- inspect + decide ---- */}
      <Modal open={!!inspect} onClose={() => setInspect(null)} title={inspect ? `Review: ${inspect.agent.name}` : ''}>
        {inspect && (
          <div style={{ display: 'grid', gap: 12, fontSize: 13 }}>
            <div><strong>{inspect.tagline}</strong></div>
            <div>
              <div style={{ opacity: 0.6, marginBottom: 4 }}>REQUESTED PERMISSIONS</div>
              {inspect.requestedScopes.map((s) => <div key={s}><code>{s}</code></div>)}
              {!inspect.requestedScopes.length && inspect.preset && <div>Preset: <code>{inspect.preset}</code></div>}
            </div>
            {inspect.capabilities.length > 0 && (
              <div>
                <div style={{ opacity: 0.6, marginBottom: 4 }}>CAPABILITIES</div>
                {inspect.capabilities.map((c, i) => <div key={i}>· {c}</div>)}
              </div>
            )}
            {inspect.dataAccess.length > 0 && (
              <div>
                <div style={{ opacity: 0.6, marginBottom: 4 }}>DATA ACCESS</div>
                {inspect.dataAccess.map((c, i) => <div key={i}>· {c}</div>)}
              </div>
            )}
            {inspect.backgroundActivity && (
              <div>
                <div style={{ opacity: 0.6, marginBottom: 4 }}>BACKGROUND ACTIVITY</div>
                {inspect.backgroundActivity}
              </div>
            )}
            {inspect.externalDeps.length > 0 && (
              <div>
                <div style={{ opacity: 0.6, marginBottom: 4 }}>EXTERNAL DEPENDENCIES</div>
                {inspect.externalDeps.map((c, i) => <div key={i}>· {c}</div>)}
              </div>
            )}
            <Input placeholder="Review note (sent to developer)" value={note} onChange={(e) => setNote(e.target.value)} />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <Btn kind="danger" disabled={!isReviewer} onClick={() => void review(inspect.id, false)}>Reject</Btn>
              <Btn kind="primary" disabled={!isReviewer} onClick={() => void review(inspect.id, true)}>Approve & publish</Btn>
            </div>
          </div>
        )}
      </Modal>

      {/* ---- suspension ---- */}
      <Card title="Suspend a live listing">
        <p style={{ fontSize: 13, opacity: 0.7 }}>
          Suspension pulls the listing AND suspends the agent — live connections lose their tokens.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Input placeholder="Listing id" value={suspendFor ?? ''} onChange={(e) => setSuspendFor(e.target.value)} style={{ maxWidth: 320 }} />
          <Input placeholder="Reason (required)" value={suspendReason} onChange={(e) => setSuspendReason(e.target.value)} style={{ flex: 1, minWidth: 220 }} />
          <Btn kind="danger" disabled={!isReviewer || !suspendFor || suspendReason.trim().length < 5} onClick={() => void suspend(suspendFor!)}>Suspend</Btn>
        </div>
      </Card>
    </div>
  );
}
