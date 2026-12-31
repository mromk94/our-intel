'use client';

import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { Badge, Card, Empty, Table, Td } from '../../../components/ui';

interface M {
  id: string; kind: string; url: string; mimeType?: string | null;
  processingStatus: string; sha256?: string | null; createdAt: string;
  report?: { id: string; publicRef: string; title?: string | null } | null;
}

export default function MediaPage() {
  const [items, setItems] = useState<M[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ items: M[] }>('/v1/admin/media?limit=50').then((r) => {
      if (r.ok && r.data) setItems(r.data.items); else setErr(r.error ?? 'Failed');
    });
  }, []);
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Media</h1>
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      <Card>
        {items.length === 0 ? <Empty>No media assets.</Empty> : (
          <Table head={['Preview', 'Kind', 'Report', 'Status', 'SHA-256', 'Uploaded']}>
            {items.map((m) => (
              <tr key={m.id}>
                <Td>{m.kind === 'IMAGE' ? <img src={m.url} alt="" style={{ width: 56, height: 40, objectFit: 'cover', borderRadius: 6 }} /> : m.kind}</Td>
                <Td>{m.kind}<div className="oi-caption oi-text-tertiary">{m.mimeType ?? ''}</div></Td>
                <Td mono>{m.report?.publicRef ?? '—'}</Td>
                <Td><Badge tone={m.processingStatus === 'READY' ? 'ok' : m.processingStatus === 'FAILED' ? 'danger' : 'warn'}>{m.processingStatus}</Badge></Td>
                <Td mono>{m.sha256?.slice(0, 12) ?? '—'}</Td>
                <Td mono>{new Date(m.createdAt).toLocaleDateString()}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
