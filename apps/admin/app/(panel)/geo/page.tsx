'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { GEOGRAPHY, useAuth } from '../../../lib/auth';
import { Btn, Card, Empty, Input, Modal, Table, Td } from '../../../components/ui';

interface Row { id: string; name?: string; iso2?: string; kind?: string; country?: { name: string; iso2: string } | null }

export default function GeoPage() {
  const { can } = useAuth();
  const [type, setType] = useState<'countries' | 'areas' | 'localities' | 'landmarks'>('countries');
  const [items, setItems] = useState<Row[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ countryId: '', adminAreaId: '', name: '', kind: 'CITY' });

  const load = useCallback(() => {
    api.get<{ items: Row[] }>(`/v1/admin/geo/${type}?limit=50`).then((r) => {
      if (r.ok && r.data) setItems(r.data.items); else setErr(r.error ?? 'Failed');
    });
  }, [type]);
  useEffect(load, [load]);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ fontSize: 20, margin: 0 }}>Geographic data</h1>
        {can(GEOGRAPHY) ? <Btn kind="primary" onClick={() => setCreating(true)}>New locality</Btn> : null}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        {(['countries', 'areas', 'localities', 'landmarks'] as const).map((t) => (
          <Btn key={t} sm kind={type === t ? 'primary' : 'ghost'} onClick={() => setType(t)}>{t}</Btn>
        ))}
      </div>
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      <Card>
        {items.length === 0 ? <Empty>Nothing here.</Empty> : (
          <Table head={['Name', 'ISO2', 'Kind', 'Country', 'ID']}>
            {items.map((r) => (
              <tr key={r.id}>
                <Td><b>{r.name ?? '—'}</b></Td>
                <Td>{r.iso2 ?? '—'}</Td>
                <Td>{r.kind ?? '—'}</Td>
                <Td>{r.country?.name ?? '—'}</Td>
                <Td mono>{r.id.slice(0, 8)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={creating} onClose={() => setCreating(false)} title="Create locality">
        <form style={{ display: 'grid', gap: 10 }} onSubmit={async (e) => {
          e.preventDefault();
          const r = await api.post('/v1/admin/geo/localities', { ...form, adminAreaId: form.adminAreaId || undefined });
          if (!r.ok) setErr(r.error ?? 'Failed'); else { setCreating(false); setType('localities'); load(); }
        }}>
          <Input placeholder="Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input placeholder="Country ID (uuid)" required value={form.countryId} onChange={(e) => setForm({ ...form, countryId: e.target.value })} />
          <Input placeholder="Admin area ID (optional)" value={form.adminAreaId} onChange={(e) => setForm({ ...form, adminAreaId: e.target.value })} />
          <Btn kind="primary" type="submit">Create</Btn>
        </form>
      </Modal>
    </div>
  );
}
