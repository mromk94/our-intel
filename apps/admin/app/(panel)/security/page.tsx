'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { Card, Empty, Table, Td } from '../../../components/ui';

interface L { id: string; action: string; targetType?: string | null; targetId?: string | null; metadata?: unknown; createdAt: string; actor?: { handle: string } | null }

export default function SecurityPage() {
  const [items, setItems] = useState<L[]>([]);
  const [mode, setMode] = useState<'security' | 'all'>('security');
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    const path = mode === 'security' ? '/v1/admin/security-logs' : '/v1/admin/audit-logs';
    api.get<{ items: L[] }>(`${path}?limit=50`).then((r) => {
      if (r.ok && r.data) setItems(r.data.items); else setErr(r.error ?? 'Failed');
    });
  }, [mode]);
  useEffect(load, [load]);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ fontSize: 20, margin: 0 }}>{mode === 'security' ? 'Security logs' : 'Audit log'}</h1>
        <select className="oi-select" value={mode} onChange={(e) => setMode(e.target.value as 'security' | 'all')} style={{ width: 170 }}>
          <option value="security">Security-relevant</option>
          <option value="all">All audit entries</option>
        </select>
      </div>
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      <Card>
        {items.length === 0 ? <Empty>No entries.</Empty> : (
          <Table head={['When', 'Actor', 'Action', 'Target', 'Detail']}>
            {items.map((l) => (
              <tr key={l.id}>
                <Td mono>{new Date(l.createdAt).toLocaleString()}</Td>
                <Td>@{l.actor?.handle ?? 'system'}</Td>
                <Td mono>{l.action}</Td>
                <Td mono>{l.targetType ? `${l.targetType}:${l.targetId?.slice(0, 8)}` : '—'}</Td>
                <Td style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis' }}>{l.metadata ? JSON.stringify(l.metadata).slice(0, 120) : '—'}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
