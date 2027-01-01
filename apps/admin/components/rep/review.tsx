'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { TRUST_SAFETY, useAuth } from '../../lib/auth';
import { Badge, Btn, Card, Empty, Input, Modal, Notice, Select, Table, Td } from '../ui';

const fmt = (s?: string | null) => (s ?? '').replace(/_/g, ' ').toLowerCase();
const fdate = (s?: string | null) => (s ? new Date().toLocaleString() : '—');
const A = '/v1/admin/reputation';

const LV_TONE: Record<string, 'ok' | 'info' | 'warn' | 'danger'> = {
  CLEAR: 'ok', REVIEW: 'info', WATCH: 'warn', RESTRICTED: 'danger',
};

/* ---- Fraud & integrity review --------------------------------------------- */

interface Signal {
  id: string; userId: string; handle: string; flagType: string; status: string;
  details: unknown; createdAt: string; resolvedAt?: string | null; resolvedBy?: string | null;
  riskLevel: string; riskScore: number;
}
interface Hold {
  id: string; userId: string; points: number; reason: string; status: string;
  releaseAt?: string | null; createdAt: string;
  user: { handle: string }; decidedBy?: { handle: string } | null;
  contribution: { contributionType: string; createdAt: string };
}
interface Violation {
  id: string; kind: string; severity: string; state: string; pointsReversed: number;
  note?: string | null; confirmedAt: string;
  user: { handle: string }; confirmedBy: { handle: string };
  appeal?: { appealRef: string; status: string } | null;
}

