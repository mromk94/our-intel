'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { MODERATION, useAuth } from '../../../lib/auth';
import { Badge, Btn, Card, Empty, Input, Modal, Table, Td } from '../../../components/ui';

interface Appeal {
  id: string; body: string; status: string; createdAt: string;
  decisionNote?: string | null;
  user?: { handle: string } | null;
  action?: { kind: string; reason?: string | null } | null;
}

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

  const decide = async (decision: 'approve' | 'reject') => {
    if (!sel) return;
    const r = await api.post(`/v1/admin/appeals/${sel.id}/decide`, { decision, note });
    if (!r.ok) setErr(r.error ?? 'Failed'); else { setSel(null); setNote(''); load(); }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Appeals</h1>
      <div style={{ display: 'flex', gap: 8 }}>
        {['OPEN', 'APPROVED', 'REJECTED', ''].map((s) => (
          <Btn key={s || 'all'} sm kind={status === s ? 'primary' : 'ghost'} onClick={() => setStatus(s)}>{s || 'All'}</Btn>
        ))}
      </div>
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      <Card>
        {items.length === 0 ? <Empty>No appeals.</Empty> : (
          <Table head={['User', 'Appeal', 'Against action', 'Status', 'Filed', 'Actions']}>
            {items.map((a) => (
              <tr key={a.id}>
                <Td>@{a.user?.handle ?? '—'}</Td>
                <Td style={{ maxWidth: 340 }}>{a.body}</Td>
                <Td>{a.action?.kind ?? '—'}</Td>
                <Td><Badge tone={a.status === 'OPEN' ? 'warn' : a.status === 'APPROVED' ? 'ok' : 'danger'}>{a.status}</Badge></Td>
                <Td mono>{new Date(a.createdAt).toLocaleDateString()}</Td>
                <Td>{can(MODERATION) && a.status === 'OPEN' ? <Btn sm onClick={() => setSel(a)}>Decide</Btn> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={!!sel} onClose={() => setSel(null)} title="Decide appeal">
        <div style={{ display: 'grid', gap: 10 }}>
          <p className="oi-text-secondary" style={{ fontSize: 13, margin: 0 }}>{sel?.body}</p>
          <Input placeholder="Decision note" value={note} onChange={(e) => setNote(e.target.value)} />
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn kind="primary" onClick={() => decide('approve')}>Approve — reinstate</Btn>
            <Btn kind="danger" onClick={() => decide('reject')}>Reject</Btn>
          </div>
        </div>
      </Modal>
    </div>
  );
}
