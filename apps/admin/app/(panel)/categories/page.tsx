'use client';

import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { PLATFORM, useAuth } from '../../../lib/auth';
import { Badge, Card, Empty, Table, Td } from '../../../components/ui';

interface C { id: string; key: string; label: string; isActive: boolean; sortOrder?: number; subcategories?: { id: string; key: string; label: string }[] }

export default function CategoriesPage() {
  const { can } = useAuth();
  const [items, setItems] = useState<C[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ items: C[] }>('/v1/categories/all').then((r) => {
      if (r.ok && r.data) setItems(r.data.items ?? (r.data as unknown as C[])); else setErr(r.error ?? 'Failed');
    });
  }, []);
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Categories</h1>
      {!can(PLATFORM) ? <p className="oi-caption oi-text-tertiary">Read-only — category management requires PLATFORM_ADMIN.</p> : null}
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      <Card>
        {items.length === 0 ? <Empty>No categories.</Empty> : (
          <Table head={['Key', 'Label', 'Subcategories', 'Status']}>
            {items.map((c) => (
              <tr key={c.id}>
                <Td mono>{c.key}</Td>
                <Td><b>{c.label}</b></Td>
                <Td>{c.subcategories?.map((s) => s.label).join(', ') || '—'}</Td>
                <Td><Badge tone={c.isActive ? 'ok' : 'warn'}>{c.isActive ? 'Active' : 'Disabled'}</Badge></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
