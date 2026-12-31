'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { MODERATION, useAuth } from '../../../lib/auth';
import { Badge, Btn, Card, Empty, Input, Modal, Select, Table, Td } from '../../../components/ui';

interface Case {
  id: string; targetType: string; targetId: string; reason: string;
  status: string; priority: number; createdAt: string;
  reporter?: { handle: string } | null;
  actions?: { id: string; kind: string; reason?: string | null; createdAt: string }[];
}

const ACTIONS = ['NOTE', 'WARNING', 'ESCALATION', 'CONTENT_REMOVAL', 'VISIBILITY_RESTRICTION', 'ACCOUNT_RESTRICTION', 'ACCOUNT_SUSPENSION', 'ACCOUNT_BAN', 'REINSTATEMENT'];
const RESTRICTIONS = ['POST_INTEL', 'COMMENT', 'REACT', 'MESSAGE', 'ALL_WRITE'];

export default function ModerationPage() {
  const { can } = useAuth();
  const [items, setItems] = useState<Case[]>([]);
  const [status, setStatus] = useState('OPEN');
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Case | null>(null);
  const [kind, setKind] = useState('WARNING');
  const [rkind, setRkind] = useState('POST_INTEL');
  const [reason, setReason] = useState('');

  const load = useCallback(() => {
    api.get<{ items: Case[] }>(`/v1/moderation/cases?limit=50${status ? `&status=${status}` : ''}`).then((r) => {
      if (r.ok && r.data) setItems(r.data.items); else setErr(r.error ?? 'Failed');
    });
  }, [status]);
  useEffect(load, [load]);

  const act = async () => {
    if (!sel) return;
    const body: Record<string, unknown> = { kind, reason };
    if (kind === 'ACCOUNT_RESTRICTION') body.restrictionKind = rkind;
    const r = await api.post(`/v1/moderation/cases/${sel.id}/actions`, body);
    if (!r.ok) setErr(r.error ?? 'Failed'); else { setSel(null); setReason(''); load(); }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Moderation queue</h1>
      <div style={{ display: 'flex', gap: 8 }}>
        {['OPEN', 'TRIAGED', 'RESOLVED', 'DISMISSED', ''].map((s) => (
          <Btn key={s || 'all'} sm kind={status === s ? 'primary' : 'ghost'} onClick={() => setStatus(s)}>{s || 'All'}</Btn>
        ))}
      </div>
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      <Card>
        {items.length === 0 ? <Empty>No cases.</Empty> : (
          <Table head={['Priority', 'Target', 'Reason', 'Status', 'Filed', 'Actions']}>
            {items.map((c) => (
              <tr key={c.id}>
                <Td><Badge tone={c.priority >= 15 ? 'danger' : c.priority > 0 ? 'warn' : 'info'}>{c.priority}</Badge></Td>
                <Td>{c.targetType} <span className="oi-caption oi-text-tertiary" style={{ fontFamily: 'monospace' }}>{c.targetId.slice(0, 8)}</span></Td>
                <Td>{c.reason}<div className="oi-caption oi-text-tertiary">by @{c.reporter?.handle ?? 'system'}</div></Td>
                <Td><Badge tone={c.status === 'OPEN' ? 'warn' : c.status === 'RESOLVED' ? 'ok' : 'info'}>{c.status}</Badge></Td>
                <Td mono>{new Date(c.createdAt).toLocaleDateString()}</Td>
                <Td>{can(MODERATION) && c.status !== 'RESOLVED' ? <Btn sm onClick={() => setSel(c)}>Act</Btn> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={!!sel} onClose={() => setSel(null)} title={`${sel?.targetType} case — ${sel?.reason}`}>
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <Select value={kind} onChange={(e) => setKind(e.target.value)} style={{ flex: 1 }}>
              {ACTIONS.map((a) => <option key={a}>{a}</option>)}
            </Select>
            {kind === 'ACCOUNT_RESTRICTION' ? (
              <Select value={rkind} onChange={(e) => setRkind(e.target.value)} style={{ flex: 1 }}>
                {RESTRICTIONS.map((r) => <option key={r}>{r}</option>)}
              </Select>
            ) : null}
          </div>
          <Input placeholder="Reason / note (recorded in audit)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div><Btn kind="primary" onClick={act}>Apply action</Btn></div>
          {sel?.actions?.length ? (
            <div className="oi-caption oi-text-secondary">History: {sel.actions.map((a) => a.kind).join(' → ')}</div>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
