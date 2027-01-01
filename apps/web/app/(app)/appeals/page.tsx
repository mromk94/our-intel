'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, EmptyState, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../lib/api';
import { ScreenStub } from '../../../components/screen-stub';

interface MyAppeal {
  appealRef: string;
  status: 'OPEN' | 'UPHELD' | 'OVERTURNED' | 'MODIFIED' | 'RETURNED_FOR_REVIEW' | 'ESCALATED';
  body: string;
  createdAt: string;
  decidedAt: string | null;
  decision: string | null;
  reviewer: string | null;
  action: {
    kind: string; reason: string | null; policyKeys: string[];
    createdAt: string; targetType: string;
  } | null;
}

const STATUS_LABEL: Record<MyAppeal['status'], string> = {
  OPEN: 'under review',
  UPHELD: 'decision upheld',
  OVERTURNED: 'overturned',
  MODIFIED: 'modified',
  RETURNED_FOR_REVIEW: 'returned for review',
  ESCALATED: 'escalated to staff review',
};

const STATUS_COLOR: Record<MyAppeal['status'], string> = {
  OPEN: 'var(--oi-warn, #d9a441)',
  UPHELD: 'var(--oi-text-tertiary)',
  OVERTURNED: 'var(--oi-success, #3fb96c)',
  MODIFIED: 'var(--oi-success, #3fb96c)',
  RETURNED_FOR_REVIEW: 'var(--oi-warn, #d9a441)',
  ESCALATED: 'var(--oi-primary, #4f7cff)',
};

export default function AppealsPage() {
  const { toast } = useToast();
  const [items, setItems] = useState<MyAppeal[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState('');
  const [grounds, setGrounds] = useState('');
  const [filing, setFiling] = useState(false);

  const load = useCallback(async () => {
    if (!getToken()) { setLoading(false); return; }
    const r = await api.get<{ items: MyAppeal[] }>('/v1/moderation/appeals/mine');
    if (r.ok && r.data) setItems(r.data.items);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const file = async () => {
    if (!grounds.trim()) return;
    setFiling(true);
    const r = await api.post<{ appealRef?: string }>('/v1/moderation/appeals', {
      body: grounds.trim(),
      ...(actionId.trim() ? { actionId: actionId.trim() } : {}),
    });
    setFiling(false);
    if (r.ok) {
      toast(`Appeal filed — reference ${r.data?.appealRef ?? 'minted'}`);
      setActionId(''); setGrounds('');
      void load();
    } else {
      toast(r.error ?? 'Appeal failed');
    }
  };

  return (
    <ScreenStub
      title="Your appeals"
      purpose="Every moderation appeal you have filed — independently reviewed, transparently recorded."
    >
      <div className="oi-stack" style={{ gap: 'var(--oi-space-6)' }}>
        <section className="oi-card" style={{ display: 'grid', gap: 10 }}>
          <h2 className="oi-card-title" style={{ margin: 0 }}>File an appeal</h2>
          <p className="oi-caption" style={{ margin: 0 }}>
            Appeals go to an independent reviewer — the officer who took the action can never
            decide it. Only the affected account may appeal an action.
          </p>
          <input
            className="oi-input"
            placeholder="Moderation action ID (optional — from your moderation notice)"
            value={actionId}
            onChange={(e) => setActionId(e.target.value)}
          />
          <textarea
            className="oi-input"
            rows={3}
            placeholder="Your grounds — why the decision was wrong"
            value={grounds}
            onChange={(e) => setGrounds(e.target.value)}
          />
          <div>
            <Button onClick={file} disabled={filing || !grounds.trim()}>
              {filing ? 'Filing…' : 'File appeal'}
            </Button>
          </div>
        </section>

        <section style={{ display: 'grid', gap: 10 }}>
          {loading ? <p className="oi-caption">Loading…</p> : null}
          {!loading && !items.length ? (
            <EmptyState title="No appeals" body="Appeals you file against moderation decisions appear here." />
          ) : null}
          {items.map((a) => (
            <article key={a.appealRef} className="oi-card" style={{ display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="oi-badge" style={{ fontFamily: 'monospace' }}>{a.appealRef}</span>
                <span className="oi-badge" style={{ color: STATUS_COLOR[a.status], borderColor: 'currentColor' }}>
                  {STATUS_LABEL[a.status]}
                </span>
                <span className="oi-caption" style={{ marginLeft: 'auto' }}>
                  filed {new Date(a.createdAt).toLocaleDateString()}
                </span>
              </div>
              <p style={{ margin: 0, fontSize: 14 }}>{a.body}</p>
              {a.action ? (
                <p className="oi-caption" style={{ margin: 0 }}>
                  Original action: <b>{a.action.kind.replace(/_/g, ' ').toLowerCase()}</b>
                  {a.action.reason ? ` — ${a.action.reason}` : ''}
                  {a.action.policyKeys.length ? ` · policy ${a.action.policyKeys.join(', ')}` : ''}
                </p>
              ) : null}
              {a.decidedAt ? (
                <p className="oi-caption" style={{ margin: 0 }}>
                  Decided {new Date(a.decidedAt).toLocaleDateString()}
                  {a.reviewer ? ` by @${a.reviewer}` : ''}
                  {a.decision ? ` — ${a.decision}` : ''}
                </p>
              ) : (
                <p className="oi-caption" style={{ margin: 0 }}>Awaiting independent review.</p>
              )}
            </article>
          ))}
        </section>
      </div>
    </ScreenStub>
  );
}
