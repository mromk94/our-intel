'use client';

import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { Badge, Card, Empty, Table, Td } from '../../../components/ui';

interface P {
  id: string; resource: string; resourceId: string; justification: string;
  createdAt: string; actor?: { handle: string; role: string } | null;
}

export default function AccessPage() {
  const [items, setItems] = useState<P[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ items: P[] }>('/v1/admin/privileged-access?limit=50').then((r) => {
      if (r.ok && r.data) setItems(r.data.items); else setErr(r.error ?? 'Failed');
    });
  }, []);
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Privileged access log</h1>
      <p className="oi-text-secondary" style={{ fontSize: 13, margin: 0 }}>
        Every reveal of anonymous authors, exact coordinates or restricted
        evidence lands here — actor, resource, and required justification.
      </p>
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      <Card>
        {items.length === 0 ? <Empty>No privileged access recorded.</Empty> : (
          <Table head={['When', 'Actor', 'Resource', 'Target', 'Justification']}>
            {items.map((p) => (
              <tr key={p.id}>
                <Td mono>{new Date(p.createdAt).toLocaleString()}</Td>
                <Td>@{p.actor?.handle}<div className="oi-caption oi-text-tertiary">{p.actor?.role}</div></Td>
                <Td><Badge tone="warn">{p.resource}</Badge></Td>
                <Td mono>{p.resourceId.slice(0, 8)}</Td>
                <Td style={{ maxWidth: 320 }}>{p.justification}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
