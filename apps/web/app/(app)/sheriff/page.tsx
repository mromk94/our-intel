'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, EmptyState, Input, Modal, Select, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../lib/api';
import { ScreenStub } from '../../../components/screen-stub';

interface Mine {
  isSheriff: boolean;
  permissions: string[];
  commissions: {
    id: string; level: string; status: string; isCaretaker: boolean;
    countryId: string; adminAreaId: string | null; localityId: string | null;
    termStartAt: string; termEndsAt: string; electionId: string | null;
    commissionRef: string | null; certificationRef: string | null;
  }[];
}

interface QueueItem {
  case: {
    id: string; targetType: string; targetId: string; reason: string;
    status: string; priority: number; createdAt: string;
    reporter?: { handle: string } | null;
  };
  commission: { id: string; level: string; isCaretaker: boolean };
  primaryCommissionId: string | null;
  conflict: boolean;
}

interface LedgerEntry {
  id: string; caseId: string; commissionId: string;
  createdAt: string; reversedAt: string | null;
  action?: { kind: string; reason: string | null; createdAt: string } | null;
}

interface Stats {
  totalActions: number; reversedActions: number; reversalRate: number;
  byKind: Record<string, number>;
}

const KINDS = [
  { value: 'NOTE', label: 'Note — record context on the case' },
  { value: 'WARNING', label: 'Warning — formal notice to the member' },
  { value: 'ESCALATION', label: 'Escalation — hand up to staff' },
  { value: 'CONTENT_REMOVAL', label: 'Content removal' },
  { value: 'VISIBILITY_RESTRICTION', label: 'Visibility restriction' },
  { value: 'ACCOUNT_RESTRICTION', label: 'Account restriction' },
];

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const fmtD = (iso: string) => new Date(iso).toLocaleDateString();

/**
 * The sheriff console — where a commissioned member exercises the office.
 * Every action is jurisdiction-checked, policy-gated, and lands in a public
 * oversight ledger; the member's own record and reversal rate are visible.
 */
