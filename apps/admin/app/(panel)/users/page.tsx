'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { MODERATION, PLATFORM, useAuth, type StaffRole } from '../../../lib/auth';
import { Badge, Btn, Card, Empty, Input, Modal, Select, Table, Td } from '../../../components/ui';

interface U {
  id: string; handle: string; email: string; role: StaffRole; status: string;
  createdAt: string;
  profile?: { displayName?: string | null } | null;
  _count?: { reports: number; sessions: number };
  restrictions?: { kind: string; reason?: string | null }[];
}

const ROLES: StaffRole[] = ['USER', 'ANALYST', 'SUPPORT_AGENT', 'VERIFICATION_REVIEWER', 'MODERATOR', 'GEO_ADMIN', 'TRUST_SAFETY_LEAD', 'ELECTORAL_ADMIN', 'PLATFORM_ADMIN', 'SUPER_ADMIN'];
const RESTRICTIONS = ['POST_INTEL', 'COMMENT', 'REACT', 'MESSAGE', 'ALL_WRITE'];

export default function UsersPage() {
  const { can } = useAuth();
  const [items, setItems] = useState<U[]>([]);
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [detail, setDetail] = useState<U | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [restriction, setRestriction] = useState('POST_INTEL');
  const [reason, setReason] = useState('');

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (role) params.set('role', role);
    api.get<{ items: U[] }>(`/v1/admin/users?${params}`).then((r) => {
      if (r.ok && r.data) setItems(r.data.items); else setErr(r.error ?? 'Failed');
    });
  }, [q, role]);
  useEffect(load, [load]);

  const act = async (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    const r = await fn();
    if (!r.ok) setErr(r.error ?? 'Action failed');
    else { setErr(null); setDetail(null); load(); }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Users</h1>
      <div style={{ display: 'flex', gap: 8 }}>
        <Input placeholder="Search handle / email / name" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 280 }} />
        <Select value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option>
          {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
        </Select>
      </div>
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      <Card>
        {items.length === 0 ? <Empty>No users.</Empty> : (
          <Table head={['Handle', 'Role', 'Status', 'Reports', 'Restrictions', 'Actions']}>
            {items.map((u) => (
              <tr key={u.id}>
                <Td><b>@{u.handle}</b><div className="oi-caption oi-text-tertiary">{u.profile?.displayName ?? u.email}</div></Td>
                <Td><Badge tone={u.role === 'SUPER_ADMIN' ? 'danger' : u.role !== 'USER' ? 'info' : undefined}>{u.role}</Badge></Td>
                <Td><Badge tone={u.status === 'ACTIVE' ? 'ok' : 'warn'}>{u.status}</Badge></Td>
                <Td>{u._count?.reports ?? '—'}</Td>
                <Td>{u.restrictions?.length ? u.restrictions.map((r) => r.kind).join(', ') : '—'}</Td>
                <Td><Btn sm onClick={() => setDetail(u)}>Manage</Btn></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal open={!!detail} onClose={() => setDetail(null)} title={`@${detail?.handle}`}>
        {detail ? (
          <div style={{ display: 'grid', gap: 12 }}>
            <div className="oi-text-secondary" style={{ fontSize: 13 }}>{detail.email} · joined {new Date(detail.createdAt).toLocaleDateString()}</div>
            {can(MODERATION) ? (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Btn sm kind={detail.status === 'SUSPENDED' ? 'primary' : 'danger'}
                  onClick={() => act(() => api.patch(`/v1/admin/users/${detail.id}/status`, { status: detail.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED' }))}>
                  {detail.status === 'SUSPENDED' ? 'Reactivate' : 'Suspend'}
                </Btn>
                <Select value={restriction} onChange={(e) => setRestriction(e.target.value)} style={{ width: 150 }}>
                  {RESTRICTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </Select>
                <Input placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} style={{ flex: 1, minWidth: 140 }} />
                <Btn sm onClick={() => act(() => api.post(`/v1/admin/users/${detail.id}/restrictions`, { kind: restriction, reason }))}>Restrict</Btn>
              </div>
            ) : null}
            {can(PLATFORM) ? (
              <div>
                <label className="oi-caption oi-text-tertiary">Role (hierarchical grant)</label>
                <Select value={detail.role} onChange={(e) => act(() => api.patch(`/v1/admin/users/${detail.id}/role`, { role: e.target.value }))}>
                  {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                </Select>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
