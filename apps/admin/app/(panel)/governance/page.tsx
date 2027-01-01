'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { ELECTORAL, PLATFORM, useAuth } from '../../../lib/auth';
import { Badge, Btn, Card, Empty, Input, Modal, Select, Table, Td } from '../../../components/ui';

interface Election {
  id: string; level: string; status: string; seats: number;
  kind: string;
  name: string | null; description: string | null;
  country: string | null; countryIso: string | null;
  adminArea: string | null; locality: string | null;
  nominationsOpenAt: string; nominationsCloseAt: string;
  votingOpenAt: string; votingCloseAt: string;
  certifiedAt: string | null; cancelledReason: string | null;
  resultRef: string | null;
  votingMethod: string; minParticipation: number; tieBreak: string;
  termDays: number | null; challengeWindowHours: number;
  voterRules: { minAccountAgeDays?: number; allowCreatorVote?: boolean } | null;
  candidateRules: { minAccountAgeDays?: number } | null;
  publishedAt: string | null; createdAt: string;
}

interface Candidacy {
  id: string; status: string; statement: string | null;
  ballots: number | null;
  user: { handle: string; profile: { displayName: string | null } | null };
}

interface Challenge {
  id: string; status: string; kind: string; body: string; evidence: string | null; createdAt: string;
  challenger?: { handle: string } | null;
  election?: { id: string; level: string; status: string } | null;
}

interface VerificationReport {
  ok: boolean;
  checks: { key: string; ok: boolean; detail: string }[];
}

interface Commission {
  id: string; level: string; status: string; isCaretaker: boolean;
  termStartAt: string; termEndsAt: string; createdAt: string;
  countryId: string; adminAreaId: string | null; localityId: string | null;
  commissionRef: string | null; certificationRef: string | null;
  user?: { handle: string; profile: { displayName: string | null } | null };
  election?: { id: string; certifiedAt: string | null } | null;
}

interface SheriffAction {
  id: string; caseId: string; commissionId: string;
  createdAt: string; reversedAt: string | null;
  action?: { kind: string; reason: string | null; createdAt: string } | null;
  commission?: { id: string; level: string; user?: { handle: string } | null } | null;
}

interface Complaint {
  id: string; complaintRef: string; category: string; status: string;
  description: string; evidence: string | null; createdAt: string;
  accusedResponse: string | null; decisionNote: string | null;
  complainant?: { handle: string } | null;
  reviewer?: { handle: string } | null;
  commission?: {
    commissionRef: string | null; status: string; level: string;
    user?: { handle: string } | null;
  } | null;
}

interface Petition {
  id: string; petitionRef: string; level: string; status: string; reason: string;
  threshold: number; signatureCount: number;
  opensAt: string; closesAt: string; qualifiedAt: string | null;
  commission?: { commissionRef: string | null; level: string; user?: { handle: string } | null } | null;
  election?: { id: string; status: string } | null;
}

interface OverrideRow {
  id: string; overrideRef: string; action: string; reason: string; policyRef: string;
  previousState: { status?: string; resultRef?: string | null; commissions?: { id: string; status: string }[] };
  newState: { status?: string; revokedCommissionIds?: string[] };
  createdAt: string;
  admin: { handle: string };
  election?: { id: string; name: string | null; level: string; status: string; kind: string; resultRef: string | null } | null;
}

interface AuditEntry {
  id: string; action: string; targetType: string | null; targetId: string | null;
  metadata: Record<string, unknown> | null; createdAt: string;
  actor: { handle: string } | null;
}

interface StaffUser {
  id: string; handle: string; role: string; status: string;
  profile?: { displayName: string | null } | null;
}

const TONE: Record<string, 'ok' | 'warn' | 'danger' | 'info'> = {
  SCHEDULED: 'info', NOMINATIONS: 'warn', VOTING: 'warn', TALLYING: 'warn',
  CHALLENGED: 'danger', CERTIFIED: 'ok', CANCELLED: 'danger', OVERRIDDEN: 'danger',
  OPEN: 'warn', UPHELD: 'danger', REJECTED: 'ok',
  ACTIVE: 'ok', SUSPENDED: 'warn', REVOKED: 'danger', EXPIRED: 'info', RESIGNED: 'info',
  ACCEPTED: 'ok', NOMINATED: 'info', WITHDRAWN: 'warn', DISQUALIFIED: 'danger',
  FILED: 'warn', UNDER_REVIEW: 'info', AWAITING_RESPONSE: 'info',
  SUBSTANTIATED: 'danger', DISMISSED: 'ok', ESCALATED: 'danger',
  COLLECTING: 'warn', QUALIFIED: 'info', LAPSED: 'info', COMPLETED: 'ok',
  RECALL: 'danger', REGULAR: 'info',
};

const E_STATUS = ['', 'SCHEDULED', 'NOMINATIONS', 'VOTING', 'TALLYING', 'CHALLENGED', 'CERTIFIED', 'CANCELLED', 'OVERRIDDEN'];
const C_STATUS = ['', 'ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED', 'RESIGNED'];
const K_STATUS = ['', 'FILED', 'UNDER_REVIEW', 'AWAITING_RESPONSE', 'SUBSTANTIATED', 'DISMISSED', 'ESCALATED'];

const fmt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString() : '—');
const fmtD = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString() : '—');
const node = (e: { country: string | null; adminArea: string | null; locality: string | null }) =>
  e.locality ?? e.adminArea ?? e.country ?? '—';
const toIso = (local: string) => (local ? new Date(local).toISOString() : undefined);

const textarea: React.CSSProperties = {
  width: '100%', minHeight: 90, fontFamily: 'inherit', fontSize: 13,
  padding: '8px 10px', borderRadius: 'var(--oi-radius-md)',
  border: '1px solid var(--oi-border-default)', background: 'var(--oi-bg-input)', color: 'inherit',
};
const grid2: React.CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 };

/**
 * Electoral administration — the ELECTORAL-tier surface. Elections (design,
 * publish, amend, certify, cancel), candidacy decisions, challenge queue,
 * commission registry (appoint / suspend / revoke / caretaker), and the
 * sheriff oversight ledger. The API enforces per-operation permissions and
 * the second-reviewer rule — this panel only exposes them.
 */
