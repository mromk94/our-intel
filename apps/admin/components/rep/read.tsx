'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Btn, Card, Empty, Input, Notice, Select, Stat, Table, Td } from '../ui';

/* ---- shared bits ---- */

interface Ov {
  accounts: { total: number; onIntegrityHold: number; lifetimeEarned: number; availablePoints: number };
  contributions30d: { status: string; count: number }[];
  openFlags: { type: string; count: number }[];
  holds: { held: number; pointsHeld: number };
  violations: { state: string; count: number }[];
  openIntegrityAppeals: number;
  activeCampaigns: number;
  integrityLevels: { level: string; count: number }[];
  recentRuns: { category: string; period: string; scope: string; entriesWritten: number; computedAt: string }[];
}

const fdate = (s?: string | null) => (s ? new Date(s).toLocaleString() : '—');
const fmt = (s: string) => s.replace(/_/g, ' ').toLowerCase();

/* ---- Overview ---------------------------------------------------------- */

export function RepOverview() {
  const [d, setD] = useState<Ov | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.get<Ov>('/v1/admin/reputation/overview').then((r) => {
      if (r.ok && r.data) setD(r.data); else setErr(r.error ?? 'Failed');
    });
  }, []);
  if (err) return <Notice kind="error">{err}</Notice>;
  if (!d) return <Empty>Loading…</Empty>;
  const contrib = (s: string) => d.contributions30d.find((c) => c.status === s)?.count ?? 0;
  const level = (l: string) => d.integrityLevels.find((x) => x.level === l)?.count ?? 0;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Stat label="Reputation accounts" value={d.accounts.total} hint={`${d.accounts.lifetimeEarned} IP lifetime · ${d.accounts.availablePoints} available`} />
        <Stat label="On integrity hold" value={d.accounts.onIntegrityHold} hint={`${d.holds.held} holds · ${d.holds.pointsHeld} pts deferred`} />
        <Stat label="Evaluated · 30d" value={contrib('EVALUATED')} hint={`${contrib('RECORDED') + contrib('PENDING')} pending/recorded`} />
        <Stat label="Open flags" value={d.openFlags.reduce((n, f) => n + f.count, 0)} hint={`${d.openIntegrityAppeals} integrity appeals open`} />
        <Stat label="Violations" value={d.violations.reduce((n, v) => n + v.count, 0)} hint={d.violations.map((v) => `${v.count} ${fmt(v.state)}`).join(' · ') || 'none'} />
        <Stat label="Active campaigns" value={d.activeCampaigns} />
      </div>
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
        <Card title="Risk posture (latest assessment per member)">
          {d.integrityLevels.length === 0 ? <Empty>No assessments yet — run a scan.</Empty> : (
            <Table head={['Level', 'Members']}>
              {['CLEAR', 'REVIEW', 'WATCH', 'RESTRICTED'].map((l) => (
                <tr key={l}>
                  <Td><Badge tone={l === 'CLEAR' ? 'ok' : l === 'REVIEW' ? 'info' : l === 'WATCH' ? 'warn' : 'danger'}>{fmt(l)}</Badge></Td>
                  <Td>{level(l)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <Card title="Recent leaderboard computations">
          {d.recentRuns.length === 0 ? <Empty>No runs yet.</Empty> : (
            <Table head={['Board', 'Scope', 'Rows', 'Computed']}>
              {d.recentRuns.map((r, i) => (
                <tr key={i}>
                  <Td>{fmt(r.category)} · {fmt(r.period)}</Td>
                  <Td>{fmt(r.scope)}</Td>
                  <Td>{r.entriesWritten}</Td>
                  <Td>{fdate(r.computedAt)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </div>
  );
}

/* ---- Analytics ---------------------------------------------------------- */

interface Analytics {
  window: { days: number; from: string };
  pointsByType: { type: string; count: number; amount: number }[];
  contributionsByType: { type: string; count: number; awarded: number }[];
  rankDistribution: { key: string; name: string; members: number }[];
  flags30d: { type: string; count: number }[];
  violationsByKind: { kind: string; count: number }[];
}

export function RepAnalytics() {
  const [d, setD] = useState<Analytics | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.get<Analytics>('/v1/admin/reputation/analytics').then((r) => {
      if (r.ok && r.data) setD(r.data); else setErr(r.error ?? 'Failed');
    });
  }, []);
  if (err) return <Notice kind="error">{err}</Notice>;
  if (!d) return <Empty>Loading…</Empty>;
  const maxPts = Math.max(1, ...d.pointsByType.map((p) => Math.abs(p.amount)));
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <p className="oi-caption oi-text-secondary" style={{ margin: 0 }}>
        Last {d.window.days} days — aggregate ledger data, no sampled metrics.
      </p>
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
        <Card title="Point movement by type">
          {d.pointsByType.length === 0 ? <Empty>No point activity in the window.</Empty> : d.pointsByType.map((p) => (
            <div key={p.type} style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <span>{fmt(p.type)}</span>
                <span className="oi-text-secondary">{p.amount > 0 ? '+' : ''}{p.amount} pts · {p.count} entries</span>
              </div>
              <div style={{ height: 6, borderRadius: 3, background: 'var(--oi-bg-tertiary)', marginTop: 4 }}>
                <div style={{
                  height: 6, borderRadius: 3, width: `${Math.abs(p.amount) / maxPts * 100}%`,
                  background: p.amount < 0 ? 'var(--oi-danger)' : 'var(--oi-accent-primary)',
                }} />
              </div>
            </div>
          ))}
        </Card>
        <Card title="Contributions by type">
          {d.contributionsByType.length === 0 ? <Empty>No contributions in the window.</Empty> : (
            <Table head={['Type', 'Count', 'Awarded pts']}>
              {d.contributionsByType.map((c) => (
                <tr key={c.type}><Td>{fmt(c.type)}</Td><Td>{c.count}</Td><Td>{c.awarded}</Td></tr>
              ))}
            </Table>
          )}
        </Card>
        <Card title="Rank distribution (current holders)">
          <Table head={['Rank', 'Members']}>
            {d.rankDistribution.map((r) => (
              <tr key={r.key}><Td>{r.name}</Td><Td>{r.members}</Td></tr>
            ))}
          </Table>
        </Card>
        <Card title="Integrity — signals & violations">
          {d.flags30d.length === 0 && d.violationsByKind.length === 0 ? <Empty>Clean window.</Empty> : (
            <Table head={['Signal / kind', '30d / total']}>
              {d.flags30d.map((f) => (
                <tr key={f.type}><Td>{fmt(f.type)} <span className="oi-text-tertiary">(flag)</span></Td><Td>{f.count}</Td></tr>
              ))}
              {d.violationsByKind.map((v) => (
                <tr key={v.kind}><Td>{fmt(v.kind)} <span className="oi-text-tertiary">(violation)</span></Td><Td>{v.count}</Td></tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </div>
  );
}

/* ---- Point transactions -------------------------------------------------- */

interface Txn {
  id: string; amount: number; transactionType: string; description?: string | null;
  ruleVersion: string; reversalOfId?: string | null; createdAt: string;
  user: { handle: string };
}

export function RepTransactions() {
  const { can } = useAuth();
  const [rows, setRows] = useState<Txn[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [userId, setUserId] = useState('');
  const [type, setType] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [corr, setCorr] = useState({ userId: '', amount: '', reason: '' });

  const load = useCallback(() => {
    const qs = `?page=${page}&take=50${userId ? `&userId=${userId}` : ''}${type ? `&type=${type}` : ''}`;
    api.get<{ rows: Txn[]; total: number }>(`/v1/admin/reputation/transactions${qs}`).then((r) => {
      if (r.ok && r.data) { setRows(r.data.rows); setTotal(r.data.total); }
      else setErr(r.error ?? 'Failed');
    });
  }, [page, userId, type]);
  useEffect(load, [load]);

  const correct = async () => {
    const amount = parseInt(corr.amount, 10);
    if (!corr.userId || !Number.isFinite(amount) || corr.reason.trim().length < 10) {
      setErr('Correction needs a user id, an integer amount and a reason (10+ chars)');
      return;
    }
    const r = await api.post('/v1/admin/reputation/corrections', {
      userId: corr.userId, amount, reason: corr.reason,
    });
    if (!r.ok) setErr(r.error ?? 'Failed');
    else { setCorr({ userId: '', amount: '', reason: '' }); load(); }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err ? <Notice kind="error">{err}</Notice> : null}
      {can(['PLATFORM_ADMIN']) ? (
        <Card title="Ledger correction — compensating transaction (audited, PLATFORM-tier)">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Input placeholder="user id" value={corr.userId} style={{ width: 280 }}
              onChange={(e) => setCorr({ ...corr, userId: e.target.value })} />
            <Input placeholder="± points" value={corr.amount} style={{ width: 110 }}
              onChange={(e) => setCorr({ ...corr, amount: e.target.value })} />
            <Input placeholder="reason (required, audited)" value={corr.reason} style={{ flex: 1, minWidth: 220 }}
              onChange={(e) => setCorr({ ...corr, reason: e.target.value })} />
            <Btn kind="primary" onClick={correct}>Post correction</Btn>
          </div>
          <p className="oi-caption oi-text-tertiary" style={{ marginTop: 8 }}>
            Posts a signed ADMIN_CORRECTION ledger entry — the original history is never rewritten.
          </p>
        </Card>
      ) : null}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Input placeholder="filter user id" value={userId} style={{ width: 280 }}
          onChange={(e) => { setUserId(e.target.value); setPage(1); }} />
        <Select value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
          <option value="">all types</option>
          {['EARNED', 'REVERSAL', 'ADJUSTMENT', 'ADMIN_CORRECTION'].map((t) => (
            <option key={t} value={t}>{fmt(t)}</option>
          ))}
        </Select>
        <span className="oi-caption oi-text-secondary" style={{ alignSelf: 'center' }}>{total} entries</span>
      </div>
      <Card>
        <Table head={['When', 'Member', 'Type', 'Amount', 'Description', 'Reversal of']}>
          {rows.map((t) => (
            <tr key={t.id}>
              <Td>{fdate(t.createdAt)}</Td>
              <Td mono>{t.user.handle}</Td>
              <Td><Badge tone={t.amount < 0 ? 'danger' : t.transactionType === 'ADMIN_CORRECTION' ? 'warn' : 'ok'}>{fmt(t.transactionType)}</Badge></Td>
              <Td mono>{t.amount > 0 ? '+' : ''}{t.amount}</Td>
              <Td>{t.description ?? '—'}</Td>
              <Td mono>{t.reversalOfId ? t.reversalOfId.slice(0, 8) : '—'}</Td>
            </tr>
          ))}
          {rows.length === 0 ? <tr><Td>No transactions match.</Td></tr> : null}
        </Table>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <Btn sm disabled={page <= 1} onClick={() => setPage(page - 1)}>← Prev</Btn>
          <Btn sm disabled={page * 50 >= total} onClick={() => setPage(page + 1)}>Next →</Btn>
        </div>
      </Card>
    </div>
  );
}

/* ---- Audit history -------------------------------------------------------- */

interface AuditRow {
  id: string; action: string; targetType?: string | null; targetId?: string | null;
  metadata?: Record<string, unknown> | null; createdAt: string;
  actor?: { handle: string } | null;
}

export function RepAudit() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const qs = `?page=${page}&take=50${action ? `&action=${encodeURIComponent(action)}` : ''}`;
    api.get<{ rows: AuditRow[]; total: number }>(`/v1/admin/reputation/audit${qs}`).then((r) => {
      if (r.ok && r.data) { setRows(r.data.rows); setTotal(r.data.total); }
      else setErr(r.error ?? 'Failed');
    });
  }, [page, action]);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err ? <Notice kind="error">{err}</Notice> : null}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <Input placeholder="filter action (e.g. badge, correction, campaign)" value={action}
          style={{ width: 320 }} onChange={(e) => { setAction(e.target.value); setPage(1); }} />
        <span className="oi-caption oi-text-secondary">{total} audited operations</span>
      </div>
      <Card>
        <Table head={['When', 'Actor', 'Action', 'Target', 'Reason / change']}>
          {rows.map((a) => {
            const meta = a.metadata ?? {};
            const change = (meta.previous !== undefined || meta.next !== undefined)
              ? `${JSON.stringify(meta.previous)} → ${JSON.stringify(meta.next)}`
              : (meta.reason ?? meta.note ?? '') as string;
            return (
              <tr key={a.id}>
                <Td>{fdate(a.createdAt)}</Td>
                <Td mono>{a.actor?.handle ?? 'system'}</Td>
                <Td mono>{a.action}</Td>
                <Td mono>{a.targetType ?? ''}{a.targetId ? ` ${a.targetId.slice(0, 8)}` : ''}</Td>
                <Td style={{ maxWidth: 380, wordBreak: 'break-word' }}>{String(change).slice(0, 200) || '—'}</Td>
              </tr>
            );
          })}
          {rows.length === 0 ? <tr><Td>No audited operations match.</Td></tr> : null}
        </Table>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <Btn sm disabled={page <= 1} onClick={() => setPage(page - 1)}>← Prev</Btn>
          <Btn sm disabled={page * 50 >= total} onClick={() => setPage(page + 1)}>Next →</Btn>
        </div>
      </Card>
    </div>
  );
}
