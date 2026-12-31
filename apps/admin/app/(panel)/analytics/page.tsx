'use client';

import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { Card, Empty, Table, Td } from '../../../components/ui';

interface A {
  days: number;
  reportsPerDay: { date: string; count: number }[];
  signupsPerDay: { date: string; count: number }[];
  decisionsPerDay: { date: string; count: number }[];
  byCategory: { key: string; count: number }[];
}

function Bars({ series, color }: { series: { date: string; count: number }[]; color: string }) {
  const max = Math.max(1, ...series.map((s) => s.count));
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 90 }}>
      {series.map((s) => (
        <div key={s.date} title={`${s.date}: ${s.count}`} style={{
          flex: 1, background: color, borderRadius: 3,
          height: `${(s.count / max) * 100}%`, minHeight: 2,
        }} />
      ))}
      {series.length === 0 ? <Empty>No data in window.</Empty> : null}
    </div>
  );
}

export default function AnalyticsPage() {
  const [d, setD] = useState<A | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.get<A>('/v1/admin/analytics?days=14').then((r) => {
      if (r.ok && r.data) setD(r.data); else setErr(r.error ?? 'Failed');
    });
  }, []);
  if (err) return <p className="oi-text-secondary">{err}</p>;
  if (!d) return <span className="oi-spin" />;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Analytics — last {d.days} days</h1>
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
        <Card title="Reports / day"><Bars series={d.reportsPerDay} color="var(--oi-accent-primary)" /></Card>
        <Card title="Signups / day"><Bars series={d.signupsPerDay} color="var(--oi-success)" /></Card>
        <Card title="Verification decisions / day"><Bars series={d.decisionsPerDay} color="var(--oi-warning)" /></Card>
      </div>
      <Card title="Reports by category">
        <Table head={['Category', 'Reports']}>
          {d.byCategory.map((c) => <tr key={c.key}><Td>{c.key}</Td><Td>{c.count}</Td></tr>)}
        </Table>
      </Card>
    </div>
  );
}
