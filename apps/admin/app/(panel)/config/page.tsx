'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { PLATFORM, useAuth } from '../../../lib/auth';
import { Btn, Card, Empty, Input, Table, Td } from '../../../components/ui';

export default function ConfigPage() {
  const { can } = useAuth();
  const [cfg, setCfg] = useState<Record<string, unknown> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState({ key: '', value: '' });

  const load = useCallback(() => {
    api.get<Record<string, unknown>>('/v1/admin/config').then((r) => {
      if (r.ok && r.data) setCfg(r.data); else setErr(r.error ?? 'Failed');
    });
  }, []);
  useEffect(load, [load]);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Configuration</h1>
      {!can(PLATFORM) ? <p className="oi-caption oi-text-tertiary">Read-only — edits require PLATFORM_ADMIN. All changes are audited.</p> : null}
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      {msg ? <p style={{ color: 'var(--oi-success)', fontSize: 13 }}>{msg}</p> : null}
      <Card title="Current values">
        {!cfg ? <span className="oi-spin" /> : Object.keys(cfg).length === 0 ? <Empty>No config keys set.</Empty> : (
          <Table head={['Key', 'Value']}>
            {Object.entries(cfg).map(([k, v]) => (
              <tr key={k}><Td mono>{k}</Td><Td mono>{JSON.stringify(v)}</Td></tr>
            ))}
          </Table>
        )}
      </Card>
      {can(PLATFORM) ? (
        <Card title="Set key (JSON value)">
          <form style={{ display: 'flex', gap: 10 }} onSubmit={async (e) => {
            e.preventDefault(); setErr(null); setMsg(null);
            let value: unknown = form.value;
            try { value = JSON.parse(form.value); } catch { /* keep as string */ }
            const r = await api.patch(`/v1/admin/config/${encodeURIComponent(form.key)}`, { value });
            if (r.ok) { setMsg(`Saved ${form.key}`); setForm({ key: '', value: '' }); load(); }
            else setErr(r.error ?? 'Failed');
          }}>
            <Input placeholder="key.name" required value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} style={{ width: 220 }} />
            <Input placeholder='{"enabled":true}' required value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} style={{ flex: 1 }} />
            <Btn kind="primary" type="submit">Save</Btn>
          </form>
        </Card>
      ) : null}
    </div>
  );
}
