'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { MODERATION, useAuth } from '../../../lib/auth';
import { Badge, Btn, Card, Empty, Input, Modal, Table, Td } from '../../../components/ui';

interface Appeal {
  id: string; appealRef: string; body: string; status: string; createdAt: string;
  decisionNote?: string | null;
  user?: { handle: string } | null;
  action?: {
    kind: string; reason?: string | null; policyKeys?: string[];
    moderator?: { handle: string } | null;
    sheriffAction?: { commissionId: string } | null;
  } | null;
}

const OUTCOMES = [
  { key: 'UPHELD', label: 'Uphold — decision stands', kind: 'danger' as const },
  { key: 'OVERTURNED', label: 'Overturn — lift + reverse', kind: 'primary' as const },
  { key: 'MODIFIED', label: 'Modify — partial relief', kind: 'ghost' as const },
  { key: 'RETURNED_FOR_REVIEW', label: 'Return — reopen case', kind: 'ghost' as const },
  { key: 'ESCALATED', label: 'Escalate — staff review', kind: 'ghost' as const },
] as const;

const TONE: Record<string, 'warn' | 'ok' | 'danger'> = {
  OPEN: 'warn', UPHELD: 'danger', OVERTURNED: 'ok',
  MODIFIED: 'ok', RETURNED_FOR_REVIEW: 'warn', ESCALATED: 'warn',
};

export default function AppealsPage() {
  const { can } = useAuth();
  const [items, setItems] = useState<Appeal[]>([]);
  const [status, setStatus] = useState('OPEN');
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Appeal | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(() => {
    api.get<{ items: Appeal[] }>(`/v1/admin/appeals?limit=50${status ? `&status=${status}` : ''}`).then((r) => {
      if (r.ok && r.data) setItems(r.data.items); else setErr(r.error ?? 'Failed');
    });
  }, [status]);
  useEffect(load, [load]);

  const decide = async (outcome: string) => {
    if (!sel) return;
    const r = await api.post(`/v1/admin/appeals/${sel.id}/decide`, { outcome, note });
    if (!r.ok) setErr(r.error ?? 'Failed'); else { setSel(null); setNote(''); load(); }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Appeals</h1>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {['OPEN', 'UPHELD', 'OVERTURNED', 'MODIFIED', 'RETURNED_FOR_REVIEW', 'ESCALATED', ''].map((s) => (
          <Btn key={s || 'all'} sm kind={status === s ? 'primary' : 'ghost'} onClick={() => setStatus(s)}>
            {s.replace(/_/g, ' ') || 'All'}
          </Btn>
        ))}
      </div>
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      <Card>
        {items.length === 0 ? <Empty>No appeals.</Empty> : (
          <Table head={['Ref', 'User', 'Appeal', 'Against action', 'Officer', 'Status', 'Filed', 'Actions']}>
            {items.map((a) => (
              <tr key={a.id}>
                <Td mono>{a.appealRef}</Td>
                <Td>@{a.user?.handle ?? '—'}</Td>
                <Td style={{ maxWidth: 300 }}>{a.body}</Td>
                <Td>
                  {a.action ? (
                    <>
                      {a.action.kind}
                      {a.action.sheriffAction ? <Badge tone="warn">sheriff</Badge> : null}
                    </>
                  ) : '—'}
                </Td>
                <Td>{a.action?.moderator ? `@${a.action.moderator.handle}` : '—'}</Td>
                <Td><Badge tone={TONE[a.status] ?? 'warn'}>{a.status.replace(/_/g, ' ')}</Badge></Td>
                <Td mono>{new Date(a.createdAt).toLocaleDateString()}</Td>
                <Td>{can(MODERATION) && a.status === 'OPEN' ? <Btn sm onClick={() => setSel(a)}>Decide</Btn> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={!!sel} onClose={() => setSel(null)} title={`Decide ${sel?.appealRef ?? 'appeal'}`}>
        <div style={{ display: 'grid', gap: 10 }}>
          <p className="oi-text-secondary" style={{ fontSize: 13, margin: 0 }}>{sel?.body}</p>
          {sel?.action ? (
            <p className="oi-text-secondary" style={{ fontSize: 12, margin: 0 }}>
              Original action: <b>{sel.action.kind}</b>
              {sel.action.reason ? ` — ${sel.action.reason}` : ''}
              {sel.action.moderator ? ` · by @${sel.action.moderator.handle}` : ''}
              {sel.action.policyKeys?.length ? ` · policy: ${sel.action.policyKeys.join(', ')}` : ''}
            </p>
          ) : null}
          <p className="oi-text-secondary" style={{ fontSize: 12, margin: 0 }}>
            You cannot decide an appeal on your own action — the API enforces independence.
          </p>
          <Input placeholder="Decision note — the explanation the appellant sees" value={note} onChange={(e) => setNote(e.target.value)} />
          <div style={{ display: 'grid', gap: 6 }}>
            {OUTCOMES.map((o) => (
              <Btn key={o.key} kind={o.kind} onClick={() => decide(o.key)}>{o.label}</Btn>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
}