export default function SheriffConsolePage() {
  const { toast } = useToast();
  const [mine, setMine] = useState<Mine | null>(null);
  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [actOn, setActOn] = useState<QueueItem | null>(null);
  const [form, setForm] = useState({ kind: 'NOTE', reason: '' });
  const [resign, setResign] = useState<Mine['commissions'][number] | null>(null);
  const [resignReason, setResignReason] = useState('');

  useEffect(() => setSignedIn(!!getToken()), []);

  const load = useCallback(() => {
    void api.get<Mine>('/v1/governance/sheriff/mine').then((r) => {
      if (!r.ok || !r.data) { setMine({ isSheriff: false, permissions: [], commissions: [] }); return; }
      setMine(r.data);
      if (!r.data.isSheriff) return;
      void api.get<{ items: QueueItem[] }>('/v1/governance/sheriff/queue').then((q) => {
        if (q.ok && q.data) setQueue(q.data.items);
      });
      void api.get<LedgerEntry[]>('/v1/governance/sheriff/actions/mine').then((l) => {
        if (l.ok && Array.isArray(l.data)) setLedger(l.data);
      });
      if (r.data.commissions[0]) {
        void api.get<Stats>(`/v1/governance/sheriff/commissions/${r.data.commissions[0].id}/accountability`).then((s) => {
          if (s.ok && s.data) setStats(s.data);
        });
      }
    });
  }, []);
  useEffect(load, [load]);

  const doAct = async () => {
    if (!actOn) return;
    const r = await api.post(`/v1/governance/sheriff/cases/${actOn.case.id}/act`, {
      kind: form.kind, reason: form.reason || undefined,
    });
    if (!r.ok) return toast(r.error ?? 'Action refused', 'error');
    toast('Action recorded — it is in the public oversight ledger', 'success');
    setActOn(null); setForm({ kind: 'NOTE', reason: '' });
    setQueue(null); setLedger(null); load();
  };

  const doResign = async () => {
    if (!resign) return;
    const r = await api.post(`/v1/governance/sheriff/commissions/${resign.id}/resign`, { reason: resignReason || undefined });
    if (!r.ok) return toast(r.error ?? 'Resignation failed', 'error');
    toast('Commission resigned — electoral administration has been notified', 'success');
    setResign(null); setResignReason('');
    setQueue(null); setLedger(null); setMine(null); load();
  };

  if (!signedIn) {
    return (
      <ScreenStub title="Sheriff console" purpose="Commissioned community moderation.">
        <EmptyState title="Sign in required" body="The sheriff console is only available to elected commission holders." />
      </ScreenStub>
    );
  }

  return (
    <ScreenStub
      title="Sheriff console"
      purpose="Your commission, your scoped case queue, and your public record."
    >
      {!mine ? <p className="oi-meta">Loading your commission…</p> : !mine.isSheriff ? (
        <EmptyState
          title="No active commission"
          body="Sheriffs are elected by their community — watch the elections page for the next contest in your jurisdiction."
        />
      ) : (
        <div style={{ display: 'grid', gap: 'var(--oi-space-5)' }}>
          {/* ---- commission ---- */}
          <section className="oi-card" style={{ display: 'grid', gap: 8 }}>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>YOUR COMMISSION</div>
            {mine.commissions.map((c) => (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span className="oi-badge">{c.level}</span>
                {c.isCaretaker ? (
                  <span className="oi-badge" style={{ color: 'var(--oi-warn, #d9a441)', borderColor: 'currentColor' }}>caretaker</span>
                ) : null}
                {c.commissionRef ? <span className="oi-meta" style={{ fontFamily: 'monospace' }}>{c.commissionRef}</span> : null}
                <span className="oi-meta">term {fmtD(c.termStartAt)} → {fmtD(c.termEndsAt)}</span>
                <Button size="sm" variant="ghost" style={{ marginLeft: 'auto' }} onClick={() => { setResign(c); setResignReason(''); }}>
                  Resign
                </Button>
              </div>
            ))}
            {stats ? (
              <div className="oi-meta" style={{ borderTop: '1px solid var(--oi-border-subtle)', paddingTop: 8 }}>
                Public record: {stats.totalActions} action{stats.totalActions === 1 ? '' : 's'} ·
                {' '}{stats.reversedActions} reversed ({Math.round(stats.reversalRate * 100)}%)
              </div>
            ) : null}
          </section>

          {/* ---- queue ---- */}
          <section className="oi-card">
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 8 }}>
              CASE QUEUE — ROUTED TO YOUR JURISDICTION
            </div>
            {!queue ? <p className="oi-meta">Loading…</p> : queue.length === 0 ? (
              <EmptyState title="Queue clear" body="No open cases in your jurisdiction right now." />
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {queue.map((q) => (
                  <div key={q.case.id} style={{
                    display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                    padding: '10px 12px', borderRadius: 'var(--oi-radius-md)',
                    border: '1px solid var(--oi-border-subtle)',
                  }}>
                    <span className="oi-badge">{q.case.reason}</span>
                    <span className="oi-meta">
                      {q.case.targetType.toLowerCase()} · filed by @{q.case.reporter?.handle ?? 'system'} · {fmt(q.case.createdAt)}
                    </span>
                    {q.conflict ? <span className="oi-badge" style={{ color: 'var(--oi-warn, #d9a441)', borderColor: 'currentColor' }}>you filed this — cannot act</span> : null}
                    {q.commission.id !== q.primaryCommissionId ? <span className="oi-meta">escalation</span> : null}
                    <span style={{ marginLeft: 'auto' }}>
                      <Button size="sm" variant="secondary" disabled={q.conflict} onClick={() => { setActOn(q); setForm({ kind: 'NOTE', reason: '' }); }}>
                        Act
                      </Button>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* ---- ledger ---- */}
          <section className="oi-card">
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 8 }}>
              YOUR ACTIONS — PUBLIC LEDGER
            </div>
            {!ledger ? <p className="oi-meta">Loading…</p> : ledger.length === 0 ? (
              <EmptyState title="No actions yet" body="Actions you take on routed cases appear here — publicly inspectable." />
            ) : (
              <div style={{ display: 'grid', gap: 6 }}>
                {ledger.map((a) => (
                  <div key={a.id} style={{ display: 'flex', gap: 10, alignItems: 'baseline', fontSize: 13 }}>
                    <span className="oi-meta" style={{ minWidth: 130 }}>{fmt(a.createdAt)}</span>
                    <span style={{ fontWeight: 600 }}>{a.action?.kind ?? '—'}</span>
                    <span className="oi-meta" style={{ flex: 1 }}>{a.action?.reason ?? ''}</span>
                    {a.reversedAt ? <span className="oi-badge" style={{ color: 'var(--oi-warn, #d9a441)', borderColor: 'currentColor' }}>reversed</span> : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ---- act ---- */}
      <Modal
        open={!!actOn} onClose={() => setActOn(null)} title={`Act on ${actOn?.case.targetType.toLowerCase() ?? ''} case`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setActOn(null)}>Cancel</Button>
            <Button onClick={() => void doAct()}>Record action</Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <Select
            value={form.kind}
            onChange={(e) => setForm({ ...form, kind: e.target.value })}
            options={(actOn?.commission.isCaretaker ? KINDS.filter((k) => k.value !== 'ACCOUNT_RESTRICTION') : KINDS)
              .map((k) => ({ value: k.value, label: k.label }))}
          />
          <textarea
            className="oi-input" placeholder="Reason — shown in the public ledger"
            style={{ minHeight: 80, resize: 'vertical' }}
            value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })}
          />
          <p className="oi-meta">
            Your commission, jurisdiction, and the action are permanently recorded and
            can be reversed by oversight. Staff and fellow sheriffs are beyond your reach.
            {actOn?.commission.isCaretaker ? ' Caretaker commissions cannot issue account restrictions.' : ''}
          </p>
        </div>
      </Modal>

      {/* ---- resign ---- */}
      <Modal
        open={!!resign} onClose={() => setResign(null)} title="Resign your commission"
        footer={
          <>
            <Button variant="ghost" onClick={() => setResign(null)}>Cancel</Button>
            <Button variant="secondary" onClick={() => void doResign()}>Resign</Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <p className="oi-meta">
            Resignation is immediate and starts the succession workflow — electoral
            administration is notified to schedule a replacement election.
          </p>
          <Input
            placeholder="Reason (optional)"
            value={resignReason} onChange={(e) => setResignReason(e.target.value)}
          />
        </div>
      </Modal>
    </ScreenStub>
  );
}
