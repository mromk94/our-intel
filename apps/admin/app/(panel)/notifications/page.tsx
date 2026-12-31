'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { PLATFORM, useAuth } from '../../../lib/auth';
import { Btn, Card, Input, Stat } from '../../../components/ui';

interface Stats {
  outboxPending: number;
  outboxOldestPendingAt?: string | null;
  deliveries: Record<string, number>;
  sockets: Record<string, number>;
}

export default function NotificationsPage() {
  const { can } = useAuth();
  const [d, setD] = useState<Stats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState({ title: '', body: '' });

  const load = useCallback(() => {
    api.get<Stats>('/v1/notifications/queue/stats').then((r) => {
      if (r.ok && r.data) setD(r.data); else setErr(r.error ?? 'Failed');
    });
  }, []);
  useEffect(load, [load]);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Notifications</h1>
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      {d ? (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Stat label="Outbox pending" value={d.outboxPending} hint={d.outboxOldestPendingAt ? `oldest ${new Date(d.outboxOldestPendingAt).toLocaleTimeString()}` : 'drained'} />
          {Object.entries(d.deliveries).map(([k, v]) => <Stat key={k} label={`deliv. ${k}`} value={v} />)}
          {Object.entries(d.sockets).map(([k, v]) => <Stat key={k} label={`/${k}`} value={v} hint="live sockets" />)}
        </div>
      ) : <span className="oi-spin" />}
      {can(PLATFORM) ? (
        <Card title="Broadcast — SYSTEM notification to every active user">
          <form style={{ display: 'grid', gap: 10 }} onSubmit={async (e) => {
            e.preventDefault(); setMsg(null); setErr(null);
            const r = await api.post<{ recipients: number }>('/v1/admin/notifications/broadcast', form);
            if (r.ok) { setMsg(`Sent to ${r.data?.recipients} users`); setForm({ title: '', body: '' }); }
            else setErr(r.error ?? 'Failed');
          }}>
            <Input placeholder="Title" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            <Input placeholder="Body (optional)" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <Btn kind="primary" type="submit">Broadcast</Btn>
              {msg ? <span style={{ fontSize: 13, color: 'var(--oi-success)' }}>{msg}</span> : null}
            </div>
          </form>
        </Card>
      ) : null}
    </div>
  );
}
