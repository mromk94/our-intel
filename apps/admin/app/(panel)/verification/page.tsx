'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { Badge, Btn, Card, Empty, Input, Modal, Table, Td } from '../../../components/ui';

interface Review {
  id: string; kind: string; status: string; priority: number; reason?: string | null;
  report?: { id: string; publicRef: string; title?: string | null } | null;
  createdAt: string;
}

export default function VerificationQueuePage() {
  const [items, setItems] = useState<Review[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Review | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(() => {
    api.get<{ items: Review[] }>('/v1/verification/reviews?limit=50').then((r) => {
      if (r.ok && r.data) setItems(r.data.items); else setErr(r.error ?? 'Failed');
    });
  }, []);
  useEffect(load, [load]);

  const decide = async (status: 'APPROVED' | 'REJECTED' | 'ESCALATED') => {
    if (!sel) return;
    const r = await api.patch(`/v1/verification/reviews/${sel.id}`, { status, notes: note });
    if (!r.ok) setErr(r.error ?? 'Failed'); else { setSel(null); setNote(''); load(); }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Verification queue</h1>
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      <Card>
        {items.length === 0 ? <Empty>Queue is clear.</Empty> : (
          <Table head={['Priority', 'Kind', 'Report', 'Reason', 'Opened', 'Actions']}>
            {items.map((r) => (
              <tr key={r.id}>
                <Td><Badge tone={r.priority >= 15 ? 'danger' : r.priority >= 10 ? 'warn' : 'info'}>{r.priority}</Badge></Td>
                <Td>{r.kind}</Td>
                <Td mono>{r.report?.publicRef ?? '—'}<div className="oi-caption oi-text-secondary">{r.report?.title ?? ''}</div></Td>
                <Td>{r.reason ?? '—'}</Td>
                <Td mono>{new Date(r.createdAt).toLocaleDateString()}</Td>
                <Td><Btn sm onClick={() => setSel(r)}>Review</Btn></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={!!sel} onClose={() => setSel(null)} title={`${sel?.kind} — ${sel?.report?.publicRef ?? ''}`}>
        <div style={{ display: 'grid', gap: 10 }}>
          <p className="oi-text-secondary" style={{ fontSize: 13, margin: 0 }}>{sel?.reason}</p>
          <Input placeholder="Decision note" value={note} onChange={(e) => setNote(e.target.value)} />
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn kind="primary" onClick={() => decide('APPROVED')}>Approve</Btn>
            <Btn kind="danger" onClick={() => decide('REJECTED')}>Reject</Btn>
            <Btn onClick={() => decide('ESCALATED')}>Escalate</Btn>
          </div>
        </div>
      </Modal>
    </div>
  );
}