export default function GovernancePage() {
  const { can } = useAuth();
  const allowed = can(ELECTORAL);
  const platform = can(PLATFORM);

  const [elections, setElections] = useState<Election[] | null>(null);
  const [eStatus, setEStatus] = useState('');
  const [challenges, setChallenges] = useState<Challenge[] | null>(null);
  const [chStatus, setChStatus] = useState('OPEN');
  const [commissions, setCommissions] = useState<Commission[] | null>(null);
  const [cStatus, setCStatus] = useState('ACTIVE');
  const [ledger, setLedger] = useState<SheriffAction[] | null>(null);
  const [complaints, setComplaints] = useState<Complaint[] | null>(null);
  const [kStatus, setKStatus] = useState('FILED');
  const [complaintT, setComplaintT] = useState<Complaint | null>(null);
  const [decideK, setDecideK] = useState<Complaint | null>(null);
  const [decideKForm, setDecideKForm] = useState({ outcome: 'SUBSTANTIATED', note: '' });
  const [reviewT, setReviewT] = useState<Commission | null>(null);
  const [reviewForm, setReviewForm] = useState({ outcome: 'REINSTATED', note: '' });
  const [cands, setCands] = useState<Record<string, Candidacy[]>>({});
  const [expanded, setExpanded] = useState<string | null>(null);

  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const fail = (e?: string) => setErr(e ?? 'Request failed');

  // ---- modals ----
  const [schedOpen, setSchedOpen] = useState(false);
  const [sched, setSched] = useState({
    name: '', description: '', level: 'COUNTRY', countryId: '', adminAreaId: '', localityId: '',
    seats: '1', nominationsOpenAt: '', nominationsCloseAt: '', votingOpenAt: '', votingCloseAt: '',
    votingMethod: 'PLURALITY', minParticipation: '0', tieBreak: 'EARLIEST_CANDIDACY',
    termDays: '', challengeWindowHours: '48', voterMinAge: '', candidateMinAge: '',
  });
  const [amend, setAmend] = useState<Election | null>(null);
  const [amendForm, setAmendForm] = useState({ name: '', description: '', minParticipation: '', termDays: '', challengeWindowHours: '', tieBreak: '' });
  const [certify, setCertify] = useState<Election | null>(null);
  const [reviewer, setReviewer] = useState('');
  const [verify, setVerify] = useState<{ e: Election; report: VerificationReport | null } | null>(null);
  const [cancelT, setCancelT] = useState<Election | null>(null);
  const [reason, setReason] = useState('');
  const [dq, setDq] = useState<Candidacy | null>(null);
  const [decide, setDecide] = useState<Challenge | null>(null);
  const [decideForm, setDecideForm] = useState({ upheld: false, note: '', reviewerId: '' });
  const [statusT, setStatusT] = useState<{ c: Commission; to: 'SUSPENDED' | 'REVOKED' } | null>(null);
  const [appointOpen, setAppointOpen] = useState(false);
  const [appoint, setAppoint] = useState({ userId: '', level: 'COUNTRY', countryId: '', adminAreaId: '', localityId: '', termDays: '' });
  const [caretakerOpen, setCaretakerOpen] = useState(false);
  const [caretaker, setCaretaker] = useState({ userId: '', level: 'COUNTRY', countryId: '', adminAreaId: '', localityId: '', justification: '', termDays: '' });
  const [reverseT, setReverseT] = useState<SheriffAction | null>(null);
  const [petitions, setPetitions] = useState<Petition[] | null>(null);
  const [pStatus, setPStatus] = useState('');
  const [overrides, setOverrides] = useState<OverrideRow[] | null>(null);
  const [overrideT, setOverrideT] = useState<Election | null>(null);
  const [overrideForm, setOverrideForm] = useState({ reason: '', policyRef: '' });
  const [audit, setAudit] = useState<AuditEntry[] | null>(null);
  const [auditAction, setAuditAction] = useState('');
  const [electoralAdmins, setElectoralAdmins] = useState<StaffUser[] | null>(null);
  const [eaTarget, setEaTarget] = useState<{ user: StaffUser; op: 'revoke' | 'suspend' | 'activate' } | null>(null);
  const [eaAppoint, setEaAppoint] = useState('');

  const loadElections = useCallback(() => {
    api.get<{ items: Election[] }>(`/v1/governance/elections${eStatus ? `?status=${eStatus}` : ''}`).then((r) => {
      if (r.ok && r.data) setElections(r.data.items); else fail(r.error);
    });
  }, [eStatus]);
  const loadChallenges = useCallback(() => {
    api.get<Challenge[]>(`/v1/governance/admin/challenges${chStatus ? `?status=${chStatus}` : ''}`).then((r) => {
      if (r.ok && Array.isArray(r.data)) setChallenges(r.data); else setChallenges([]);
    });
  }, [chStatus]);
  const loadCommissions = useCallback(() => {
    api.get<{ items: Commission[] }>(`/v1/governance/admin/commissions${cStatus ? `?status=${cStatus}` : ''}`).then((r) => {
      if (r.ok && r.data) setCommissions(r.data.items); else setCommissions([]);
    });
  }, [cStatus]);
  const loadLedger = useCallback(() => {
    api.get<SheriffAction[]>('/v1/governance/sheriff/actions?take=50').then((r) => {
      if (r.ok && Array.isArray(r.data)) setLedger(r.data); else setLedger([]);
    });
  }, []);
  const loadComplaints = useCallback(() => {
    api.get<Complaint[]>(`/v1/governance/admin/complaints${kStatus ? `?status=${kStatus}` : ''}`).then((r) => {
      if (r.ok && Array.isArray(r.data)) setComplaints(r.data); else setComplaints([]);
    });
  }, [kStatus]);
  const loadPetitions = useCallback(() => {
    if (!allowed) return;
    api.get<{ items: Petition[] }>(`/v1/governance/admin/petitions${pStatus ? `?status=${pStatus}` : ''}`).then((r) => {
      if (r.ok && r.data) setPetitions(r.data.items); else setPetitions([]);
    });
  }, [allowed, pStatus]);
  const loadOverrides = useCallback(() => {
    if (!allowed) return;
    api.get<OverrideRow[]>('/v1/governance/admin/overrides').then((r) => {
      if (r.ok && Array.isArray(r.data)) setOverrides(r.data); else setOverrides([]);
    });
  }, [allowed]);
  const loadAudit = useCallback(() => {
    if (!allowed) return;
    api.get<{ items: AuditEntry[] }>(`/v1/governance/admin/audit?take=60${auditAction ? `&action=${encodeURIComponent(auditAction)}` : ''}`).then((r) => {
      if (r.ok && r.data) setAudit(r.data.items); else setAudit([]);
    });
  }, [allowed, auditAction]);
  const loadElectoralAdmins = useCallback(() => {
    if (!platform) return;
    api.get<{ items: StaffUser[] }>('/v1/admin/users?role=ELECTORAL_ADMIN&take=50').then((r) => {
      if (r.ok && r.data) setElectoralAdmins(r.data.items); else setElectoralAdmins([]);
    });
  }, [platform]);

  useEffect(loadElections, [loadElections]);
  useEffect(loadChallenges, [loadChallenges]);
  useEffect(loadCommissions, [loadCommissions]);
  useEffect(loadLedger, [loadLedger]);
  useEffect(loadComplaints, [loadComplaints]);
  useEffect(loadPetitions, [loadPetitions]);
  useEffect(loadOverrides, [loadOverrides]);
  useEffect(loadAudit, [loadAudit]);
  useEffect(loadElectoralAdmins, [loadElectoralAdmins]);

  const loadCands = async (e: Election) => {
    if (expanded === e.id) { setExpanded(null); return; }
    setExpanded(e.id);
    if (cands[e.id]) return;
    const r = await api.get<{ candidacies: Candidacy[] }>(`/v1/governance/elections/${e.id}`);
    if (r.ok && r.data) setCands((p) => ({ ...p, [e.id]: r.data!.candidacies }));
  };

  // ---- mutations ----
  const schedule = async () => {
    setErr(null);
    const r = await api.post('/v1/governance/admin/elections', {
      name: sched.name || undefined, description: sched.description || undefined,
      level: sched.level, countryId: sched.countryId,
      adminAreaId: sched.adminAreaId || undefined, localityId: sched.localityId || undefined,
      seats: Number(sched.seats) || 1,
      nominationsOpenAt: toIso(sched.nominationsOpenAt), nominationsCloseAt: toIso(sched.nominationsCloseAt),
      votingOpenAt: toIso(sched.votingOpenAt), votingCloseAt: toIso(sched.votingCloseAt),
      votingMethod: sched.votingMethod, tieBreak: sched.tieBreak,
      minParticipation: Number(sched.minParticipation) || 0,
      termDays: sched.termDays ? Number(sched.termDays) : undefined,
      challengeWindowHours: Number(sched.challengeWindowHours) || 48,
      voterRules: sched.voterMinAge ? { minAccountAgeDays: Number(sched.voterMinAge) } : undefined,
      candidateRules: sched.candidateMinAge ? { minAccountAgeDays: Number(sched.candidateMinAge) } : undefined,
    });
    if (!r.ok) return fail(r.error);
    setSchedOpen(false); setMsg('Election draft created — publish it to open the phase sweep'); loadElections();
  };

  const publishElection = async (e: Election) => {
    const r = await api.post(`/v1/governance/admin/elections/${e.id}/publish`, {});
    if (!r.ok) return fail(r.error);
    setMsg(`Published ${e.name ?? 'election'}`); loadElections();
  };

  const saveAmend = async () => {
    if (!amend) return;
    const r = await api.patch(`/v1/governance/admin/elections/${amend.id}`, {
      name: amendForm.name || undefined, description: amendForm.description || undefined,
      minParticipation: amendForm.minParticipation ? Number(amendForm.minParticipation) : undefined,
      termDays: amendForm.termDays ? Number(amendForm.termDays) : undefined,
      challengeWindowHours: amendForm.challengeWindowHours ? Number(amendForm.challengeWindowHours) : undefined,
      tieBreak: amendForm.tieBreak || undefined,
    });
    if (!r.ok) return fail(r.error);
    setAmend(null); setMsg('Election amended — changes are audited and announced'); loadElections();
  };

  const doCertify = async () => {
    if (!certify) return;
    const r = await api.post(`/v1/governance/admin/elections/${certify.id}/certify`, { reviewerId: reviewer || undefined });
    if (!r.ok) return fail(r.error);
    setCertify(null); setReviewer(''); setMsg('Certified — commissions minted'); loadElections(); loadCommissions();
  };

  const runVerify = async (e: Election) => {
    setVerify({ e, report: null });
    const r = await api.get<VerificationReport>(`/v1/governance/admin/elections/${e.id}/verification`);
    if (!r.ok) { setVerify(null); return fail(r.error); }
    setVerify({ e, report: r.data ?? null });
  };

  const doCancel = async () => {
    if (!cancelT) return;
    const r = await api.post(`/v1/governance/admin/elections/${cancelT.id}/cancel`, { reason, reviewerId: reviewer || undefined });
    if (!r.ok) return fail(r.error);
    setCancelT(null); setReason(''); setReviewer(''); setMsg('Election cancelled'); loadElections();
  };

  const doDisqualify = async () => {
    if (!dq || !expanded) return;
    const r = await api.post(`/v1/governance/admin/candidacies/${dq.id}/disqualify`, { reason });
    if (!r.ok) return fail(r.error);
    setDq(null); setReason(''); setMsg('Candidacy disqualified');
    const r2 = await api.get<{ candidacies: Candidacy[] }>(`/v1/governance/elections/${expanded}`);
    if (r2.ok && r2.data) setCands((p) => ({ ...p, [expanded]: r2.data!.candidacies }));
  };

  const doDecide = async () => {
    if (!decide) return;
    const r = await api.post(`/v1/governance/admin/challenges/${decide.id}/decide`, {
      upheld: decideForm.upheld, note: decideForm.note || undefined, reviewerId: decideForm.reviewerId || undefined,
    });
    if (!r.ok) return fail(r.error);
    setDecide(null); setMsg(`Challenge ${decideForm.upheld ? 'upheld — election cancelled' : 'rejected'}`);
    loadChallenges(); loadElections();
  };

  const doSetStatus = async () => {
    if (!statusT) return;
    const path = statusT.to === 'SUSPENDED' ? 'suspend' : 'revoke';
    const r = await api.post(`/v1/governance/admin/commissions/${statusT.c.id}/${path}`, { reason, reviewerId: reviewer || undefined });
    if (!r.ok) return fail(r.error);
    setStatusT(null); setReason(''); setReviewer(''); setMsg(`Commission ${statusT.to.toLowerCase()}`); loadCommissions();
  };

  const doAppoint = async (ct: boolean) => {
    const body = ct ? caretaker : appoint;
    const r = await api.post(`/v1/governance/admin/commissions${ct ? '/caretaker' : ''}`, {
      userId: body.userId, level: body.level, countryId: body.countryId,
      adminAreaId: body.adminAreaId || undefined, localityId: body.localityId || undefined,
      termDays: body.termDays ? Number(body.termDays) : undefined,
      ...(ct ? { justification: caretaker.justification } : {}),
    });
    if (!r.ok) return fail(r.error);
    setAppointOpen(false); setCaretakerOpen(false);
    setMsg(ct ? 'Caretaker appointed — publicly flagged, capped term' : 'Commission appointed');
    loadCommissions();
  };

  const doReverse = async () => {
    if (!reverseT) return;
    const r = await api.post(`/v1/governance/sheriff/actions/${reverseT.id}/reverse`, { reason });
    if (!r.ok) return fail(r.error);
    setReverseT(null); setReason(''); setMsg('Action reversed — case reopened, holder notified'); loadLedger();
  };

  const claimComplaint = async (c: Complaint) => {
    const r = await api.post(`/v1/governance/admin/complaints/${c.id}/claim`, {});
    if (!r.ok) return fail(r.error);
    setMsg(`${c.complaintRef} claimed for review`); loadComplaints();
  };

  const requestResponse = async (c: Complaint) => {
    const r = await api.post(`/v1/governance/admin/complaints/${c.id}/request-response`, {});
    if (!r.ok) return fail(r.error);
    setMsg(`Response channel opened — the accused has been notified`); loadComplaints();
  };

  const doDecideK = async () => {
    if (!decideK) return;
    const r = await api.post(`/v1/governance/admin/complaints/${decideK.id}/decide`, {
      outcome: decideKForm.outcome, note: decideKForm.note,
    });
    if (!r.ok) return fail(r.error);
    setDecideK(null); setDecideKForm({ outcome: 'SUBSTANTIATED', note: '' });
    setMsg(`Complaint ${decideKForm.outcome.toLowerCase()}`); loadComplaints(); loadCommissions();
  };

  const doReviewSuspension = async () => {
    if (!reviewT) return;
    const r = await api.post(`/v1/governance/admin/commissions/${reviewT.id}/review-suspension`, {
      outcome: reviewForm.outcome, note: reviewForm.note || undefined,
    });
    if (!r.ok) return fail(r.error);
    setReviewT(null); setReviewForm({ outcome: 'REINSTATED', note: '' });
    setMsg(`Suspension ${reviewForm.outcome === 'REINSTATED' ? 'lifted — commission reinstated' : 'upheld'}`);
    loadCommissions();
  };

  const doOverride = async () => {
    if (!overrideT) return;
    const r = await api.post(`/v1/governance/admin/elections/${overrideT.id}/override`, {
      reason: overrideForm.reason, policyRef: overrideForm.policyRef,
    });
    if (!r.ok) return fail(r.error);
    const ref = (r.data as { overrideRef?: string })?.overrideRef;
    setOverrideT(null); setOverrideForm({ reason: '', policyRef: '' });
    setMsg(`Election voided — override ${ref ?? ''} recorded; minted commissions revoked`);
    loadElections(); loadOverrides(); loadCommissions(); loadAudit();
  };

  const doElectoralAdmin = async () => {
    if (!eaTarget) return;
    const u = eaTarget.user;
    const r = eaTarget.op === 'revoke'
      ? await api.patch(`/v1/admin/users/${u.id}/role`, { role: 'USER' })
      : await api.patch(`/v1/admin/users/${u.id}/status`, { status: eaTarget.op === 'suspend' ? 'SUSPENDED' : 'ACTIVE' });
    if (!r.ok) return fail(r.error);
    setEaTarget(null); loadElectoralAdmins();
    setMsg(eaTarget.op === 'revoke' ? `@${u.handle}'s electoral authority revoked` : `@${u.handle} ${eaTarget.op === 'suspend' ? 'suspended' : 'reinstated'}`);
  };

  const doAppointElectoral = async () => {
    const id = eaAppoint.trim();
    if (!id) return;
    const r = await api.patch(`/v1/admin/users/${id}/role`, { role: 'ELECTORAL_ADMIN' });
    if (!r.ok) return fail(r.error);
    setEaAppoint(''); loadElectoralAdmins();
    setMsg('Electoral administrator appointed');
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Electoral Command — Community Governance</h1>
      {!allowed ? <p className="oi-caption oi-text-tertiary">Read-only — electoral administration requires the ELECTORAL role set.</p> : null}
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      {msg ? <p style={{ color: 'var(--oi-success)', fontSize: 13 }}>{msg}</p> : null}

      {/* ============================== elections ============================== */}
      <Card
        title="Elections"
        right={allowed ? <Btn sm kind="primary" onClick={() => setSchedOpen(true)}>New election</Btn> : undefined}
      >
        <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
          {E_STATUS.map((s) => (
            <Btn key={s || 'all'} sm kind={eStatus === s ? 'primary' : 'ghost'} onClick={() => setEStatus(s)}>{s || 'All'}</Btn>
          ))}
        </div>
        {!elections ? <span className="oi-spin" /> : elections.length === 0 ? <Empty>No elections in this state.</Empty> : (
          <Table head={['Name', 'Kind', 'Level', 'Jurisdiction', 'Status', 'Seats', 'Published', 'Voting closes', 'Actions']}>
            {elections.map((e) => (
              <Fragment key={e.id}>
                <tr>
                  <Td>{e.name ?? <span className="oi-text-tertiary">untitled</span>}
                    {e.resultRef ? <div className="oi-text-tertiary" style={{ fontSize: 10 }}>{e.resultRef}</div> : null}</Td>
                  <Td><Badge tone={TONE[e.kind] ?? 'info'}>{e.kind}</Badge></Td>
                  <Td><Badge tone="info">{e.level}</Badge></Td>
                  <Td>{node(e)}</Td>
                  <Td><Badge tone={TONE[e.status]}>{e.status}</Badge></Td>
                  <Td mono>{e.seats}</Td>
                  <Td mono>{e.publishedAt ? fmtD(e.publishedAt) : 'draft'}</Td>
                  <Td mono>{fmtD(e.votingCloseAt)}</Td>
                  <Td>
                    {allowed ? (
                      <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <Btn sm kind="ghost" onClick={() => void loadCands(e)}>{expanded === e.id ? 'Hide' : 'Detail'}</Btn>
                        {e.status === 'SCHEDULED' && !e.publishedAt ? <Btn sm kind="primary" onClick={() => void publishElection(e)}>Publish</Btn> : null}
                        {e.status === 'SCHEDULED' ? <Btn sm onClick={() => {
                          setAmend(e);
                          setAmendForm({
                            name: e.name ?? '', description: e.description ?? '',
                            minParticipation: String(e.minParticipation), termDays: e.termDays ? String(e.termDays) : '',
                            challengeWindowHours: String(e.challengeWindowHours), tieBreak: e.tieBreak,
                          });
                        }}>Amend</Btn> : null}
                        {['VOTING', 'NOMINATIONS'].includes(e.status) ? (
                          <Btn sm kind="ghost" onClick={() => void runVerify(e)}>Monitor</Btn>
                        ) : null}
                        {e.status === 'TALLYING' ? (
                          <>
                            <Btn sm kind="ghost" onClick={() => void runVerify(e)}>Verify</Btn>
                            <Btn sm kind="primary" onClick={() => { setCertify(e); setReviewer(''); }}>Certify</Btn>
                          </>
                        ) : null}
                        {!['CERTIFIED', 'CANCELLED', 'OVERRIDDEN'].includes(e.status) ? (
                          <Btn sm kind="ghost" onClick={() => { setCancelT(e); setReason(''); setReviewer(''); }}>Cancel</Btn>
                        ) : null}
                        {platform && !['CANCELLED', 'OVERRIDDEN'].includes(e.status) ? (
                          <Btn sm kind="danger" onClick={() => { setOverrideT(e); setOverrideForm({ reason: '', policyRef: '' }); }}>Override</Btn>
                        ) : null}
                      </span>
                    ) : null}
                  </Td>
                </tr>
                {expanded === e.id ? (
                  <tr>
                    <td colSpan={9} style={{ padding: '8px 12px', background: 'var(--oi-bg-secondary)' }}>
                      <div className="oi-caption oi-text-secondary" style={{ marginBottom: 8 }}>
                        Nominations {fmt(e.nominationsOpenAt)} → {fmt(e.nominationsCloseAt)} ·
                        Voting {fmt(e.votingOpenAt)} → {fmt(e.votingCloseAt)} ·
                        {' '}{e.votingMethod} · quorum {e.minParticipation} · term {e.termDays ?? 'global'}d
                        {e.voterRules || e.candidateRules ? (
                          <span> · voter rules {JSON.stringify(e.voterRules)} · candidate rules {JSON.stringify(e.candidateRules)}</span>
                        ) : null}
                      </div>
                      {(cands[e.id] ?? []).length === 0 ? <Empty>{e.kind === 'RECALL' ? 'Recall election — the confidential RECALL/RETAIN ballot has no candidacies.' : 'No candidacies.'}</Empty> : (
                        <Table head={['Candidate', 'Status', 'Ballots', 'Statement', 'Actions']}>
                          {(cands[e.id] ?? []).map((c) => (
                            <tr key={c.id}>
                              <Td>@{c.user.handle}</Td>
                              <Td><Badge tone={TONE[c.status]}>{c.status}</Badge></Td>
                              <Td mono>{c.ballots ?? '—'}</Td>
                              <Td style={{ maxWidth: 260 }}>{c.statement ?? '—'}</Td>
                              <Td>{allowed && ['NOMINATED', 'ACCEPTED'].includes(c.status) ? (
                                <Btn sm kind="ghost" onClick={() => { setDq(c); setReason(''); }}>Disqualify</Btn>
                              ) : null}</Td>
                            </tr>
                          ))}
                        </Table>
                      )}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </Table>
        )}
      </Card>

      {/* ============================== challenges ============================== */}
      <Card title="Election challenges">
        <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
          {['OPEN', 'UPHELD', 'REJECTED', ''].map((s) => (
            <Btn key={s || 'all'} sm kind={chStatus === s ? 'primary' : 'ghost'} onClick={() => setChStatus(s)}>{s || 'All'}</Btn>
          ))}
        </div>
        {!challenges ? <span className="oi-spin" /> : challenges.length === 0 ? <Empty>No challenges in this state.</Empty> : (
          <Table head={['Election', 'Level', 'Grounds', 'Challenger', 'Filed', 'Status', 'Actions']}>
            {challenges.map((c) => (
              <tr key={c.id}>
                <Td mono>{c.election?.id?.slice(0, 8) ?? '—'}</Td>
                <Td>{c.election?.level ?? '—'}</Td>
                <Td><Badge tone="info">{c.kind?.replaceAll('_', ' ') ?? '—'}</Badge>{c.evidence ? <div className="oi-text-tertiary" style={{ fontSize: 11, maxWidth: 220 }}>{c.evidence}</div> : null}</Td>
                <Td>@{c.challenger?.handle ?? '—'}</Td>
                <Td mono>{fmt(c.createdAt)}</Td>
                <Td><Badge tone={TONE[c.status]}>{c.status}</Badge></Td>
                <Td>{allowed && c.status === 'OPEN' ? (
                  <Btn sm onClick={() => { setDecide(c); setDecideForm({ upheld: false, note: '', reviewerId: '' }); }}>Decide</Btn>
                ) : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {/* ============================== commissions ============================== */}
      <Card
        title="Commission registry"
        right={allowed ? (
          <span style={{ display: 'flex', gap: 6 }}>
            <Btn sm onClick={() => setAppointOpen(true)}>Appoint</Btn>
            {platform ? <Btn sm kind="ghost" onClick={() => setCaretakerOpen(true)}>Caretaker</Btn> : null}
          </span>
        ) : undefined}
      >
        <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
          {C_STATUS.map((s) => (
            <Btn key={s || 'all'} sm kind={cStatus === s ? 'primary' : 'ghost'} onClick={() => setCStatus(s)}>{s || 'All'}</Btn>
          ))}
        </div>
        {!commissions ? <span className="oi-spin" /> : commissions.length === 0 ? <Empty>No commissions in this state.</Empty> : (
          <Table head={['Holder', 'Level', 'Node', 'Status', 'Ref', 'Term ends', 'Source', 'Actions']}>
            {commissions.map((c) => (
              <tr key={c.id}>
                <Td>
                  @{c.user?.handle ?? '—'}
                  {c.isCaretaker ? <Badge tone="warn">caretaker</Badge> : null}
                </Td>
                <Td><Badge tone="info">{c.level}</Badge></Td>
                <Td mono style={{ fontSize: 11 }}>{c.localityId ?? c.adminAreaId ?? c.countryId.slice(0, 8)}</Td>
                <Td><Badge tone={TONE[c.status]}>{c.status}</Badge></Td>
                <Td mono style={{ fontSize: 11 }}>{c.commissionRef ?? '—'}{c.certificationRef ? <div style={{ fontSize: 10, color: 'var(--oi-text-tertiary, #888)' }}>{c.certificationRef}</div> : null}</Td>
                <Td mono>{fmtD(c.termEndsAt)}</Td>
                <Td mono>{c.election ? `election ${c.election.id.slice(0, 8)}` : 'direct'}</Td>
                <Td>{allowed && c.status === 'ACTIVE' ? (
                  <span style={{ display: 'flex', gap: 6 }}>
                    <Btn sm onClick={() => { setStatusT({ c, to: 'SUSPENDED' }); setReason(''); setReviewer(''); }}>Suspend</Btn>
                    <Btn sm kind="ghost" onClick={() => { setStatusT({ c, to: 'REVOKED' }); setReason(''); setReviewer(''); }}>Revoke</Btn>
                  </span>
                ) : c.status === 'SUSPENDED' && allowed ? (
                  <span style={{ display: 'flex', gap: 6 }}>
                    <Btn sm onClick={() => { setReviewT(c); setReviewForm({ outcome: 'REINSTATED', note: '' }); }}>Review</Btn>
                    <Btn sm kind="ghost" onClick={() => { setStatusT({ c, to: 'REVOKED' }); setReason(''); setReviewer(''); }}>Revoke</Btn>
                  </span>
                ) : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {/* ============================== sheriff complaints ============================== */}
      <Card title="Sheriff complaints — independent review">
        <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
          {K_STATUS.map((s) => (
            <Btn key={s || 'all'} sm kind={kStatus === s ? 'primary' : 'ghost'} onClick={() => setKStatus(s)}>{s || 'All'}</Btn>
          ))}
        </div>
        {!complaints ? <span className="oi-spin" /> : complaints.length === 0 ? <Empty>No complaints in this state.</Empty> : (
          <Table head={['Ref', 'Accused', 'Commission', 'Category', 'Filed', 'Reviewer', 'Status', 'Actions']}>
            {complaints.map((c) => (
              <tr key={c.id}>
                <Td mono style={{ fontSize: 11 }}>{c.complaintRef}</Td>
                <Td>@{c.commission?.user?.handle ?? '—'}</Td>
                <Td><Badge tone="info">{c.commission?.level ?? '—'}</Badge>
                  <div className="oi-text-tertiary" style={{ fontSize: 10 }}>{c.commission?.commissionRef ?? ''}</div></Td>
                <Td><Badge tone="info">{c.category.replaceAll('_', ' ')}</Badge></Td>
                <Td mono>{fmtD(c.createdAt)}</Td>
                <Td>@{c.reviewer?.handle ?? '—'}</Td>
                <Td><Badge tone={TONE[c.status]}>{c.status}</Badge></Td>
                <Td>
                  <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <Btn sm kind="ghost" onClick={() => setComplaintT(c)}>File</Btn>
                    {allowed && c.status === 'FILED' && !c.reviewer ? (
                      <Btn sm onClick={() => void claimComplaint(c)}>Claim</Btn>
                    ) : null}
                    {allowed && c.status === 'UNDER_REVIEW' && !c.accusedResponse ? (
                      <Btn sm kind="ghost" onClick={() => void requestResponse(c)}>Request response</Btn>
                    ) : null}
                    {allowed && ['UNDER_REVIEW', 'AWAITING_RESPONSE'].includes(c.status) ? (
                      <Btn sm kind="primary" onClick={() => { setDecideK(c); setDecideKForm({ outcome: 'SUBSTANTIATED', note: '' }); }}>Decide</Btn>
                    ) : null}
                  </span>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {/* ============================== sheriff oversight ============================== */}
      <Card title="Sheriff action ledger — oversight">
        {!ledger ? <span className="oi-spin" /> : ledger.length === 0 ? <Empty>No sheriff actions yet.</Empty> : (
          <Table head={['When', 'Sheriff', 'Commission', 'Kind', 'Case', 'Reversed', 'Actions']}>
            {ledger.map((a) => (
              <tr key={a.id}>
                <Td mono>{fmt(a.createdAt)}</Td>
                <Td>@{a.commission?.user?.handle ?? '—'}</Td>
                <Td><Badge tone="info">{a.commission?.level ?? '—'}</Badge></Td>
                <Td>{a.action?.kind ?? '—'}</Td>
                <Td mono>{a.caseId.slice(0, 8)}</Td>
                <Td>{a.reversedAt ? <Badge tone="warn">reversed</Badge> : '—'}</Td>
                <Td>{allowed && !a.reversedAt ? (
                  <Btn sm kind="ghost" onClick={() => { setReverseT(a); setReason(''); }}>Reverse</Btn>
                ) : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {/* ============================== recall petitions ============================== */}
      {allowed ? (
      <Card title="Recall petitions — community signature drives">
        <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
          {['', 'COLLECTING', 'QUALIFIED', 'COMPLETED', 'LAPSED'].map((s) => (
            <Btn key={s || 'all'} sm kind={pStatus === s ? 'primary' : 'ghost'} onClick={() => setPStatus(s)}>{s || 'All'}</Btn>
          ))}
        </div>
        {!petitions ? <span className="oi-spin" /> : petitions.length === 0 ? <Empty>No recall petitions.</Empty> : (
          <Table head={['Ref', 'Sheriff', 'Commission', 'Signatures', 'Closes', 'Status', 'Election']}>
            {petitions.map((p) => (
              <tr key={p.id}>
                <Td mono style={{ fontSize: 11 }}>{p.petitionRef}</Td>
                <Td>@{p.commission?.user?.handle ?? '—'}</Td>
                <Td><Badge tone="info">{p.level}</Badge>
                  <div className="oi-text-tertiary" style={{ fontSize: 10 }}>{p.commission?.commissionRef ?? ''}</div></Td>
                <Td mono>{p.signatureCount} / {p.threshold}</Td>
                <Td mono>{fmtD(p.closesAt)}</Td>
                <Td><Badge tone={TONE[p.status]}>{p.status}</Badge></Td>
                <Td mono style={{ fontSize: 11 }}>{p.election ? `${p.election.id.slice(0, 8)} (${p.election.status})` : '—'}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      ) : null}

      {/* ============================== overrides ============================== */}
      {allowed ? (
      <Card title="Election overrides — exceptional interventions">
        <p className="oi-caption oi-text-tertiary" style={{ marginTop: 0 }}>
          Global-admin voids. Each row is the complete intervention record: initiating
          administrator, reason, charter policy reference, and previous/new state.
          The election&rsquo;s own history is never rewritten.
        </p>
        {!overrides ? <span className="oi-spin" /> : overrides.length === 0 ? <Empty>No overrides on record.</Empty> : (
          <Table head={['Ref', 'Election', 'Admin', 'Policy', 'Change', 'Reason', 'When']}>
            {overrides.map((o) => (
              <tr key={o.id}>
                <Td mono style={{ fontSize: 11 }}>{o.overrideRef}</Td>
                <Td>
                  {o.election?.name ?? <span className="oi-text-tertiary">{o.election?.id?.slice(0, 8) ?? '—'}</span>}
                  <div className="oi-text-tertiary" style={{ fontSize: 10 }}>{o.election?.resultRef ?? ''}</div>
                </Td>
                <Td>@{o.admin.handle}</Td>
                <Td mono style={{ fontSize: 11 }}>{o.policyRef}</Td>
                <Td>
                  <Badge tone="warn">{o.previousState.status ?? '—'}</Badge>
                  {' → '}
                  <Badge tone="danger">{o.newState.status ?? '—'}</Badge>
                  {(o.newState.revokedCommissionIds?.length ?? 0) > 0 ? (
                    <div className="oi-text-tertiary" style={{ fontSize: 10 }}>
                      {o.newState.revokedCommissionIds!.length} commission(s) revoked
                    </div>
                  ) : null}
                </Td>
                <Td style={{ maxWidth: 240 }}>{o.reason}</Td>
                <Td mono>{fmt(o.createdAt)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      ) : null}

      {/* ============================== electoral administration ============================== */}
      {platform ? (
      <Card title="Electoral administration — appointment & accountability">
        <p className="oi-caption oi-text-tertiary" style={{ marginTop: 0 }}>
          Electoral admins run elections and nothing else — their role set excludes
          every other admin module. Appoint, suspend a compromised account, or
          revoke the mandate entirely. Role changes ride the platform audit trail.
        </p>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <Input placeholder="userId to appoint as ELECTORAL_ADMIN" value={eaAppoint} onChange={(e) => setEaAppoint(e.target.value)} style={{ flex: 1 }} />
          <Btn kind="primary" onClick={() => void doAppointElectoral()} disabled={!eaAppoint.trim()}>Appoint</Btn>
        </div>
        {!electoralAdmins ? <span className="oi-spin" /> : electoralAdmins.length === 0 ? <Empty>No electoral administrators.</Empty> : (
          <Table head={['Administrator', 'Status', 'Actions']}>
            {electoralAdmins.map((u) => (
              <tr key={u.id}>
                <Td>@{u.handle}{u.profile?.displayName ? <span className="oi-text-tertiary"> — {u.profile.displayName}</span> : null}
                  <div className="oi-text-tertiary" style={{ fontSize: 10 }}>{u.id}</div></Td>
                <Td><Badge tone={TONE[u.status] ?? 'info'}>{u.status}</Badge></Td>
                <Td>
                  <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {u.status === 'ACTIVE' ? (
                      <Btn sm onClick={() => setEaTarget({ user: u, op: 'suspend' })}>Suspend</Btn>
                    ) : (
                      <Btn sm kind="primary" onClick={() => setEaTarget({ user: u, op: 'activate' })}>Reinstate</Btn>
                    )}
                    <Btn sm kind="ghost" onClick={() => setEaTarget({ user: u, op: 'revoke' })}>Revoke role</Btn>
                  </span>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      ) : null}

      {/* ============================== electoral audit ============================== */}
      {allowed ? (
      <Card title="Electoral audit history"
        right={<Input placeholder="filter action (e.g. governance.election_)" value={auditAction} onChange={(e) => setAuditAction(e.target.value)} style={{ width: 260 }} />}>
        {!audit ? <span className="oi-spin" /> : audit.length === 0 ? <Empty>No governance audit entries.</Empty> : (
          <Table head={['When', 'Actor', 'Action', 'Target']}>
            {audit.map((a) => (
              <tr key={a.id}>
                <Td mono>{fmt(a.createdAt)}</Td>
                <Td>@{a.actor?.handle ?? 'system'}</Td>
                <Td mono style={{ fontSize: 11 }}>{a.action}</Td>
                <Td mono style={{ fontSize: 11 }}>{a.targetType ? `${a.targetType} ` : ''}{a.targetId?.slice(0, 8) ?? '—'}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      ) : null}

      {/* ============================== modals ============================== */}
      <Modal open={schedOpen} onClose={() => setSchedOpen(false)} title="Schedule election — created as an unpublished draft">
        <div style={{ display: 'grid', gap: 10 }}>
          <Input placeholder="Election name" value={sched.name} onChange={(e) => setSched({ ...sched, name: e.target.value })} />
          <textarea placeholder="Description" style={textarea} value={sched.description} onChange={(e) => setSched({ ...sched, description: e.target.value })} />
          <div style={grid2}>
            <Select value={sched.level} onChange={(e) => setSched({ ...sched, level: e.target.value })}>
              <option value="COUNTRY">COUNTRY</option>
              <option value="ADMIN_AREA">ADMIN_AREA</option>
              <option value="LOCALITY">LOCALITY</option>
            </Select>
            <Input placeholder="seats" type="number" value={sched.seats} onChange={(e) => setSched({ ...sched, seats: e.target.value })} />
          </div>
          <div style={grid2}>
            <Input placeholder="countryId *" required value={sched.countryId} onChange={(e) => setSched({ ...sched, countryId: e.target.value })} />
            {sched.level !== 'COUNTRY' ? <Input placeholder="adminAreaId *" value={sched.adminAreaId} onChange={(e) => setSched({ ...sched, adminAreaId: e.target.value })} /> : <span />}
            {sched.level === 'LOCALITY' ? <Input placeholder="localityId *" value={sched.localityId} onChange={(e) => setSched({ ...sched, localityId: e.target.value })} /> : null}
          </div>
          <div style={grid2}>
            <label className="oi-caption oi-text-tertiary">Nominations open<Input type="datetime-local" value={sched.nominationsOpenAt} onChange={(e) => setSched({ ...sched, nominationsOpenAt: e.target.value })} /></label>
            <label className="oi-caption oi-text-tertiary">Nominations close<Input type="datetime-local" value={sched.nominationsCloseAt} onChange={(e) => setSched({ ...sched, nominationsCloseAt: e.target.value })} /></label>
            <label className="oi-caption oi-text-tertiary">Voting opens<Input type="datetime-local" value={sched.votingOpenAt} onChange={(e) => setSched({ ...sched, votingOpenAt: e.target.value })} /></label>
            <label className="oi-caption oi-text-tertiary">Voting closes<Input type="datetime-local" value={sched.votingCloseAt} onChange={(e) => setSched({ ...sched, votingCloseAt: e.target.value })} /></label>
          </div>
          <div style={grid2}>
            <Select value={sched.votingMethod} onChange={(e) => setSched({ ...sched, votingMethod: e.target.value })}>
              <option value="PLURALITY">Plurality</option>
              <option value="APPROVAL">Approval</option>
            </Select>
            <Select value={sched.tieBreak} onChange={(e) => setSched({ ...sched, tieBreak: e.target.value })}>
              <option value="EARLIEST_CANDIDACY">Tie → earliest candidacy</option>
              <option value="OLDEST_ACCOUNT">Tie → oldest account</option>
            </Select>
            <Input placeholder="min participation (quorum)" type="number" value={sched.minParticipation} onChange={(e) => setSched({ ...sched, minParticipation: e.target.value })} />
            <Input placeholder="challenge window (hours)" type="number" value={sched.challengeWindowHours} onChange={(e) => setSched({ ...sched, challengeWindowHours: e.target.value })} />
            <Input placeholder="term days (blank = global)" type="number" value={sched.termDays} onChange={(e) => setSched({ ...sched, termDays: e.target.value })} />
            <span />
            <Input placeholder="voter min account age (days)" type="number" value={sched.voterMinAge} onChange={(e) => setSched({ ...sched, voterMinAge: e.target.value })} />
            <Input placeholder="candidate min account age (days)" type="number" value={sched.candidateMinAge} onChange={(e) => setSched({ ...sched, candidateMinAge: e.target.value })} />
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn onClick={() => setSchedOpen(false)}>Cancel</Btn>
            <Btn kind="primary" onClick={() => void schedule()}>Create draft</Btn>
          </div>
        </div>
      </Modal>

      <Modal open={!!amend} onClose={() => setAmend(null)} title={`Amend — ${amend?.name ?? 'election'}`}>
        <p style={{ fontSize: 13, color: 'var(--oi-text-secondary)' }}>
          Permitted while SCHEDULED. Every change is audited; published elections notify followers.
        </p>
        <div style={{ display: 'grid', gap: 10 }}>
          <Input placeholder="Name" value={amendForm.name} onChange={(e) => setAmendForm({ ...amendForm, name: e.target.value })} />
          <textarea placeholder="Description" style={textarea} value={amendForm.description} onChange={(e) => setAmendForm({ ...amendForm, description: e.target.value })} />
          <div style={grid2}>
            <Input placeholder="min participation" type="number" value={amendForm.minParticipation} onChange={(e) => setAmendForm({ ...amendForm, minParticipation: e.target.value })} />
            <Input placeholder="term days" type="number" value={amendForm.termDays} onChange={(e) => setAmendForm({ ...amendForm, termDays: e.target.value })} />
            <Input placeholder="challenge window (hours)" type="number" value={amendForm.challengeWindowHours} onChange={(e) => setAmendForm({ ...amendForm, challengeWindowHours: e.target.value })} />
            <Select value={amendForm.tieBreak} onChange={(e) => setAmendForm({ ...amendForm, tieBreak: e.target.value })}>
              <option value="EARLIEST_CANDIDACY">Tie → earliest candidacy</option>
              <option value="OLDEST_ACCOUNT">Tie → oldest account</option>
            </Select>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn onClick={() => setAmend(null)}>Cancel</Btn>
            <Btn kind="primary" onClick={() => void saveAmend()}>Save amendment</Btn>
          </div>
        </div>
      </Modal>

      <Modal open={!!certify} onClose={() => setCertify(null)} title={`Certify — ${certify?.name ?? 'election'}`}>
        <p style={{ fontSize: 13, color: 'var(--oi-text-secondary)' }}>
          Certifies the frozen tally and mints the winners&rsquo; commissions. If second-review is
          configured, an independent electoral reviewer&rsquo;s user id is required.
        </p>
        <Input placeholder="reviewerId (when second-review is on)" value={reviewer} onChange={(e) => setReviewer(e.target.value)} />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
          <Btn onClick={() => setCertify(null)}>Cancel</Btn>
          <Btn kind="primary" onClick={() => void doCertify()}>Certify</Btn>
        </div>
      </Modal>

      <Modal open={!!verify} onClose={() => setVerify(null)} title={`Integrity report — ${verify?.e.name ?? 'election'}`}>
        {!verify?.report ? <span className="oi-spin" /> : (
          <div style={{ display: 'grid', gap: 6 }}>
            <Badge tone={verify.report.ok ? 'ok' : 'danger'}>
              {verify.report.ok ? 'All checks pass — ready to certify' : 'Checks failed — certification will refuse'}
            </Badge>
            {verify.report.checks.map((c) => (
              <div key={c.key} style={{ display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 13 }}>
                <Badge tone={c.ok ? 'ok' : 'danger'}>{c.key}</Badge>
                <span>{c.detail}</span>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <Modal open={!!cancelT} onClose={() => setCancelT(null)} title={`Cancel — ${cancelT?.name ?? 'election'}`}>
        <p style={{ fontSize: 13, color: 'var(--oi-text-secondary)' }}>
          Cancelling a frozen tally (TALLYING / CHALLENGED) requires platform-tier authority.
        </p>
        <div style={{ display: 'grid', gap: 10 }}>
          <Input placeholder="Reason (required)" required value={reason} onChange={(e) => setReason(e.target.value)} />
          <Input placeholder="reviewerId (when second-review is on)" value={reviewer} onChange={(e) => setReviewer(e.target.value)} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn onClick={() => setCancelT(null)}>Back</Btn>
            <Btn kind="primary" onClick={() => void doCancel()}>Cancel election</Btn>
          </div>
        </div>
      </Modal>

      <Modal open={!!dq} onClose={() => setDq(null)} title={`Disqualify @${dq?.user.handle}`}>
        <Input placeholder="Reason (required, audited)" required value={reason} onChange={(e) => setReason(e.target.value)} />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
          <Btn onClick={() => setDq(null)}>Back</Btn>
          <Btn kind="primary" onClick={() => void doDisqualify()}>Disqualify</Btn>
        </div>
      </Modal>

      <Modal open={!!decide} onClose={() => setDecide(null)} title="Decide challenge">
        <p style={{ fontSize: 13, color: 'var(--oi-text-secondary)' }}>{decide?.body}</p>
        <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
          <Select value={String(decideForm.upheld)} onChange={(e) => setDecideForm({ ...decideForm, upheld: e.target.value === 'true' })}>
            <option value="false">Reject — election returns to TALLYING</option>
            <option value="true">Uphold — election is cancelled</option>
          </Select>
          <Input placeholder="Decision note" value={decideForm.note} onChange={(e) => setDecideForm({ ...decideForm, note: e.target.value })} />
          <Input placeholder="reviewerId (when second-review is on)" value={decideForm.reviewerId} onChange={(e) => setDecideForm({ ...decideForm, reviewerId: e.target.value })} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn onClick={() => setDecide(null)}>Back</Btn>
            <Btn kind="primary" onClick={() => void doDecide()}>Confirm</Btn>
          </div>
        </div>
      </Modal>

      <Modal open={!!statusT} onClose={() => setStatusT(null)} title={`${statusT?.to === 'SUSPENDED' ? 'Suspend' : 'Revoke'} @${statusT?.c.user?.handle}`}>
        <div style={{ display: 'grid', gap: 10 }}>
          <Input placeholder="Reason (required, audited)" required value={reason} onChange={(e) => setReason(e.target.value)} />
          <Input placeholder="reviewerId (revocation may require it)" value={reviewer} onChange={(e) => setReviewer(e.target.value)} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn onClick={() => setStatusT(null)}>Back</Btn>
            <Btn kind="primary" onClick={() => void doSetStatus()}>Confirm</Btn>
          </div>
        </div>
      </Modal>

      <Modal open={appointOpen} onClose={() => setAppointOpen(false)} title="Direct appointment — audited bootstrap path">
        <CommissionForm value={appoint} onChange={setAppoint} />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
          <Btn onClick={() => setAppointOpen(false)}>Cancel</Btn>
          <Btn kind="primary" onClick={() => void doAppoint(false)}>Appoint</Btn>
        </div>
      </Modal>

      <Modal open={caretakerOpen} onClose={() => setCaretakerOpen(false)} title="Caretaker appointment — Global Admin, exceptional">
        <p style={{ fontSize: 13, color: 'var(--oi-text-secondary)' }}>
          Term is hard-capped to the configured caretaker window and publicly flagged. A
          follow-up election is mandatory — caretakers never silently become permanent.
        </p>
        <div style={{ display: 'grid', gap: 10 }}>
          <CommissionForm value={caretaker} onChange={setCaretaker} />
          <textarea placeholder="Justification (required, ≥10 chars, public)" style={textarea} value={caretaker.justification} onChange={(e) => setCaretaker({ ...caretaker, justification: e.target.value })} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn onClick={() => setCaretakerOpen(false)}>Cancel</Btn>
            <Btn kind="primary" onClick={() => void doAppoint(true)}>Appoint caretaker</Btn>
          </div>
        </div>
      </Modal>

      <Modal open={!!reverseT} onClose={() => setReverseT(null)} title="Reverse sheriff action">
        <p style={{ fontSize: 13, color: 'var(--oi-text-secondary)' }}>
          Reopens the case, issues a compensating action through the moderation pipeline,
          and notifies the commission holder.
        </p>
        <Input placeholder="Reason (required, audited)" required value={reason} onChange={(e) => setReason(e.target.value)} />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
          <Btn onClick={() => setReverseT(null)}>Back</Btn>
          <Btn kind="primary" onClick={() => void doReverse()}>Reverse</Btn>
        </div>
      </Modal>

      <Modal open={!!complaintT} onClose={() => setComplaintT(null)} title={`Case file — ${complaintT?.complaintRef}`}>
        {complaintT ? (
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Badge tone="info">{complaintT.category.replaceAll('_', ' ')}</Badge>
              <Badge tone={TONE[complaintT.status]}>{complaintT.status}</Badge>
              <span className="oi-text-tertiary" style={{ fontSize: 12 }}>
                accused @{complaintT.commission?.user?.handle ?? '—'} · {complaintT.commission?.commissionRef ?? ''} ·
                complainant @{complaintT.complainant?.handle ?? '—'} · reviewer @{complaintT.reviewer?.handle ?? 'unassigned'}
              </span>
            </div>
            <div>
              <div className="oi-caption oi-text-tertiary">DESCRIPTION</div>
              <p style={{ fontSize: 13, margin: '4px 0 0' }}>{complaintT.description}</p>
            </div>
            {complaintT.evidence ? (
              <div>
                <div className="oi-caption oi-text-tertiary">EVIDENCE (confidential — never shown to the accused)</div>
                <p style={{ fontSize: 13, margin: '4px 0 0' }}>{complaintT.evidence}</p>
              </div>
            ) : null}
            {complaintT.accusedResponse ? (
              <div>
                <div className="oi-caption oi-text-tertiary">ACCUSED RESPONSE</div>
                <p style={{ fontSize: 13, margin: '4px 0 0' }}>{complaintT.accusedResponse}</p>
              </div>
            ) : null}
            {complaintT.decisionNote ? (
              <div>
                <div className="oi-caption oi-text-tertiary">DECISION</div>
                <p style={{ fontSize: 13, margin: '4px 0 0' }}>{complaintT.decisionNote}</p>
              </div>
            ) : null}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <Btn onClick={() => setComplaintT(null)}>Close</Btn>
              {allowed && complaintT.status === 'FILED' && !complaintT.reviewer ? (
                <Btn kind="primary" onClick={() => { setComplaintT(null); void claimComplaint(complaintT); }}>Claim for review</Btn>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal open={!!decideK} onClose={() => setDecideK(null)} title={`Decide — ${decideK?.complaintRef}`}>
        <p style={{ fontSize: 13, color: 'var(--oi-text-secondary)' }}>
          The decision is final on this record — the complaint, response, and evidence
          stay intact in the audit history.
        </p>
        <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
          <Select value={decideKForm.outcome} onChange={(e) => setDecideKForm({ ...decideKForm, outcome: e.target.value })}>
            <option value="SUBSTANTIATED">Substantiated — complaint upheld</option>
            <option value="DISMISSED">Dismissed — no finding</option>
            <option value="ESCALATED">Escalated — refer to platform administration</option>
          </Select>
          <textarea placeholder="Decision note (required)" style={textarea} value={decideKForm.note} onChange={(e) => setDecideKForm({ ...decideKForm, note: e.target.value })} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn onClick={() => setDecideK(null)}>Back</Btn>
            <Btn kind="primary" onClick={() => void doDecideK()}>Confirm decision</Btn>
          </div>
        </div>
      </Modal>

      <Modal open={!!reviewT} onClose={() => setReviewT(null)} title={`Suspension review — @${reviewT?.user?.handle}`}>
        <p style={{ fontSize: 13, color: 'var(--oi-text-secondary)' }}>
          An independent reviewer decides whether the suspension stands. The original
          suspender is barred from reviewing their own intervention.
        </p>
        <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
          <Select value={reviewForm.outcome} onChange={(e) => setReviewForm({ ...reviewForm, outcome: e.target.value })}>
            <option value="REINSTATED">Reinstate — commission returns to ACTIVE</option>
            <option value="UPHELD">Uphold — suspension stands</option>
          </Select>
          <Input placeholder="Review note (optional)" value={reviewForm.note} onChange={(e) => setReviewForm({ ...reviewForm, note: e.target.value })} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn onClick={() => setReviewT(null)}>Back</Btn>
            <Btn kind="primary" onClick={() => void doReviewSuspension()}>Confirm review</Btn>
          </div>
        </div>
      </Modal>

      <Modal open={!!overrideT} onClose={() => setOverrideT(null)} title={`Override — ${overrideT?.name ?? 'election'}`}>
        <p style={{ fontSize: 13, color: 'var(--oi-text-secondary)' }}>
          Exceptional global-admin intervention: voids this election
          {overrideT?.status === 'CERTIFIED' ? ' and revokes every commission it minted' : ''}.
          The election&rsquo;s record — certified result, tally, ballots — is never
          rewritten; the override is recorded with your identity, this reason,
          and the charter provision authorizing it.
        </p>
        <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
          <Input placeholder="Charter policy reference (required — e.g. art.xii.sec.4)" required
            value={overrideForm.policyRef} onChange={(e) => setOverrideForm({ ...overrideForm, policyRef: e.target.value })} />
          <textarea placeholder="Reason (required — becomes part of the permanent override record)"
            style={textarea} required value={overrideForm.reason}
            onChange={(e) => setOverrideForm({ ...overrideForm, reason: e.target.value })} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn onClick={() => setOverrideT(null)}>Back</Btn>
            <Btn kind="danger" onClick={() => void doOverride()}
              disabled={!overrideForm.reason.trim() || !overrideForm.policyRef.trim()}>
              Void election
            </Btn>
          </div>
        </div>
      </Modal>

      <Modal open={!!eaTarget} onClose={() => setEaTarget(null)}
        title={`${eaTarget?.op === 'revoke' ? 'Revoke electoral mandate' : eaTarget?.op === 'suspend' ? 'Suspend account' : 'Reinstate account'} — @${eaTarget?.user.handle}`}>
        <p style={{ fontSize: 13, color: 'var(--oi-text-secondary)' }}>
          {eaTarget?.op === 'revoke'
            ? 'Demotes the account to USER — the electoral mandate ends immediately.'
            : eaTarget?.op === 'suspend'
              ? 'Suspends the account — a compromised electoral admin loses all access instantly.'
              : 'Restores the suspended account to ACTIVE.'}
        </p>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
          <Btn onClick={() => setEaTarget(null)}>Back</Btn>
          <Btn kind={eaTarget?.op === 'activate' ? 'primary' : 'danger'} onClick={() => void doElectoralAdmin()}>Confirm</Btn>
        </div>
      </Modal>
    </div>
  );
}

interface CommissionFields { userId: string; level: string; countryId: string; adminAreaId: string; localityId: string; termDays: string }

function CommissionForm<T extends CommissionFields>({ value, onChange }: { value: T; onChange: (v: T) => void }) {
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <Input placeholder="userId *" required value={value.userId} onChange={(e) => onChange({ ...value, userId: e.target.value })} />
      <div style={grid2}>
        <Select value={value.level} onChange={(e) => onChange({ ...value, level: e.target.value })}>
          <option value="COUNTRY">COUNTRY</option>
          <option value="ADMIN_AREA">ADMIN_AREA</option>
          <option value="LOCALITY">LOCALITY</option>
        </Select>
        <Input placeholder="term days" type="number" value={value.termDays} onChange={(e) => onChange({ ...value, termDays: e.target.value })} />
        <Input placeholder="countryId *" required value={value.countryId} onChange={(e) => onChange({ ...value, countryId: e.target.value })} />
        {value.level !== 'COUNTRY' ? <Input placeholder="adminAreaId *" value={value.adminAreaId} onChange={(e) => onChange({ ...value, adminAreaId: e.target.value })} /> : <span />}
        {value.level === 'LOCALITY' ? <Input placeholder="localityId *" value={value.localityId} onChange={(e) => onChange({ ...value, localityId: e.target.value })} /> : null}
      </div>
    </div>
  );
}
