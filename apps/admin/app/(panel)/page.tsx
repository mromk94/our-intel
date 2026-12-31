'use client';

import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { Card, Empty, Stat, Table, Td } from '../../components/ui';

interface Overview {
  users: number; suspendedUsers: number; reports: number; published24h: number;
  openModerationCases: number; pendingVerificationReviews: number;
  openIncidents: number; openAppeals: number;
  recentAudit: { id: string; action: string; createdAt: string; actor?: { handle: string } | null }[];
}

export default function OverviewPage() {
  const [d, setD] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.get<Overview>('/v1/admin/overview').then((r) => {
      if (r.ok && r.data) setD(r.data); else setErr(r.error ?? 'Failed');
    });
  }, []);
  if (err) return <p className="oi-text-secondary">{err}</p>;
  if (!d) return <span className="oi-spin" />;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Overview</h1>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Stat label="Users" value={d.users} hint={`${d.suspendedUsers} suspended`} />
        <Stat label="Reports" value={d.reports} hint={`${d.published24h} in 24h`} />
        <Stat label="Mod cases" value={d.openModerationCases} />
        <Stat label="Verif. reviews" value={d.pendingVerificationReviews} />
        <Stat label="Open incidents" value={d.openIncidents} />
        <Stat label="Open appeals" value={d.openAppeals} />
      </div>
      <Card title="Recent audit activity">
        {d.recentAudit.length === 0 ? <Empty>No audit entries yet.</Empty> : (
          <Table head={['When', 'Actor', 'Action']}>
            {d.recentAudit.map((a) => (
              <tr key={a.id}>
                <Td mono>{new Date(a.createdAt).toLocaleString()}</Td>
                <Td>{a.actor?.handle ?? '—'}</Td>
                <Td mono>{a.action}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