export function RepIntegrity() {
  const { can } = useAuth();
  const cfg = can(TRUST_SAFETY);
  const [signals, setSignals] = useState<Signal[] | null>(null);
  const [holds, setHolds] = useState<Hold[] | null>(null);
  const [violations, setViolations] = useState<Violation[] | null>(null);
  const [sigStatus, setSigStatus] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [assessId, setAssessId] = useState('');
  const [assessment, setAssessment] = useState<Record<string, unknown>[] | null>(null);
  const [violation, setViolation] = useState<{ userId: string; kind: string; note: string; severity: string; contributionIds: string; flagIds: string[] } | null>(null);

  const load = useCallback(() => {
    api.get<Signal[]>(`${A}/integrity/signals${sigStatus ? `?status=${sigStatus}` : ''}`).then((r) => {
      if (r.ok && r.data) setSignals(r.data); else setErr(r.error ?? 'Failed');
    });
    api.get<Hold[]>(`${A}/integrity/holds`).then((r) => { if (r.ok && r.data) setHolds(r.data); });
    api.get<Violation[]>(`${A}/integrity/violations`).then((r) => { if (r.ok && r.data) setViolations(r.data); });
  }, [sigStatus]);
  useEffect(load, [load]);

  const scan = async () => {
    const r = await api.post<{ flagsCreated?: number }>(`${A}/integrity/scan`, {});
    if (!r.ok) setErr(r.error ?? 'Scan failed'); else load();
  };
  const holdAction = async (id: string, action: 'release' | 'deny') => {
    const reason = action === 'deny' ? window.prompt('Denial reason (audited)') ?? '' : '';
    if (action === 'deny' && reason.trim().length < 10) { setErr('Denial needs a reason (10+ chars)'); return; }
    const r = await api.post(`${A}/integrity/holds/${id}/${action}`, action === 'deny' ? { reason } : {});
    if (!r.ok) setErr(r.error ?? 'Failed'); else load();
  };
  const runAssess = async () => {
    const r = await api.get<Record<string, unknown>[]>(`${A}/integrity/assessments/${assessId}`);
    if (r.ok && r.data) setAssessment(r.data);
    else {
      const a = await api.post(`${A}/integrity/assess/${assessId}`, {});
      if (a.ok && a.data) setAssessment([a.data as never]); else setErr(r.error ?? a.error ?? 'Assess failed');
    }
  };
  const confirm = async () => {
    if (!violation) return;
    if (violation.note.trim().length < 10) { setErr('Violation note required (10+ chars, public-safe)'); return; }
    const r = await api.post(`${A}/integrity/violations`, {
      userId: violation.userId, kind: violation.kind, note: violation.note,
      severity: violation.severity,
      contributionIds: violation.contributionIds.split(',').map((s) => s.trim()).filter(Boolean),
      flagIds: violation.flagIds,
    });
    if (!r.ok) setErr(r.error ?? 'Failed'); else { setViolation(null); load(); }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err ? <Notice kind="error">{err}</Notice> : null}
      <p className="oi-caption oi-text-secondary" style={{ margin: 0 }}>
        Signals are advisory — a reviewer must confirm a violation before any consequence applies.
      </p>
      {cfg ? (
        <Card title="Detection + assessment">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Btn kind="primary" onClick={scan}>Run full detector scan</Btn>
            <Input placeholder="assess user id" value={assessId} style={{ width: 300 }}
              onChange={(e) => setAssessId(e.target.value)} />
            <Btn onClick={runAssess} disabled={!assessId}>Assess / history</Btn>
          </div>
          {assessment ? (
            <div style={{ marginTop: 10 }}>
              <Table head={['When', 'Level', 'Score', 'Provisional', 'Factors']}>
                {assessment.map((a: any, i: number) => (
                  <tr key={i}>
                    <Td>{fdate(a.computedAt)}</Td>
                    <Td><Badge tone={LV_TONE[a.level] ?? 'info'}>{fmt(a.level)}</Badge></Td>
                    <Td mono>{a.riskScore}</Td>
                    <Td>{a.provisional ? 'yes' : 'no'}</Td>
                    <Td style={{ maxWidth: 320, wordBreak: 'break-word', fontSize: 12 }}>
                      {JSON.stringify(a.factors).slice(0, 160)}
                    </Td>
                  </tr>
                ))}
              </Table>
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card title="Automated signals (advisory)"
        right={
          <Select value={sigStatus} onChange={(e) => setSigStatus(e.target.value)}>
            <option value="">open + under review</option>
            {['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED'].map((s) => <option key={s}>{s}</option>)}
          </Select>
        }>
        {!signals ? <Empty>Loading…</Empty> : (
          <Table head={['Member', 'Signal', 'Risk', 'Status', 'Flagged', '']}>
            {signals.map((s) => (
              <tr key={s.id}>
                <Td mono>{s.handle}</Td>
                <Td>{fmt(s.flagType)}</Td>
                <Td><Badge tone={LV_TONE[s.riskLevel] ?? 'info'}>{fmt(s.riskLevel)} {s.riskScore}</Badge></Td>
                <Td>{fmt(s.status)}</Td>
                <Td>{fdate(s.createdAt)}</Td>
                <Td>
                  {cfg && (s.status === 'OPEN' || s.status === 'UNDER_REVIEW') ? (
                    <Btn sm kind="danger" onClick={() => setViolation({
                      userId: s.userId, kind: s.flagType, note: '', severity: 'MEDIUM',
                      contributionIds: '', flagIds: [s.id],
                    })}>Confirm violation</Btn>
                  ) : null}
                </Td>
              </tr>
            ))}
            {signals.length === 0 ? <tr><Td>No signals in this state.</Td></tr> : null}
          </Table>
        )}
      </Card>

      <Card title="Deferred rewards (holds — auto-release at deadline)">
        {!holds ? <Empty>Loading…</Empty> : (
          <Table head={['Member', 'Event', 'Pts', 'Status', 'Release by', 'Decided', '']}>
            {holds.map((h) => (
              <tr key={h.id}>
                <Td mono>{h.user.handle}</Td>
                <Td>{fmt(h.contribution.contributionType)}</Td>
                <Td mono>{h.points}</Td>
                <Td><Badge tone={h.status === 'HELD' ? 'warn' : h.status === 'RELEASED' ? 'ok' : 'danger'}>{fmt(h.status)}</Badge></Td>
                <Td>{fdate(h.releaseAt)}</Td>
                <Td mono>{h.decidedBy?.handle ?? '—'}</Td>
                <Td>
                  {cfg && h.status === 'HELD' ? (
                    <span style={{ display: 'flex', gap: 6 }}>
                      <Btn sm onClick={() => holdAction(h.id, 'release')}>Release</Btn>
                      <Btn sm kind="danger" onClick={() => holdAction(h.id, 'deny')}>Deny</Btn>
                    </span>
                  ) : null}
                </Td>
              </tr>
            ))}
            {holds.length === 0 ? <tr><Td>No holds.</Td></tr> : null}
          </Table>
        )}
      </Card>

      <Card title="Confirmed violations — the permanent human-decision record">
        {!violations ? <Empty>Loading…</Empty> : (
          <Table head={['Member', 'Kind', 'Severity', 'Reversed', 'State', 'Appeal', 'Confirmed']}>
            {violations.map((v) => (
              <tr key={v.id}>
                <Td mono>{v.user.handle}</Td>
                <Td>{fmt(v.kind)}</Td>
                <Td>{fmt(v.severity)}</Td>
                <Td mono>{v.pointsReversed}</Td>
                <Td><Badge tone={v.state === 'CONFIRMED' || v.state === 'UPHELD' ? 'warn' : v.state === 'OVERTURNED' ? 'ok' : 'info'}>{fmt(v.state)}</Badge></Td>
                <Td mono>{v.appeal ? `${v.appeal.appealRef} · ${fmt(v.appeal.status)}` : '—'}</Td>
                <Td>{v.confirmedBy.handle} · {fdate(v.confirmedAt)}</Td>
              </tr>
            ))}
            {violations.length === 0 ? <tr><Td>No violations confirmed.</Td></tr> : null}
          </Table>
        )}
      </Card>

      <Modal open={!!violation} onClose={() => setViolation(null)} title="Confirm violation — applies compensating reversals">
        <div style={{ display: 'grid', gap: 10 }}>
          <Notice kind="info">
            The only path from signal to consequence. Reversal entries compensate the ledger;
            the member is notified and may appeal.
          </Notice>
          <label className="oi-caption oi-text-secondary">Kind</label>
          <Select value={violation?.kind ?? ''} onChange={(e) => setViolation(violation && { ...violation, kind: e.target.value })}>
            {['DUPLICATE_SUBMISSION', 'REPEATED_RELATIONSHIP', 'RECIPROCAL_VALIDATION', 'REVERSAL_PATTERN',
              'CAMPAIGN_ABUSE', 'ZERO_AWARD_VOLUME', 'ADMIN_ANOMALY', 'RATE_SPIKE', 'SOURCE_CAP_TRIP', 'OTHER']
              .map((k) => <option key={k}>{k}</option>)}
          </Select>
          <label className="oi-caption oi-text-secondary">Severity</label>
          <Select value={violation?.severity ?? 'MEDIUM'} onChange={(e) => setViolation(violation && { ...violation, severity: e.target.value })}>
            {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((s) => <option key={s}>{s}</option>)}
          </Select>
          <label className="oi-caption oi-text-secondary">Contribution ids to reverse (comma-separated)</label>
          <Input value={violation?.contributionIds ?? ''}
            onChange={(e) => setViolation(violation && { ...violation, contributionIds: e.target.value })} />
          <label className="oi-caption oi-text-secondary">Public-safe note (required — shown to the member)</label>
          <Input value={violation?.note ?? ''}
            onChange={(e) => setViolation(violation && { ...violation, note: e.target.value })} />
          <Btn kind="danger" onClick={confirm}>Confirm violation</Btn>
        </div>
      </Modal>
    </div>
  );
}

/* ---- Reputation appeals ------------------------------------------------------ */

interface IntAppeal {
  id: string; appealRef: string; body: string; status: string; createdAt: string;
  decisionNote?: string | null;
  user: { handle: string };
  integrityViolation?: { kind: string; severity: string; pointsReversed: number; state: string } | null;
}

export function RepAppeals() {
  const { can } = useAuth();
  const cfg = can(TRUST_SAFETY);
  const [items, setItems] = useState<IntAppeal[] | null>(null);
  const [status, setStatus] = useState('OPEN');
  const [sel, setSel] = useState<IntAppeal | null>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    api.get<IntAppeal[]>(`${A}/integrity/appeals?status=${status}`).then((r) => {
      if (r.ok && r.data) setItems(r.data); else setErr(r.error ?? 'Failed');
    });
  }, [status]);
  useEffect(load, [load]);

  const decide = async (outcome: string) => {
    if (!sel) return;
    const r = await api.post(`${A}/integrity/appeals/${sel.id}/decide`, { outcome, note });
    if (!r.ok) setErr(r.error ?? 'Failed'); else { setSel(null); setNote(''); load(); }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err ? <Notice kind="error">{err}</Notice> : null}
      <p className="oi-caption oi-text-secondary" style={{ margin: 0 }}>
        Appeals against integrity violations — OVERTURNED restores reversed points via a compensating entry.
      </p>
      <div style={{ display: 'flex', gap: 8 }}>
        {['OPEN', 'UPHELD', 'OVERTURNED', 'MODIFIED'].map((s) => (
          <Btn key={s} sm kind={status === s ? 'primary' : 'ghost'} onClick={() => setStatus(s)}>{fmt(s)}</Btn>
        ))}
      </div>
      <Card>
        {!items ? <Empty>Loading…</Empty> : (
          <Table head={['Ref', 'Member', 'Violation', 'Reversed', 'Status', 'Filed', '']}>
            {items.map((a) => (
              <tr key={a.id}>
                <Td mono>{a.appealRef}</Td>
                <Td mono>{a.user.handle}</Td>
                <Td>{a.integrityViolation ? fmt(a.integrityViolation.kind) : '—'}</Td>
                <Td mono>{a.integrityViolation?.pointsReversed ?? '—'}</Td>
                <Td><Badge tone={a.status === 'OPEN' ? 'warn' : a.status === 'OVERTURNED' ? 'ok' : 'info'}>{fmt(a.status)}</Badge></Td>
                <Td>{fdate(a.createdAt)}</Td>
                <Td>{cfg && a.status === 'OPEN' ? <Btn sm onClick={() => setSel(a)}>Decide</Btn> : null}</Td>
              </tr>
            ))}
            {items.length === 0 ? <tr><Td>No appeals in this state.</Td></tr> : null}
          </Table>
        )}
      </Card>
      <Modal open={!!sel} onClose={() => setSel(null)} title={`Appeal ${sel?.appealRef ?? ''}`}>
        <div style={{ display: 'grid', gap: 10 }}>
          <p style={{ fontSize: 13, margin: 0 }}>{sel?.body}</p>
          <label className="oi-caption oi-text-secondary">Decision note (audited)</label>
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn kind="primary" onClick={() => decide('OVERTURNED')}>Overturn — restore points</Btn>
            <Btn kind="secondary" onClick={() => decide('MODIFIED')}>Modify</Btn>
            <Btn kind="danger" onClick={() => decide('UPHELD')}>Uphold</Btn>
          </div>
        </div>
      </Modal>
    </div>
  );
}
