'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, EmptyState, Input, Modal, Select, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../lib/api';
import { ScreenStub } from '../../../components/screen-stub';

// ---------------------------------------------------------------- types

interface CommissionInfo {
  id: string; level: string; status: string; isCaretaker: boolean;
  countryId: string; adminAreaId: string | null; localityId: string | null;
  termStartAt: string; termEndsAt: string; electionId: string | null;
  commissionRef: string | null; certificationRef: string | null;
}

interface Overview {
  commissions: CommissionInfo[];
  cases: { pending: number; active: number; resolved: number; escalated: number; scanned: number };
  outstandingAppeals: number;
  announcements: number;
}

interface QueueItem {
  case: {
    id: string; targetType: string; targetId: string; reason: string;
    status: string; priority: number; createdAt: string; source?: string;
    reporter?: { handle: string } | null;
  };
  commission: { id: string; level: string; isCaretaker: boolean };
  primaryCommissionId: string | null;
  conflict: boolean;
}

interface CaseDetail {
  case: QueueItem['case'] & { resolvedAt: string | null };
  jurisdiction: { node?: { countryId?: string; adminAreaId?: string | null; localityId?: string | null } };
  commission: { id: string; level: string; isCaretaker: boolean };
  conflict: boolean;
  target: {
    kind: string; missing?: boolean; excerpt?: string; title?: string | null;
    publicRef?: string; authorHandle?: string | null; handle?: string;
    role?: string; status?: string; createdAt?: string;
  };
  actions: {
    id: string; kind: string; reason: string | null; expiresAt: string | null;
    policyKeys: string[]; createdAt: string;
    moderator: { handle: string; role: string } | null;
    sheriffCommissionId: string | null; reversedAt: string | null;
  }[];
  appeals: {
    id: string; appealRef: string; actionId: string; status: string;
    decisionNote: string | null; decidedAt: string | null; createdAt: string;
  }[];
  restrictions?: {
    id: string; kind: string; level: string; startsAt: string; expiresAt: string;
    revokedAt: string | null; reason: string | null; active: boolean;
  }[];
}

interface AppealItem {
  id: string; appealRef: string; status: string; createdAt: string; decidedAt: string | null;
  decisionNote: string | null; caseId: string; actionKind: string;
  commission: { id: string; level: string };
}

interface Notice {
  id: string; body: string; createdAt: string; expiresAt: string | null;
  level: string; issuedBy: string;
  commission: { id: string; level: string; commissionRef: string | null; caretaker: boolean };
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

// ---------------------------------------------------------------- constants

interface AgainstComplaint {
  id: string; complaintRef: string; commissionId: string; level: string;
  category: string; description: string; status: string;
  accusedResponse: string | null; respondedAt: string | null;
  decision: string | null; decisionNote: string | null; decidedAt: string | null;
  createdAt: string;
}

const TABS = ['Overview', 'Queue', 'Appeals', 'Announcements', 'Activity', 'Commission'] as const;
type Tab = (typeof TABS)[number];

const REASONS = [
  { value: '', label: 'All reasons' },
  { value: 'SPAM', label: 'Spam' },
  { value: 'HARASSMENT', label: 'Harassment' },
  { value: 'FALSE_INFORMATION', label: 'Suspected misinformation' },
  { value: 'VIOLENCE', label: 'Violence' },
  { value: 'DANGEROUS_CONTENT', label: 'Dangerous content' },
  { value: 'PRIVACY', label: 'Privacy' },
  { value: 'COPYRIGHT', label: 'Copyright' },
  { value: 'OTHER', label: 'Other / community disputes' },
];

const SOURCE_FILTERS = [
  { value: '', label: 'All sources' },
  { value: 'REPORT', label: 'Community reports' },
  { value: 'OBSERVATION', label: 'Sheriff observations' },
  { value: 'DISPUTE', label: 'Community disputes' },
  { value: 'REFERRAL', label: 'Staff referrals' },
  { value: 'AUTOMATION', label: 'Automated detections' },
];

const TARGET_FILTERS = [
  { value: '', label: 'All targets' },
  { value: 'REPORT', label: 'Reported intel' },
  { value: 'COMMENT', label: 'Reported comments' },
  { value: 'USER', label: 'Reported accounts' },
  { value: 'INCIDENT', label: 'Incidents' },
];

const KINDS = [
  { value: 'NOTE', label: 'L1 · Note — community guidance on the record' },
  { value: 'WARNING', label: 'L2 · Warning — formal notice to the member' },
  { value: 'VISIBILITY_RESTRICTION', label: 'L3 · Visibility restriction on the content' },
  { value: 'CONTENT_REMOVAL', label: 'L3 · Content removal' },
  { value: 'ACCOUNT_RESTRICTION', label: 'L4 · Participation restriction — this community only, must expire' },
  { value: 'ESCALATION', label: 'L5 · Administrative referral to staff' },
];

const RESTRICTION_KINDS = [
  { value: 'ALL_WRITE', label: 'All writing — posts, comments, reactions' },
  { value: 'POST_INTEL', label: 'Posting intel only' },
  { value: 'COMMENT', label: 'Commenting only' },
  { value: 'REACT', label: 'Reactions only' },
  { value: 'MESSAGE', label: 'Messaging only' },
];

const STATUS_FILTERS = [
  { value: '', label: 'Open + triaged' },
  { value: 'OPEN', label: 'Open (pending)' },
  { value: 'TRIAGED', label: 'Triaged (active)' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: 'DISMISSED', label: 'Dismissed' },
];

const fmt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const fmtD = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString() : '—';
const reasonLabel = (r: string) => REASONS.find((x) => x.value === r)?.label ?? r;

const tile = (label: string, value: React.ReactNode, hint?: string) => (
  <div className="oi-card" style={{ padding: '14px 16px' }} key={label}>
    <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>{label}</div>
    <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{value}</div>
    {hint ? <div className="oi-meta" style={{ marginTop: 2 }}>{hint}</div> : null}
  </div>
);

/**
 * Sheriff Command — the elected community moderation workspace. Every
 * number is live from the governance API; access is gated on an ACTIVE,
 * in-term commission (suspended/revoked/expired commissions get nothing).
 */
export default function SheriffCommandPage() {
  const { toast } = useToast();
  const [tab, setTab] = useState<Tab>('Overview');
  const [signedIn, setSignedIn] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [noAccess, setNoAccess] = useState(false);

  const [reason, setReason] = useState('');
  const [statusF, setStatusF] = useState('');
  const [targetF, setTargetF] = useState('');
  const [sourceF, setSourceF] = useState('');
  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [opening, setOpening] = useState(false);
  const [openForm, setOpenForm] = useState({
    targetType: 'REPORT', targetId: '', reason: 'SPAM', source: 'OBSERVATION', detail: '',
  });

  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actOn, setActOn] = useState<QueueItem['case'] | null>(null);
  const [actCommission, setActCommission] = useState<QueueItem['commission'] | null>(null);
  const [form, setForm] = useState({ kind: 'NOTE', reason: '', restrictionKind: 'ALL_WRITE', restrictDays: '7' });

