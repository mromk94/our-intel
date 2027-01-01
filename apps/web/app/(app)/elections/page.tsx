'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button, EmptyState, FilterChip, Input, Modal, Select, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../lib/api';
import { ScreenStub } from '../../../components/screen-stub';
import { SheriffBadge } from '../../../components/sheriff-badge';

interface Election {
  id: string; level: string; status: string; seats: number;
  kind?: 'REGULAR' | 'RECALL';
  name: string | null; description: string | null;
  country: string | null; countryIso: string | null;
  adminArea: string | null; locality: string | null;
  nominationsOpenAt: string; nominationsCloseAt: string;
  votingOpenAt: string; votingCloseAt: string;
  publishedAt: string | null;
}

interface Petition {
  id: string; petitionRef: string; level: string; status: string;
  reason: string; threshold: number; signatureCount: number;
  opensAt: string; closesAt: string; qualifiedAt: string | null;
  commission: { commissionRef: string | null; level: string; user: { handle: string } };
  election: { id: string; status: string } | null;
}

interface JurisdictionComm {
  id: string; level: string; termEndsAt: string; isCaretaker: boolean;
  badge?: 'ELECTED' | 'CARETAKER';
  holder: { id: string; handle: string; profile: { displayName: string | null; avatarUrl: string | null } | null };
}

interface SheriffNotice {
  id: string; body: string; createdAt: string; expiresAt: string | null;
  level: string; issuedBy: string;
  sheriff: { handle: string; displayName: string | null; commissionRef: string | null; caretaker: boolean };
}

const STATUS_TONE: Record<string, string> = {
  NOMINATIONS: 'var(--oi-warn, #d9a441)', VOTING: 'var(--oi-accent)',
  TALLYING: 'var(--oi-warn, #d9a441)', CHALLENGED: 'var(--oi-danger)',
  CERTIFIED: 'var(--oi-success, #2da56f)', SCHEDULED: 'var(--oi-text-tertiary)',
  CANCELLED: 'var(--oi-danger)',
};
const PHASE_LABEL: Record<string, string> = {
  SCHEDULED: 'Scheduled', NOMINATIONS: 'Nominations open', VOTING: 'Voting open',
  TALLYING: 'Tallying', CHALLENGED: 'Challenged', CERTIFIED: 'Certified', CANCELLED: 'Cancelled',
};
const FILTERS = ['', 'NOMINATIONS', 'VOTING', 'TALLYING', 'CERTIFIED'];

const COMPLAINT_CATEGORIES = [
  'ABUSE_OF_AUTHORITY', 'SELECTIVE_MODERATION', 'RETALIATION', 'HARASSMENT',
  'CORRUPTION', 'CONFLICT_OF_INTEREST', 'PRIVACY_VIOLATION',
  'ELECTION_MISCONDUCT', 'REPEATED_UNJUSTIFIED_ENFORCEMENT',
] as const;

const fmtD = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—';
const nodeOf = (e: Election) => e.locality ?? e.adminArea ?? e.country ?? '—';

/**
 * Community elections — the public ballot box. Every scheduled, open, and
 * decided sheriff election is inspectable; signed-in members can stand,
 * vote, and challenge through each election's page.
 */
