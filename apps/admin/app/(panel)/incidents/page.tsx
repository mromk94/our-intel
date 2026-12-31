'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { MODERATION, useAuth } from '../../../lib/auth';
import { Badge, Btn, Card, Empty, Input, Modal, Select, Table, Td } from '../../../components/ui';

interface Incident {
  id: string; title: string; summary?: string | null; status: string; createdAt: string;
  country?: { name: string; iso2: string } | null;
  _count?: { reports: number };
}

const STATUSES = ['UNKNOWN', 'DEVELOPING', 'ACTIVE', 'RESOLVED', 'CLOSED'];

export default function IncidentsPage() {
  const { can } = useAuth();
  const [items, setItems] = useState<Incident[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ title: '', summary: '', countryId: '' });

  const load = useCallback(() => {
    api.get<{ items: Incident[] }>('/v1/incidents?limit=50').then((r) => {
      if (r.ok && r.data) setItems(r.data.items); else setErr(r.error ?? 'Failed');
    });
  }, []);
  useEffect(load, [load]);

  const setStatus = async (id: string, status: string) => {
    const r = await api.patch(`/v1/incidents/${id}/status`, { status });
    if (!r.ok) setErr(r.error ?? 'Failed'); else load();
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ fontSize: 20, margin: 0 }}>Incidents</h1>
        {can(MODERATION) ? <Btn kind="primary" onClick={() => setCreating(true)}>New incident</Btn> : null}
      </div>
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      <Card>
        {items.length === 0 ? <Empty>No incidents.</Empty> : (
          <Table head={['Title', 'Country', 'Status', 'Opened', 'Actions']}>
            {items.map((i) => (
              <tr key={i.id}>
                <Td><b>{i.title}</b><div className="oi-caption oi-text-tertiary">{i.summary ?? ''}</div></Td>
                <Td>{i.country?.name ?? '—'}</Td>
                <Td><Badge tone={i.status === 'ACTIVE' ? 'danger' : i.status === 'RESOLVED' || i.status === 'CLOSED' ? 'ok' : 'warn'}>{i.status}</Badge></Td>
                <Td mono>{new Date(i.createdAt).toLocaleDateString()}</Td>
                <Td>
                  {can(MODERATION) ? (
                    <Select value={i.status} onChange={(e) => setStatus(i.id, e.target.value)} style={{ width: 130 }}>
                      {STATUSES.map((s) => <option key={s}>{s}</option>)}
                    </Select>
                  ) : null}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={creating} onClose={() => setCreating(false)} title="Open incident">
        <form style={{ display: 'grid', gap: 10 }} onSubmit={async (e) => {
          e.preventDefault();
          const r = await api.post('/v1/incidents', form);
          if (!r.ok) setErr(r.error ?? 'Failed'); else { setCreating(false); load(); }
        }}>
          <Input placeholder="Title" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <Input placeholder="Summary" value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} />
          <Input placeholder="Country ID (uuid)" required value={form.countryId} onChange={(e) => setForm({ ...form, countryId: e.target.value })} />
          <Btn kind="primary" type="submit">Create</Btn>
        </form>
      </Modal>
    </div>
  );
}