  const [appeals, setAppeals] = useState<AppealItem[] | null>(null);
  const [notices, setNotices] = useState<Notice[] | null>(null);
  const [noticeBody, setNoticeBody] = useState('');
  const [noticeDays, setNoticeDays] = useState('');
  const [noticeCommission, setNoticeCommission] = useState('');

  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null);
  const [ledgerKind, setLedgerKind] = useState('');
  const [stats, setStats] = useState<Stats | null>(null);
  const [resign, setResign] = useState<CommissionInfo | null>(null);
  const [resignReason, setResignReason] = useState('');
  const [complaints, setComplaints] = useState<AgainstComplaint[] | null>(null);
  const [respondTo, setRespondTo] = useState<AgainstComplaint | null>(null);
  const [respondBody, setRespondBody] = useState('');

  useEffect(() => setSignedIn(!!getToken()), []);

  // ------------------------------------------------------------- loads

  const loadOverview = useCallback(() => {
    void api.get<Overview>('/v1/governance/sheriff/overview').then((r) => {
      if (r.ok && r.data) { setOverview(r.data); setNoAccess(false); }
      else setNoAccess(true);
    });
  }, []);

  const loadQueue = useCallback(() => {
    const q = new URLSearchParams();
    if (reason) q.set('reason', reason);
    if (statusF) q.set('status', statusF);
    if (targetF) q.set('targetType', targetF);
    if (sourceF) q.set('source', sourceF);
    void api.get<{ items: QueueItem[] }>(`/v1/governance/sheriff/queue?${q}`).then((r) => {
      if (r.ok && r.data) setQueue(r.data.items);
      else if (r.error) toast(r.error, 'error');
    });
  }, [reason, statusF, targetF, sourceF, toast]);

  const loadAppeals = useCallback(() => {
    void api.get<{ items: AppealItem[] }>('/v1/governance/sheriff/appeals').then((r) => {
      if (r.ok && r.data) setAppeals(r.data.items);
    });
  }, []);

  const loadNotices = useCallback(() => {
    void api.get<{ items: Notice[] }>('/v1/governance/sheriff/announcements').then((r) => {
      if (r.ok && r.data) setNotices(r.data.items);
    });
  }, []);

  const loadActivity = useCallback(() => {
    void api.get<LedgerEntry[]>('/v1/governance/sheriff/actions/mine').then((l) => {
      if (l.ok && Array.isArray(l.data)) setLedger(l.data);
    });
  }, []);

  useEffect(() => { if (signedIn) loadOverview(); }, [signedIn, loadOverview]);
  useEffect(() => { if (signedIn && tab === 'Queue') loadQueue(); }, [signedIn, tab, loadQueue]);
  useEffect(() => { if (signedIn && tab === 'Appeals') loadAppeals(); }, [signedIn, tab, loadAppeals]);
  useEffect(() => { if (signedIn && tab === 'Announcements') loadNotices(); }, [signedIn, tab, loadNotices]);
  const loadComplaints = useCallback(() => {
    void api.get<{ items: AgainstComplaint[] }>('/v1/governance/sheriff/complaints').then((r) => {
      if (r.ok && r.data) setComplaints(r.data.items);
    });
  }, []);

  useEffect(() => {
    if (!signedIn || (tab !== 'Activity' && tab !== 'Commission')) return;
    loadActivity();
    loadComplaints();
    const first = overview?.commissions[0];
    if (first) {
      void api.get<Stats>(`/v1/governance/sheriff/commissions/${first.id}/accountability`).then((s) => {
        if (s.ok && s.data) setStats(s.data);
      });
    }
  }, [signedIn, tab, loadActivity, loadComplaints, overview]);

  // ------------------------------------------------------------ actions

  const openDetail = async (caseId: string) => {
    setDetailLoading(true);
    const r = await api.get<CaseDetail>(`/v1/governance/sheriff/cases/${caseId}`);
    setDetailLoading(false);
    if (r.ok && r.data) setDetail(r.data);
    else toast(r.error ?? 'Cannot open case', 'error');
  };

  const doAct = async () => {
    if (!actOn) return;
    const r = await api.post(`/v1/governance/sheriff/cases/${actOn.id}/act`, {
      kind: form.kind, reason: form.reason || undefined,
      ...(form.kind === 'ACCOUNT_RESTRICTION'
        ? {
            restrictionKind: form.restrictionKind,
            expiresAt: new Date(Date.now() + Number(form.restrictDays || '7') * 86400e3).toISOString(),
          }
        : {}),
    });
    if (!r.ok) return toast(r.error ?? 'Action refused', 'error');
    toast('Action recorded — it is in the public oversight ledger', 'success');
    setActOn(null); setDetail(null); setForm({ kind: 'NOTE', reason: '', restrictionKind: 'ALL_WRITE', restrictDays: '7' });
    setQueue(null); loadQueue(); loadOverview();
  };

  const doOpenCase = async () => {
    const r = await api.post<{ case: { id: string }; deduplicated: boolean }>(
      '/v1/governance/sheriff/cases', {
        targetType: openForm.targetType, targetId: openForm.targetId.trim(),
        reason: openForm.reason, source: openForm.source,
        detail: openForm.detail.trim() || undefined,
      },
    );
    if (!r.ok) return toast(r.error ?? 'Case refused', 'error');
    toast(
      r.data?.deduplicated
        ? 'Filing attached — an open case already covers this target'
        : 'Case opened under your commission',
      'success',
    );
    setOpening(false);
    setOpenForm({ targetType: 'REPORT', targetId: '', reason: 'SPAM', source: 'OBSERVATION', detail: '' });
    setQueue(null); loadQueue(); loadOverview();
  };

  const doAnnounce = async () => {
    const r = await api.post<{ announcement: Notice }>('/v1/governance/sheriff/announcements', {
      body: noticeBody,
      ...(noticeCommission ? { commissionId: noticeCommission } : {}),
      ...(noticeDays ? { expiresInDays: Number(noticeDays) } : {}),
    });
    if (!r.ok) return toast(r.error ?? 'Announcement refused', 'error');
    toast('Published — labelled as a community Sheriff notice', 'success');
    setNoticeBody(''); setNoticeDays('');
    loadNotices(); loadOverview();
  };

  const doResign = async () => {
    if (!resign) return;
    const r = await api.post(`/v1/governance/sheriff/commissions/${resign.id}/resign`, { reason: resignReason || undefined });
    if (!r.ok) return toast(r.error ?? 'Resignation failed', 'error');
    toast('Commission resigned — electoral administration has been notified', 'success');
    setResign(null); setResignReason('');
    setOverview(null); loadOverview();
  };

  const doRespond = async () => {
    if (!respondTo) return;
    const r = await api.post(`/v1/governance/sheriff/complaints/${respondTo.id}/respond`, { response: respondBody });
    if (!r.ok) return toast(r.error ?? 'Response refused', 'error');
    toast('Response filed — the independent reviewer will see it', 'success');
    setRespondTo(null); setRespondBody('');
    loadComplaints();
  };

  // ------------------------------------------------------------- gates

  if (!signedIn) {
    return (
      <ScreenStub title="Sheriff Command" purpose="Elected community moderation workspace.">
        <EmptyState title="Sign in required" body="Sheriff Command is only available to elected commission holders." />
      </ScreenStub>
    );
  }
  if (noAccess) {
    return (
      <ScreenStub title="Sheriff Command" purpose="Elected community moderation workspace.">
        <EmptyState
          title="No active commission"
          body="Sheriffs are elected by their community — watch the elections page for the next contest in your jurisdiction. Suspended, revoked, and expired commissions cannot access this dashboard."
        />
      </ScreenStub>
    );
  }

  const primary = overview?.commissions[0];
  const filteredLedger = (ledger ?? []).filter((a) => !ledgerKind || a.action?.kind === ledgerKind);

  // ------------------------------------------------------------- render

  return (
    <ScreenStub
      title="Sheriff Command"
      purpose="Community moderation under an elected commission — scoped, inspectable, accountable."
      actions={
        <nav style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {TABS.map((t) => (
            <Button key={t} size="sm" variant={tab === t ? 'primary' : 'ghost'} onClick={() => setTab(t)}>{t}</Button>
          ))}
        </nav>
      }
    >
      {!overview ? <p className="oi-meta">Loading your command…</p> : null}

      {/* ================================ OVERVIEW ================================ */}
      {overview && tab === 'Overview' && (
        <div style={{ display: 'grid', gap: 'var(--oi-space-5)' }}>
          <section className="oi-card" style={{ display: 'grid', gap: 8 }}>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>MY JURISDICTION · CURRENT APPOINTMENT</div>
            {overview.commissions.map((c) => (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span className="oi-badge">{c.level}</span>
                {c.isCaretaker ? (
                  <span className="oi-badge" style={{ color: 'var(--oi-warn, #d9a441)', borderColor: 'currentColor' }}>caretaker</span>
                ) : null}
                {c.commissionRef ? <span className="oi-meta" style={{ fontFamily: 'monospace' }}>{c.commissionRef}</span> : null}
                <span className="oi-meta">
                  {c.localityId ?? c.adminAreaId ?? c.countryId} · term {fmtD(c.termStartAt)} → {fmtD(c.termEndsAt)}
                </span>
                <span className="oi-meta" style={{ marginLeft: 'auto' }}>
                  {Math.max(0, Math.ceil((new Date(c.termEndsAt).getTime() - Date.now()) / 86400e3))} days left
                </span>
              </div>
            ))}
          </section>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            {tile('Pending cases', overview.cases.pending, 'awaiting triage')}
            {tile('Active cases', overview.cases.active, 'under investigation')}
            {tile('Resolved', overview.cases.resolved, 'closed in scope')}
            {tile('Escalated', overview.cases.escalated, 'handed to staff')}
            {tile('Open appeals', overview.outstandingAppeals, 'under review')}
            {tile('Notices', overview.announcements, 'published by you')}
          </div>
          <p className="oi-meta">
            Counts reflect the {overview.cases.scanned} most recent moderation cases scanned against your commission’s jurisdiction.
          </p>
        </div>
      )}

      {/* ================================= QUEUE ================================== */}
      {overview && tab === 'Queue' && (
        <div style={{ display: 'grid', gap: 'var(--oi-space-4)' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Select value={reason} onChange={(e) => setReason(e.target.value)}
              options={REASONS.map((r) => ({ value: r.value, label: r.label }))} />
            <Select value={statusF} onChange={(e) => setStatusF(e.target.value)}
              options={STATUS_FILTERS.map((s) => ({ value: s.value, label: s.label }))} />
            <Select value={targetF} onChange={(e) => setTargetF(e.target.value)}
              options={TARGET_FILTERS.map((t) => ({ value: t.value, label: t.label }))} />
            <Select value={sourceF} onChange={(e) => setSourceF(e.target.value)}
              options={SOURCE_FILTERS.map((s) => ({ value: s.value, label: s.label }))} />
            <Button size="sm" style={{ marginLeft: 'auto' }}
              onClick={() => setOpening(true)}>Open case</Button>
          </div>
          {!queue ? <p className="oi-meta">Loading…</p> : queue.length === 0 ? (
            <EmptyState title="Queue clear" body="No matching cases in your jurisdiction." />
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {queue.map((q) => (
                <div key={q.case.id} style={{
                  display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                  padding: '10px 12px', borderRadius: 'var(--oi-radius-md)',
                  border: '1px solid var(--oi-border-subtle)',
                }}>
                  <span className="oi-badge">{reasonLabel(q.case.reason)}</span>
                  <span className="oi-badge" style={{ color: 'var(--oi-text-tertiary)' }}>{q.case.status.toLowerCase()}</span>
                  {q.case.source && q.case.source !== 'REPORT' ? (
                    <span className="oi-badge" style={{ color: 'var(--oi-text-tertiary)' }}>
                      {q.case.source.toLowerCase()}
                    </span>
                  ) : null}
                  <span className="oi-meta">
                    {q.case.targetType.toLowerCase()} · filed by @{q.case.reporter?.handle ?? 'system'} · {fmt(q.case.createdAt)}
                  </span>
                  {q.conflict ? <span className="oi-badge" style={{ color: 'var(--oi-warn, #d9a441)', borderColor: 'currentColor' }}>you filed this</span> : null}
                  {q.commission.id !== q.primaryCommissionId ? <span className="oi-meta">escalation</span> : null}
                  <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                    <Button size="sm" variant="ghost" onClick={() => void openDetail(q.case.id)}>Details</Button>
                    <Button size="sm" variant="secondary" disabled={q.conflict || !['OPEN', 'TRIAGED'].includes(q.case.status)}
                      onClick={() => { setActOn(q.case); setActCommission(q.commission); setForm({ kind: 'NOTE', reason: '', restrictionKind: 'ALL_WRITE', restrictDays: '7' }); }}>
                      Act
                    </Button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================================ APPEALS ================================= */}
      {overview && tab === 'Appeals' && (
        <section className="oi-card">
          <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 8 }}>
            APPEALS IN YOUR JURISDICTION — appellant statements are confidential to the reviewer channel
          </div>
          {!appeals ? <p className="oi-meta">Loading…</p> : appeals.length === 0 ? (
            <EmptyState title="No appeals" body="Appeals filed against actions in your jurisdiction appear here." />
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {appeals.map((a) => (
                <div key={a.id} style={{
                  display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                  padding: '10px 12px', borderRadius: 'var(--oi-radius-md)',
                  border: '1px solid var(--oi-border-subtle)',
                }}>
                  <span className="oi-badge" style={{
                    color: a.status === 'OPEN' ? 'var(--oi-warn, #d9a441)' : 'var(--oi-text-tertiary)',
                    borderColor: 'currentColor',
                  }}>{a.status.toLowerCase().replace(/_/g, ' ')}</span>
                  <span className="oi-meta" style={{ fontFamily: 'monospace' }}>{a.appealRef}</span>
                  <span style={{ fontWeight: 600 }}>{a.actionKind}</span>
                  <span className="oi-meta">case {a.caseId.slice(0, 8)} · {a.commission.level.toLowerCase()} · filed {fmt(a.createdAt)}</span>
                  {a.decisionNote ? <span className="oi-meta" style={{ flexBasis: '100%' }}>Decision: {a.decisionNote}</span> : null}
                  <span style={{ marginLeft: 'auto' }}>
                    <Button size="sm" variant="ghost" onClick={() => void openDetail(a.caseId)}>Open case</Button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ============================ ANNOUNCEMENTS =============================== */}
      {overview && tab === 'Announcements' && (
        <div style={{ display: 'grid', gap: 'var(--oi-space-4)' }}>
          <section className="oi-card" style={{ display: 'grid', gap: 10 }}>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>
              NEW COMMUNITY NOTICE — published under your commission, labelled “Community Sheriff”
            </div>
            {overview.commissions.length > 1 ? (
              <Select
                value={noticeCommission}
                onChange={(e) => setNoticeCommission(e.target.value)}
                options={[
                  { value: '', label: 'Choose the issuing commission…' },
                  ...overview.commissions.map((c) => ({
                    value: c.id,
                    label: `${c.level} · ${c.localityId ?? c.adminAreaId ?? c.countryId}${c.isCaretaker ? ' (caretaker)' : ''}`,
                  })),
                ]}
              />
            ) : null}
            <textarea
              className="oi-input" placeholder="What does your community need to know?"
              style={{ minHeight: 90, resize: 'vertical' }}
              value={noticeBody} onChange={(e) => setNoticeBody(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <Input
                placeholder="Expires in days (optional, ≤30)"
                value={noticeDays} onChange={(e) => setNoticeDays(e.target.value)}
                style={{ maxWidth: 240 }}
              />
              <Button onClick={() => void doAnnounce()} disabled={noticeBody.trim().length < 10}>
                Publish notice
              </Button>
            </div>
            <p className="oi-meta">
              Notices are issued under your commission reference and shown to the community as a
              Sheriff notice — never as Global Admin or OUR INTEL corporate administration.
            </p>
          </section>

          <section className="oi-card">
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 8 }}>YOUR NOTICES</div>
            {!notices ? <p className="oi-meta">Loading…</p> : notices.length === 0 ? (
              <EmptyState title="No notices yet" body="Community notices you publish appear here." />
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {notices.map((n) => (
                  <div key={n.id} style={{
                    padding: '10px 12px', borderRadius: 'var(--oi-radius-md)',
                    border: '1px solid var(--oi-border-subtle)', borderLeft: '3px solid var(--oi-accent)',
                  }}>
                    <div className="oi-caption" style={{ color: 'var(--oi-accent)', marginBottom: 4 }}>
                      Community Sheriff{n.commission.caretaker ? ' (caretaker)' : ''} · {n.commission.level.toLowerCase()}
                      {n.commission.commissionRef ? ` · ${n.commission.commissionRef}` : ''}
                    </div>
                    <div style={{ fontSize: 14 }}>{n.body}</div>
                    <div className="oi-meta" style={{ marginTop: 4 }}>
                      {fmt(n.createdAt)}{n.expiresAt ? ` · expires ${fmtD(n.expiresAt)}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* =============================== ACTIVITY ================================= */}
      {overview && tab === 'Activity' && (
        <div style={{ display: 'grid', gap: 'var(--oi-space-4)' }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {['', 'WARNING', 'ESCALATION', 'CONTENT_REMOVAL', 'VISIBILITY_RESTRICTION', 'NOTE'].map((k) => (
              <Button key={k || 'all'} size="sm" variant={ledgerKind === k ? 'primary' : 'ghost'}
                onClick={() => setLedgerKind(k)}>
                {k === '' ? 'All actions' : k === 'WARNING' ? 'Warnings' : k === 'ESCALATION' ? 'Escalations' : k.toLowerCase().replace(/_/g, ' ')}
              </Button>
            ))}
          </div>
          <section className="oi-card">
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 8 }}>
              YOUR ACTIONS — PUBLIC LEDGER
            </div>
            {!ledger ? <p className="oi-meta">Loading…</p> : filteredLedger.length === 0 ? (
              <EmptyState title="No actions" body="Actions you take on routed cases appear here — publicly inspectable." />
            ) : (
              <div style={{ display: 'grid', gap: 6 }}>
                {filteredLedger.map((a) => (
                  <div key={a.id} style={{ display: 'flex', gap: 10, alignItems: 'baseline', fontSize: 13, flexWrap: 'wrap' }}>
                    <span className="oi-meta" style={{ minWidth: 130 }}>{fmt(a.createdAt)}</span>
                    <span style={{ fontWeight: 600 }}>{a.action?.kind ?? '—'}</span>
                    <span className="oi-meta" style={{ flex: 1, minWidth: 120 }}>{a.action?.reason ?? ''}</span>
                    {a.reversedAt ? <span className="oi-badge" style={{ color: 'var(--oi-warn, #d9a441)', borderColor: 'currentColor' }}>reversed</span> : null}
                    <Button size="sm" variant="ghost" onClick={() => void openDetail(a.caseId)}>Case</Button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ============================== COMMISSION ================================ */}
      {overview && tab === 'Commission' && (
        <div style={{ display: 'grid', gap: 'var(--oi-space-4)' }}>
          <section className="oi-card" style={{ display: 'grid', gap: 10 }}>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>APPOINTMENT RECORD</div>
            {overview.commissions.map((c) => (
              <div key={c.id} style={{
                display: 'grid', gap: 4, padding: '10px 12px',
                borderRadius: 'var(--oi-radius-md)', border: '1px solid var(--oi-border-subtle)',
              }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span className="oi-badge">{c.level}</span>
                  {c.isCaretaker ? (
                    <span className="oi-badge" style={{ color: 'var(--oi-warn, #d9a441)', borderColor: 'currentColor' }}>caretaker — limited authority</span>
                  ) : (
                    <span className="oi-badge" style={{ color: 'var(--oi-success, #2da56f)', borderColor: 'currentColor' }}>elected</span>
                  )}
                  <span style={{ marginLeft: 'auto' }}>
                    <Button size="sm" variant="ghost" onClick={() => { setResign(c); setResignReason(''); }}>Resign</Button>
                  </span>
                </div>
                <span className="oi-meta" style={{ fontFamily: 'monospace' }}>
                  {c.commissionRef ?? 'no ref'}{c.certificationRef ? ` · certified ${c.certificationRef}` : ''}
                </span>
                <span className="oi-meta">
                  jurisdiction {c.localityId ?? c.adminAreaId ?? c.countryId} ·
                  term {fmtD(c.termStartAt)} → {fmtD(c.termEndsAt)} ·
                  {c.electionId ? ` election ${c.electionId.slice(0, 8)}` : ' direct appointment'}
                </span>
              </div>
            ))}
          </section>

          {stats ? (
            <section className="oi-card" style={{ display: 'grid', gap: 8 }}>
              <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>PERFORMANCE — PUBLIC ACCOUNTABILITY</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
                {tile('Actions taken', stats.totalActions)}
                {tile('Reversed', stats.reversedActions)}
                {tile('Reversal rate', `${Math.round(stats.reversalRate * 100)}%`)}
              </div>
              {Object.keys(stats.byKind).length > 0 ? (
                <div className="oi-meta">
                  {Object.entries(stats.byKind).map(([k, n]) => `${k.toLowerCase().replace(/_/g, ' ')}: ${n}`).join(' · ')}
                </div>
              ) : null}
            </section>
          ) : null}

          <section className="oi-card" style={{ display: 'grid', gap: 10 }}>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>COMPLAINTS AGAINST YOUR COMMISSION</div>
            <p className="oi-meta">
              Complaints are decided by an independent reviewer — you cannot see complainant identities or investigation material. Where the reviewer has requested it, you may file one response.
            </p>
            {!complaints || complaints.length === 0 ? (
              <p className="oi-meta">No complaints on record.</p>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {complaints.map((c) => (
                  <div key={c.id} style={{
                    display: 'grid', gap: 4, padding: '10px 12px',
                    borderRadius: 'var(--oi-radius-md)', border: '1px solid var(--oi-border-subtle)',
                  }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span className="oi-meta" style={{ fontFamily: 'monospace' }}>{c.complaintRef}</span>
                      <span className="oi-badge">{c.category.toLowerCase().replace(/_/g, ' ')}</span>
                      <span className="oi-badge" style={{ color: 'var(--oi-text-tertiary)' }}>{c.status.toLowerCase().replace(/_/g, ' ')}</span>
                      {c.status === 'AWAITING_RESPONSE' && !c.accusedResponse ? (
                        <span style={{ marginLeft: 'auto' }}>
                          <Button size="sm" variant="ghost" onClick={() => { setRespondTo(c); setRespondBody(''); }}>Respond</Button>
                        </span>
                      ) : null}
                    </div>
                    <div className="oi-meta" style={{ fontSize: 13 }}>{c.description}</div>
                    {c.accusedResponse ? <div className="oi-meta" style={{ fontSize: 13 }}>your response: {c.accusedResponse}</div> : null}
                    {c.decision ? <div className="oi-meta" style={{ fontSize: 13 }}>decision: {c.decision.toLowerCase()}{c.decisionNote ? ` — ${c.decisionNote}` : ''}</div> : null}
                    <div className="oi-meta">filed {fmt(c.createdAt)}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ============================ case detail ============================ */}
      <Modal
        open={!!detail || detailLoading} onClose={() => setDetail(null)}
        title={detail ? `${reasonLabel(detail.case.reason)} — ${detail.case.targetType.toLowerCase()} case` : 'Loading case…'}
        footer={detail && !detail.conflict && ['OPEN', 'TRIAGED'].includes(detail.case.status) ? (
          <>
            <Button variant="ghost" onClick={() => setDetail(null)}>Close</Button>
            <Button onClick={() => { setActOn(detail.case); setActCommission(detail.commission); setDetail(null); setForm({ kind: 'NOTE', reason: '', restrictionKind: 'ALL_WRITE', restrictDays: '7' }); }}>
              Act on this case
            </Button>
          </>
        ) : undefined}
      >
        {!detail ? <p className="oi-meta">Loading…</p> : (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="oi-badge">{detail.case.status}</span>
              <span className="oi-badge" style={{ color: 'var(--oi-text-tertiary)' }}>priority {detail.case.priority}</span>
              {detail.conflict ? <span className="oi-badge" style={{ color: 'var(--oi-warn, #d9a441)' }}>you filed this — oversight only</span> : null}
            </div>

            {detail.target.missing ? (
              <p className="oi-meta">The reported {detail.case.targetType.toLowerCase()} is no longer available.</p>
            ) : (
              <div style={{ padding: '10px 12px', borderRadius: 'var(--oi-radius-md)', background: 'var(--oi-surface-2, rgba(255,255,255,0.03))' }}>
                <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 4 }}>
                  REPORTED {detail.case.targetType}
                  {detail.target.publicRef ? ` · ${detail.target.publicRef}` : ''}
                </div>
                {detail.target.title ? <div style={{ fontWeight: 600 }}>{detail.target.title}</div> : null}
                {detail.target.excerpt ? <div style={{ fontSize: 14 }}>{detail.target.excerpt}</div> : null}
                {detail.target.handle ? <div className="oi-meta">@{detail.target.handle}{detail.target.role ? ` · ${detail.target.role}` : ''}</div> : null}
                {detail.target.authorHandle ? <div className="oi-meta">by @{detail.target.authorHandle}</div> : null}
              </div>
            )}

            <div className="oi-meta">
              Filed by @{detail.case.reporter?.handle ?? 'system'} · {fmt(detail.case.createdAt)}
              {detail.case.resolvedAt ? ` · resolved ${fmt(detail.case.resolvedAt)}` : ''}
            </div>

            <div>
              <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 6 }}>CASE HISTORY — POLICY-STAMPED</div>
              {detail.actions.length === 0 ? <p className="oi-meta">No actions yet.</p> : (
                <div style={{ display: 'grid', gap: 6 }}>
                  {detail.actions.map((a) => (
                    <div key={a.id} style={{ fontSize: 13, display: 'grid', gap: 2 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                        <span className="oi-meta" style={{ minWidth: 120 }}>{fmt(a.createdAt)}</span>
                        <span style={{ fontWeight: 600 }}>{a.kind}</span>
                        {a.moderator ? <span className="oi-meta">@{a.moderator.handle}</span> : <span className="oi-meta">staff</span>}
                        {a.reversedAt ? <span className="oi-badge" style={{ color: 'var(--oi-warn, #d9a441)' }}>reversed</span> : null}
                      </div>
                      {a.reason ? <div className="oi-meta">{a.reason}</div> : null}
                      {a.policyKeys.length ? (
                        <div className="oi-meta" style={{ fontFamily: 'monospace', fontSize: 11 }}>
                          {a.policyKeys.join(' · ')}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {(detail.restrictions?.length ?? 0) > 0 ? (
              <div>
                <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 6 }}>
                  COMMUNITY RESTRICTIONS
                </div>
                {detail.restrictions!.map((r) => (
                  <div key={r.id} className="oi-meta" style={{ fontSize: 13 }}>
                    {r.kind} · {r.level.toLowerCase()} · {r.active ? 'active' : r.revokedAt ? 'revoked' : 'expired'}
                    {' '}· {fmtD(r.startsAt)} → {fmtD(r.expiresAt)}{r.reason ? ` — ${r.reason}` : ''}
                  </div>
                ))}
              </div>
            ) : null}

            {detail.appeals.length > 0 ? (
              <div>
                <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 6 }}>APPEALS</div>
                {detail.appeals.map((a) => (
                  <div key={a.id} className="oi-meta" style={{ fontSize: 13 }}>
                    {a.appealRef} · {a.status.replace(/_/g, ' ')} · filed {fmt(a.createdAt)}{a.decisionNote ? ` — ${a.decisionNote}` : ''}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </Modal>

      {/* ============================== open case ============================== */}
      <Modal
        open={opening} onClose={() => setOpening(false)} title="Open a case"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpening(false)}>Cancel</Button>
            <Button disabled={!openForm.targetId.trim()} onClick={() => void doOpenCase()}>Open case</Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <Select
            value={openForm.source}
            onChange={(e) => setOpenForm({ ...openForm, source: e.target.value })}
            options={[
              { value: 'OBSERVATION', label: 'My observation — something on my beat' },
              { value: 'DISPUTE', label: 'Community dispute — taken on for arbitration' },
            ]}
          />
          <Select
            value={openForm.targetType}
            onChange={(e) => setOpenForm({ ...openForm, targetType: e.target.value })}
            options={TARGET_FILTERS.filter((t) => t.value).map((t) => ({ value: t.value, label: t.label }))}
          />
          <Input
            placeholder="Target id — the report, comment, account, or incident id"
            value={openForm.targetId} onChange={(e) => setOpenForm({ ...openForm, targetId: e.target.value })}
          />
          <Select
            value={openForm.reason}
            onChange={(e) => setOpenForm({ ...openForm, reason: e.target.value })}
            options={REASONS.filter((r) => r.value).map((r) => ({ value: r.value, label: r.label }))}
          />
          <textarea
            className="oi-input" placeholder="Grounds — what you observed or were asked to arbitrate"
            style={{ minHeight: 80, resize: 'vertical' }}
            value={openForm.detail} onChange={(e) => setOpenForm({ ...openForm, detail: e.target.value })}
          />
          <p className="oi-meta">
            The target must sit inside your commission’s jurisdiction — checked server-side at
            open time. If a live case already covers it, your filing attaches instead of duplicating.
          </p>
        </div>
      </Modal>

      {/* ================================ act ==================================== */}
      <Modal
        open={!!actOn} onClose={() => setActOn(null)} title={`Act on ${actOn?.targetType.toLowerCase() ?? ''} case`}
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
            options={(actCommission?.isCaretaker ? KINDS.filter((k) => k.value !== 'ACCOUNT_RESTRICTION') : KINDS)
              .map((k) => ({ value: k.value, label: k.label }))}
          />
          {form.kind === 'ACCOUNT_RESTRICTION' ? (
            <>
              <Select
                value={form.restrictionKind}
                onChange={(e) => setForm({ ...form, restrictionKind: e.target.value })}
                options={RESTRICTION_KINDS}
              />
              <Select
                value={form.restrictDays}
                onChange={(e) => setForm({ ...form, restrictDays: e.target.value })}
                options={[
                  { value: '1', label: '1 day' }, { value: '3', label: '3 days' },
                  { value: '7', label: '7 days' }, { value: '14', label: '14 days' },
                  { value: '30', label: '30 days — maximum' },
                ]}
              />
              <p className="oi-meta">
                Applies only inside this commission’s jurisdiction — the member keeps
                full activity elsewhere. Expiry is mandatory; nothing renews it silently.
              </p>
            </>
          ) : null}
          <textarea
            className="oi-input" placeholder="Reason — shown in the public ledger"
            style={{ minHeight: 80, resize: 'vertical' }}
            value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })}
          />
          <p className="oi-meta">
            Your commission, jurisdiction, and the action are permanently recorded and
            can be reversed by oversight. Staff and fellow sheriffs are beyond your reach.
            {actCommission?.isCaretaker ? ' Caretaker commissions cannot issue account restrictions.' : ''}
          </p>
        </div>
      </Modal>

      {/* =============================== resign ================================ */}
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

      {/* ============================ complaint response ============================ */}
      <Modal
        open={!!respondTo} onClose={() => setRespondTo(null)}
        title={respondTo ? `Respond to ${respondTo.complaintRef}` : 'Respond'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRespondTo(null)}>Cancel</Button>
            <Button disabled={!respondBody.trim()} onClick={() => void doRespond()}>File response</Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <p className="oi-meta">
            {respondTo?.description}
          </p>
          <p className="oi-meta">
            Your response goes to the independent reviewer handling this complaint. You
            may respond once — it cannot be edited after filing.
          </p>
          <Input
            placeholder="Your response to the allegation"
            value={respondBody} onChange={(e) => setRespondBody(e.target.value)}
          />
        </div>
      </Modal>
    </ScreenStub>
  );
}