export default function ElectionsPage() {
  const { toast } = useToast();
  const [status, setStatus] = useState('VOTING');
  const [items, setItems] = useState<Election[] | null>(null);
  const [petitions, setPetitions] = useState<Petition[] | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [home, setHome] = useState<{
    commissions: JurisdictionComm[]; elections: Election[]; announcements?: SheriffNotice[];
  } | null>(null);
  const [sheriff, setSheriff] = useState(false);
  const [complaintFor, setComplaintFor] = useState<JurisdictionComm | null>(null);
  const [complaintForm, setComplaintForm] = useState({ category: 'ABUSE_OF_AUTHORITY', description: '', evidence: '' });
  const [recallFor, setRecallFor] = useState<JurisdictionComm | null>(null);
  const [recallReason, setRecallReason] = useState('');

  useEffect(() => setSignedIn(!!getToken()), []);

  useEffect(() => {
    void api.get<{ items: Election[] }>(`/v1/governance/elections${status ? `?status=${status}` : ''}`).then((r) => {
      if (r.ok && r.data) setItems(r.data.items);
      else { setItems([]); if (r.error) toast(r.error, 'error'); }
    });
    void api.get<{ items: Petition[] }>('/v1/governance/recall/petitions').then((r) => {
      if (r.ok && r.data) setPetitions(r.data.items);
    });
  }, [status, toast]);

  // Home-node commissions + open elections — the member's own jurisdiction.
  useEffect(() => {
    if (!signedIn) return;
    void api.get<{ profile?: { countryId?: string; homeLocalityId?: string } | null }>('/v1/users/me').then(async (m) => {
      const p = m.data?.profile;
      if (!p?.countryId) return;
      const q = p.homeLocalityId
        ? `localityId=${p.homeLocalityId}`
        : `countryId=${p.countryId}`;
      const j = await api.get<{
        commissions: JurisdictionComm[]; elections: Election[]; announcements?: SheriffNotice[];
      }>(`/v1/governance/jurisdictions?${q}`);
      if (j.ok && j.data) setHome(j.data);
    });
    void api.get<{ isSheriff: boolean }>('/v1/governance/sheriff/mine').then((r) => {
      if (r.ok && r.data) setSheriff(r.data.isSheriff);
    });
  }, [signedIn]);

  const loadPetitions = () => {
    void api.get<{ items: Petition[] }>('/v1/governance/recall/petitions').then((r) => {
      if (r.ok && r.data) setPetitions(r.data.items);
    });
  };

  const fileComplaint = async () => {
    if (!complaintFor) return;
    const r = await api.post<{ complaintRef: string }>('/v1/governance/complaints', {
      commissionId: complaintFor.id,
      category: complaintForm.category,
      description: complaintForm.description.trim(),
      evidence: complaintForm.evidence.trim() || undefined,
    });
    if (!r.ok) return toast(r.error ?? 'Complaint refused', 'error');
    toast(`Complaint filed — an independent reviewer will take it from here`, 'success');
    setComplaintFor(null);
    setComplaintForm({ category: 'ABUSE_OF_AUTHORITY', description: '', evidence: '' });
  };

  const openRecall = async () => {
    if (!recallFor) return;
    const r = await api.post<{ petitionRef: string }>('/v1/governance/recall/petitions', {
      commissionId: recallFor.id, reason: recallReason.trim(),
    });
    if (!r.ok) return toast(r.error ?? 'Petition refused', 'error');
    toast('Recall petition opened — your signature is already counted', 'success');
    setRecallFor(null); setRecallReason('');
    loadPetitions();
  };

  const signPetition = async (id: string) => {
    const r = await api.post(`/v1/governance/recall/petitions/${id}/sign`, {});
    if (!r.ok) return toast(r.error ?? 'Signature refused', 'error');
    toast('Signature recorded', 'success');
    loadPetitions();
  };

  return (
    <ScreenStub
      title="Community Elections"
      purpose="Sheriffs are elected by the community they serve — stand, vote, and hold them accountable."
      actions={sheriff ? (
        <Link href="/sheriff"><Button size="sm">Sheriff console</Button></Link>
      ) : undefined}
    >
      {home && (home.commissions.length > 0 || home.elections.length > 0 || (home.announcements?.length ?? 0) > 0) && (
        <section className="oi-card" style={{ marginBottom: 'var(--oi-space-6)' }}>
          <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            YOUR COMMUNITY
            <Link href="/community" style={{ color: 'var(--oi-accent)', fontWeight: 500 }}>community page →</Link>
          </div>
          {(home.announcements ?? []).map((a) => (
            <div key={a.id} style={{
              padding: '10px 12px', marginBottom: 8, borderRadius: 'var(--oi-radius-md)',
              border: '1px solid var(--oi-border-subtle)', borderLeft: '3px solid var(--oi-accent)',
            }}>
              <div className="oi-caption" style={{ color: 'var(--oi-accent)', marginBottom: 4 }}>
                Community Sheriff{a.sheriff.caretaker ? ' (caretaker)' : ''} · @{a.sheriff.handle}
                {a.sheriff.commissionRef ? ` · ${a.sheriff.commissionRef}` : ''}
              </div>
              <div style={{ fontSize: 14 }}>{a.body}</div>
              <div className="oi-meta" style={{ marginTop: 4 }}>{fmtD(a.createdAt)}</div>
            </div>
          ))}
          {home.commissions.map((c) => (
            <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 14 }}>
                <Link href={`/sheriff/users/${c.holder.id}`} style={{ color: 'inherit' }}>
                  <strong>@{c.holder.handle}</strong>
                </Link>
                {' — '}
                <SheriffBadge kind={c.badge ?? (c.isCaretaker ? 'CARETAKER' : 'ELECTED')} jurisdiction={c.level.toLowerCase()} size="sm" />
              </span>
              <span className="oi-meta" style={{ marginLeft: 'auto' }}>term ends {fmtD(c.termEndsAt)}</span>
              {signedIn ? (
                <span style={{ display: 'flex', gap: 6 }}>
                  <Button size="sm" variant="ghost" onClick={() => setComplaintFor(c)}>Complaint</Button>
                  <Button size="sm" variant="ghost" onClick={() => setRecallFor(c)}>Recall</Button>
                </span>
              ) : null}
            </div>
          ))}
          {home.elections.map((e) => (
            <div key={e.id} style={{ padding: '4px 0' }}>
              <Link href={`/elections/${e.id}`} style={{ fontSize: 14 }}>
                {e.name ?? 'Sheriff election'} — {PHASE_LABEL[e.status] ?? e.status}
              </Link>
            </div>
          ))}
        </section>
      )}

      {(petitions?.length ?? 0) > 0 && (
        <section className="oi-card" style={{ marginBottom: 'var(--oi-space-6)' }}>
          <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 8 }}>
            RECALL PETITIONS
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            {petitions!.map((p) => (
              <div key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
                <span className="oi-badge" style={{
                  color: p.status === 'COLLECTING' ? 'var(--oi-accent)' : 'var(--oi-text-tertiary)',
                  borderColor: 'currentColor',
                }}>{p.status.toLowerCase()}</span>
                <span style={{ fontSize: 14 }}>
                  Recall @{p.commission.user.handle}
                  <span className="oi-meta"> — {p.signatureCount}/{p.threshold} signatures</span>
                </span>
                <span className="oi-meta" style={{ marginLeft: 'auto', fontFamily: 'monospace', fontSize: 11 }}>
                  {p.petitionRef}
                </span>
                {p.election ? (
                  <Link href={`/elections/${p.election.id}`} className="oi-meta" style={{ color: 'var(--oi-accent)' }}>
                    recall vote →
                  </Link>
                ) : null}
                {signedIn && p.status === 'COLLECTING' ? (
                  <Button size="sm" variant="ghost" onClick={() => void signPetition(p.id)}>Sign</Button>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 'var(--oi-space-4)', flexWrap: 'wrap' }}>
        {FILTERS.map((s) => (
          <FilterChip key={s || 'all'} active={status === s} onClick={() => setStatus(s)}>
            {s ? (PHASE_LABEL[s] ?? s) : 'All'}
          </FilterChip>
        ))}
      </div>

      {!items && <p className="oi-meta">Loading elections…</p>}
      {items && items.length === 0 && (
        <EmptyState
          title="No elections here yet"
          body="When your community schedules a sheriff election it will appear here."
        />
      )}
      <div style={{ display: 'grid', gap: 'var(--oi-space-4)' }}>
        {(items ?? []).map((e) => (
          <Link key={e.id} href={`/elections/${e.id}`} style={{ textDecoration: 'none', color: 'inherit' }}>
            <article className="oi-card" style={{ display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <h2 className="oi-title" style={{ fontSize: 17, margin: 0 }}>
                  {e.name ?? 'Community sheriff election'}
                </h2>
                {e.kind === 'RECALL' ? (
                  <span className="oi-badge" style={{ color: 'var(--oi-danger)', borderColor: 'currentColor' }}>recall</span>
                ) : null}
                <span className="oi-badge" style={{ color: STATUS_TONE[e.status], borderColor: 'currentColor' }}>
                  {PHASE_LABEL[e.status] ?? e.status}
                </span>
                {e.seats > 1 ? <span className="oi-meta">{e.seats} seats</span> : null}
              </div>
              <div className="oi-meta">
                {nodeOf(e)} · {e.level.toLowerCase()} jurisdiction
              </div>
              {e.description ? (
                <p className="oi-meta" style={{ color: 'var(--oi-text-secondary)', margin: 0 }}>{e.description}</p>
              ) : null}
              <div className="oi-meta">
                Nominations {fmtD(e.nominationsOpenAt)}–{fmtD(e.nominationsCloseAt)} ·
                Voting {fmtD(e.votingOpenAt)}–{fmtD(e.votingCloseAt)}
              </div>
            </article>
          </Link>
        ))}
      </div>

      {/* ============================ sheriff complaint ============================ */}
      <Modal
        open={!!complaintFor} onClose={() => setComplaintFor(null)}
        title={complaintFor ? `Complaint about @${complaintFor.holder.handle}` : 'File a complaint'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setComplaintFor(null)}>Cancel</Button>
            <Button disabled={!complaintForm.description.trim()} onClick={() => void fileComplaint()}>File complaint</Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <p className="oi-meta">
            Complaints are investigated by an independent reviewer — never the accused
            sheriff. Your identity stays confidential to the reviewer.
          </p>
          <Select
            value={complaintForm.category}
            onChange={(e) => setComplaintForm({ ...complaintForm, category: e.target.value })}
            options={COMPLAINT_CATEGORIES.map((c) => ({ value: c, label: c.toLowerCase().replace(/_/g, ' ') }))}
          />
          <Input
            placeholder="Describe what happened"
            value={complaintForm.description}
            onChange={(e) => setComplaintForm({ ...complaintForm, description: e.target.value })}
          />
          <Input
            placeholder="Evidence — links, refs, dates (optional)"
            value={complaintForm.evidence}
            onChange={(e) => setComplaintForm({ ...complaintForm, evidence: e.target.value })}
          />
        </div>
      </Modal>

      {/* ============================= recall petition ============================= */}
      <Modal
        open={!!recallFor} onClose={() => setRecallFor(null)}
        title={recallFor ? `Recall @${recallFor.holder.handle}?` : 'Open a recall petition'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRecallFor(null)}>Cancel</Button>
            <Button variant="secondary" disabled={!recallReason.trim()} onClick={() => void openRecall()}>Open petition</Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <p className="oi-meta">
            A recall petition opens a signature window. If enough eligible members of
            the community sign, a recall election is scheduled and the community votes
            — recall or retain. Removal is never automatic; the ballot decides.
          </p>
          <Input
            placeholder="Grounds for recall — why should the community revisit this election?"
            value={recallReason}
            onChange={(e) => setRecallReason(e.target.value)}
          />
        </div>
      </Modal>
    </ScreenStub>
  );
}
