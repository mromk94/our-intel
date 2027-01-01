'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Avatar, Button, EmptyState, Input, Modal, Select, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../../lib/api';
import { ScreenStub } from '../../../../components/screen-stub';

interface Candidacy {
  id: string; status: string; statement: string | null; createdAt: string;
  ballots: number | null;
  user: { handle: string; profile: { displayName: string | null; avatarUrl: string | null } | null };
}

interface Election {
  id: string; level: string; status: string; seats: number;
  kind?: 'REGULAR' | 'RECALL';
  name: string | null; description: string | null;
  country: string | null; countryIso: string | null;
  adminArea: string | null; locality: string | null;
  nominationsOpenAt: string; nominationsCloseAt: string;
  votingOpenAt: string; votingCloseAt: string;
  certifiedAt: string | null; cancelledReason: string | null; resultRef: string | null;
  tally: { version: string; computedAt: string; turnout: number; digest: string } | null;
  votingMethod: string; minParticipation: number; tieBreak: string;
  termDays: number | null; challengeWindowHours: number; challengesCloseAt: string | null;
  voterRules: { minAccountAgeDays?: number; requireVerifiedResidency?: boolean } | null;
  candidateRules: { minAccountAgeDays?: number; requireVerifiedResidency?: boolean } | null;
  candidacies: Candidacy[];
  recall?: {
    petitionRef: string; commissionRef: string | null; sheriffHandle: string;
    choices: { RECALL: number; RETAIN: number } | null;
  } | null;
  totalBallots: number | null;
  viewer: { hasVoted: boolean; candidacyId: string | null } | null;
}

const PHASE_LABEL: Record<string, string> = {
  SCHEDULED: 'Scheduled', NOMINATIONS: 'Nominations open', VOTING: 'Voting open',
  TALLYING: 'Tallying', CHALLENGED: 'Under challenge', CERTIFIED: 'Certified', CANCELLED: 'Cancelled',
};
const STATUS_TONE: Record<string, string> = {
  NOMINATIONS: 'var(--oi-warn, #d9a441)', VOTING: 'var(--oi-accent)',
  TALLYING: 'var(--oi-warn, #d9a441)', CHALLENGED: 'var(--oi-danger)',
  CERTIFIED: 'var(--oi-success, #2da56f)', SCHEDULED: 'var(--oi-text-tertiary)', CANCELLED: 'var(--oi-danger)',
};

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const nodeOf = (e: Election) => e.locality ?? e.adminArea ?? e.country ?? '—';
const rulesText = (r: Election['voterRules']) =>
  r ? [
    r.minAccountAgeDays ? `account ≥${r.minAccountAgeDays}d` : null,
    r.requireVerifiedResidency ? 'verified residency' : null,
  ].filter(Boolean).join(' · ') || 'standard rules' : 'standard rules';

/**
 * Election detail — the public rulebook, the candidate field, and the
 * member's part in it: stand during nominations, vote during the ballot
 * window, challenge a frozen tally inside the challenge window.
 */
export default function ElectionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { toast } = useToast();
  const [e, setE] = useState<Election | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [nomOpen, setNomOpen] = useState(false);
  const [statement, setStatement] = useState('');
  const [chOpen, setChOpen] = useState(false);
  const [chBody, setChBody] = useState('');
  const [chKind, setChKind] = useState('TALLY_DISCREPANCY');
  const [chEvidence, setChEvidence] = useState('');
  const [confirm, setConfirm] = useState<Candidacy | null>(null);
  const [confirmRecall, setConfirmRecall] = useState<'RECALL' | 'RETAIN' | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyCode, setVerifyCode] = useState('');
  const [verified, setVerified] = useState<{ counted: boolean; candidacyId: string } | null>(null);

  useEffect(() => setSignedIn(!!getToken()), []);

  const load = useCallback(() => {
    void api.get<Election>(`/v1/governance/elections/${id}`).then((r) => {
      if (r.ok && r.data) setE(r.data); else setErr(r.error ?? 'Election unavailable');
    });
  }, [id]);
  useEffect(load, [load]);

  const act = async (path: string, body: unknown, ok: string) => {
    const r = await api.post(path, body);
    if (r.ok) { toast(ok, 'success'); load(); return true; }
    toast(r.error ?? 'Failed', 'error');
    return false;
  };

  const castBallot = async () => {
    if (!confirm || !e) return;
    const r = await api.post<{ cast: boolean; receipt: string }>(
      `/v1/governance/elections/${e.id}/vote`, { candidacyId: confirm.id });
    if (!r.ok || !r.data) return toast(r.error ?? 'Ballot rejected', 'error');
    setReceipt(r.data.receipt);
    setConfirm(null); setPick(null);
    toast('Ballot cast', 'success');
    load();
  };

  const castRecall = async (choice: 'RECALL' | 'RETAIN') => {
    if (!e) return;
    const r = await api.post<{ cast: boolean; receipt: string }>(
      `/v1/governance/elections/${e.id}/vote`, { recallChoice: choice });
    if (!r.ok || !r.data) return toast(r.error ?? 'Ballot rejected', 'error');
    setReceipt(r.data.receipt);
    setConfirmRecall(null);
    toast('Ballot cast', 'success');
    load();
  };

  const verifyReceipt = async () => {
    if (!e || !verifyCode.trim()) return;
    const r = await api.get<{ counted: boolean; candidacyId: string }>(
      `/v1/governance/elections/${e.id}/receipt?code=${encodeURIComponent(verifyCode.trim())}`);
    if (!r.ok) { setVerified(null); return toast(r.error ?? 'No ballot matches that receipt', 'error'); }
    setVerified(r.data ?? null);
  };

  const voting = e?.status === 'VOTING';
  const nominating = e?.status === 'NOMINATIONS';
  const tallied = !!e && !['SCHEDULED', 'NOMINATIONS', 'VOTING'].includes(e.status);
  const challengeable = !!e && ['TALLYING', 'CHALLENGED'].includes(e.status) &&
    (!e.challengesCloseAt || new Date(e.challengesCloseAt) > new Date());
  const maxBallots = e?.totalBallots ?? 0;

  return (
    <ScreenStub
      title={e?.name ?? 'Community election'}
      purpose={e ? `${nodeOf(e)} · ${e.level.toLowerCase()} jurisdiction · ${e.seats} seat${e.seats > 1 ? 's' : ''}` : 'Loading…'}
    >
      {err && !e && <EmptyState title="Election not found" body={err} />}
      {e && (
        <div style={{ display: 'grid', gap: 'var(--oi-space-5)' }}>
          {/* ---- status + timeline ---- */}
          <section className="oi-card" style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="oi-badge" style={{ color: STATUS_TONE[e.status], borderColor: 'currentColor' }}>
                {PHASE_LABEL[e.status] ?? e.status}
              </span>
              {e.status === 'CANCELLED' && e.cancelledReason ? (
                <span className="oi-meta">{e.cancelledReason}</span>
              ) : null}
              {e.certifiedAt ? <span className="oi-meta">certified {fmt(e.certifiedAt)}</span> : null}
              {e.resultRef ? <span className="oi-meta" style={{ fontFamily: 'monospace' }}>result {e.resultRef}</span> : null}
            </div>
            {e.description ? <p className="oi-body" style={{ margin: 0 }}>{e.description}</p> : null}
            <div className="oi-meta" style={{ display: 'grid', gap: 4 }}>
              <span>Nominations {fmt(e.nominationsOpenAt)} → {fmt(e.nominationsCloseAt)}</span>
              <span>Voting {fmt(e.votingOpenAt)} → {fmt(e.votingCloseAt)}</span>
              {e.challengesCloseAt ? <span>Challenges close {fmt(e.challengesCloseAt)}</span> : null}
            </div>
          </section>

          {/* ---- the public rulebook ---- */}
          <section className="oi-card">
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 8 }}>RULEBOOK</div>
            <div className="oi-meta" style={{ display: 'grid', gap: 4 }}>
              <span>Method: {e.votingMethod === 'APPROVAL' ? 'approval voting' : 'plurality'}{e.minParticipation ? ` · quorum ${e.minParticipation} ballots` : ''}</span>
              <span>Ties: {e.tieBreak === 'OLDEST_ACCOUNT' ? 'oldest account wins' : 'earliest candidacy wins'}</span>
              <span>Term: {e.termDays ?? 'standard'} days · challenge window {e.challengeWindowHours}h</span>
              <span>Voters: {rulesText(e.voterRules)} · Candidates: {rulesText(e.candidateRules)}</span>
              {e.tally ? (
                <span style={{ fontFamily: 'monospace', fontSize: 11 }}>
                  Tally {e.tally.version} · {e.tally.turnout} ballots · digest {e.tally.digest.slice(0, 16)}…
                </span>
              ) : null}
            </div>
          </section>

          {/* ---- recall context ---- */}
          {e.kind === 'RECALL' && e.recall ? (
            <section className="oi-card" style={{ borderLeft: '3px solid var(--oi-danger)' }}>
              <div className="oi-caption" style={{ color: 'var(--oi-danger)', marginBottom: 6 }}>RECALL VOTE</div>
              <p className="oi-body" style={{ margin: 0, fontSize: 14 }}>
                Should <strong>@{e.recall.sheriffHandle}</strong> be recalled as community sheriff?
              </p>
              <div className="oi-meta" style={{ marginTop: 6 }}>
                Petition {e.recall.petitionRef}
                {e.recall.commissionRef ? ` · commission ${e.recall.commissionRef}` : ''}
              </div>
              {e.recall.choices ? (
                <div className="oi-meta" style={{ marginTop: 8, fontVariantNumeric: 'tabular-nums' }}>
                  {e.recall.choices.RECALL} recall · {e.recall.choices.RETAIN} retain
                  {e.status === 'CERTIFIED'
                    ? ` — ${e.recall.choices.RECALL > e.recall.choices.RETAIN ? 'sheriff removed' : 'sheriff retained'}`
                    : ''}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* ---- viewer actions ---- */}
          {signedIn && e.kind !== 'RECALL' && (
            <section className="oi-card" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              {nominating && !e.viewer?.candidacyId ? (
                <Button size="sm" onClick={() => setNomOpen(true)}>Stand as a candidate</Button>
              ) : null}
              {nominating && e.viewer?.candidacyId ? (
                <>
                  <span className="oi-meta">You are a candidate.</span>
                  <Button size="sm" variant="ghost" onClick={() => void act(`/v1/governance/elections/${e.id}/withdraw`, {}, 'Candidacy withdrawn')}>
                    Withdraw
                  </Button>
                </>
              ) : null}
              {voting && !e.viewer?.hasVoted ? (
                <span className="oi-meta">Pick a candidate below, then cast your ballot.</span>
              ) : null}
              {voting && e.viewer?.hasVoted ? <span className="oi-meta">Your ballot is in — tallies publish after close.</span> : null}
              {challengeable && e.viewer?.hasVoted ? (
                <Button size="sm" variant="secondary" onClick={() => setChOpen(true)}>Challenge this tally</Button>
              ) : null}
              {!signedIn ? null : null}
            </section>
          )}
          {signedIn && e.kind === 'RECALL' && voting && (
            <section className="oi-card" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              {!e.viewer?.hasVoted ? (
                <>
                  <span className="oi-meta">Your recall ballot is secret — the choice never attaches to your account.</span>
                  <Button size="sm" variant="danger" onClick={() => setConfirmRecall('RECALL')}>Vote to recall</Button>
                  <Button size="sm" variant="secondary" onClick={() => setConfirmRecall('RETAIN')}>Vote to retain</Button>
                </>
              ) : (
                <span className="oi-meta">Your ballot is in — the outcome publishes after close.</span>
              )}
              {challengeable && e.viewer?.hasVoted ? (
                <Button size="sm" variant="secondary" onClick={() => setChOpen(true)}>Challenge this tally</Button>
              ) : null}
            </section>
          )}
          {!signedIn ? (
            <p className="oi-meta">Sign in to stand, vote, or challenge.</p>
          ) : null}

          {/* ---- candidates ---- */}
          {e.kind !== 'RECALL' && (
          <section style={{ display: 'grid', gap: 'var(--oi-space-4)' }}>
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)' }}>
              CANDIDATES{e.candidacies.length ? ` (${e.candidacies.length})` : ''}
              {tallied && e.totalBallots !== null ? ` — ${e.totalBallots} ballots` : ''}
            </div>
            {e.candidacies.length === 0 && <EmptyState title="No candidates yet" body="The field is open — eligible members can stand during nominations." />}
            {e.candidacies.map((c) => {
              const winner = e.status === 'CERTIFIED' && (c.ballots ?? 0) > 0 &&
                e.candidacies.filter((x) => (x.ballots ?? 0) >= (c.ballots ?? 0)).length <= e.seats;
              const selectable = voting && !e.viewer?.hasVoted && ['NOMINATED', 'ACCEPTED'].includes(c.status);
              return (
                <article key={c.id} className="oi-card" style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                  {selectable ? (
                    <input
                      type="radio" name="ballot" checked={pick === c.id}
                      onChange={() => setPick(c.id)} style={{ marginTop: 6 }}
                      aria-label={`Vote for @${c.user.handle}`}
                    />
                  ) : null}
                  <Avatar name={c.user.profile?.displayName ?? c.user.handle} src={c.user.profile?.avatarUrl ?? undefined} size={40} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                      <Link href={`/u/${c.user.handle}`} style={{ fontWeight: 600, fontSize: 14 }}>
                        @{c.user.handle}
                      </Link>
                      {winner ? <span className="oi-badge" style={{ color: 'var(--oi-success, #2da56f)', borderColor: 'currentColor' }}>elected</span> : null}
                      {['WITHDRAWN', 'DISQUALIFIED'].includes(c.status) ? (
                        <span className="oi-badge">{c.status.toLowerCase()}</span>
                      ) : null}
                      {c.ballots !== null ? (
                        <span className="oi-meta" style={{ marginLeft: 'auto', fontVariantNumeric: 'tabular-nums' }}>
                          {c.ballots} vote{c.ballots === 1 ? '' : 's'}
                          {maxBallots ? ` (${Math.round((c.ballots / maxBallots) * 100)}%)` : ''}
                        </span>
                      ) : null}
                    </div>
                    {c.user.profile?.displayName ? <div className="oi-meta">{c.user.profile.displayName}</div> : null}
                    {c.statement ? <p className="oi-body" style={{ margin: '6px 0 0', fontSize: 14 }}>{c.statement}</p> : null}
                  </div>
                </article>
              );
            })}
            {voting && !e.viewer?.hasVoted ? (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button
                  disabled={!pick}
                  onClick={() => setConfirm(e.candidacies.find((c) => c.id === pick) ?? null)}
                >
                  Cast ballot
                </Button>
              </div>
            ) : null}
            {tallied ? (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button size="sm" variant="ghost" onClick={() => { setVerifyOpen(true); setVerified(null); setVerifyCode(''); }}>
                  Verify a ballot receipt
                </Button>
              </div>
            ) : null}
          </section>
          )}
        </div>
      )}

      {/* ---- nominate ---- */}
      <Modal
        open={nomOpen} onClose={() => setNomOpen(false)} title="Stand as a candidate"
        footer={
          <>
            <Button variant="ghost" onClick={() => setNomOpen(false)}>Cancel</Button>
            <Button onClick={async () => {
              if (!e) return;
              if (await act(`/v1/governance/elections/${e.id}/nominate`, { statement: statement.trim() || undefined }, 'You are on the ballot')) {
                setNomOpen(false); setStatement('');
              }
            }}>Stand</Button>
          </>
        }
      >
        <p className="oi-meta" style={{ marginBottom: 10 }}>
          Self-nomination — the community sees your statement on the ballot.
        </p>
        <textarea
          className="oi-input" placeholder="Statement (optional) — why you're standing"
          style={{ minHeight: 110, resize: 'vertical' }}
          value={statement} onChange={(ev) => setStatement(ev.target.value)}
        />
      </Modal>

      {/* ---- ballot confirmation ---- */}
      <Modal
        open={!!confirm} onClose={() => setConfirm(null)} title="Confirm your ballot"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>Go back</Button>
            <Button onClick={() => void castBallot()}>Cast my ballot</Button>
          </>
        }
      >
        <p className="oi-body" style={{ fontSize: 15 }}>
          You are voting for <strong>@{confirm?.user.handle}</strong>
          {confirm?.user.profile?.displayName ? ` (${confirm.user.profile.displayName})` : ''}.
        </p>
        <p className="oi-meta" style={{ marginTop: 10 }}>
          This is final — ballots cannot be changed or withdrawn. Your choice is stored
          anonymously; you will receive a one-time receipt to verify it was counted.
        </p>
      </Modal>

      {/* ---- recall ballot confirmation ---- */}
      <Modal
        open={!!confirmRecall} onClose={() => setConfirmRecall(null)}
        title={confirmRecall === 'RECALL' ? 'Confirm recall vote' : 'Confirm retain vote'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmRecall(null)}>Go back</Button>
            <Button variant={confirmRecall === 'RECALL' ? 'danger' : 'primary'} onClick={() => void castRecall(confirmRecall!)}>
              Cast my ballot
            </Button>
          </>
        }
      >
        <p className="oi-body" style={{ fontSize: 15 }}>
          {confirmRecall === 'RECALL'
            ? <>You are voting to <strong>remove</strong> this community sheriff from office.</>
            : <>You are voting to <strong>retain</strong> this community sheriff.</>}
        </p>
        <p className="oi-meta" style={{ marginTop: 10 }}>
          Final and anonymous — your choice is never attached to your account. You will
          receive a one-time receipt to verify the ballot was counted.
        </p>
      </Modal>

      {/* ---- participation receipt (shown once) ---- */}
      <Modal
        open={!!receipt} onClose={() => setReceipt(null)} title="Your ballot receipt"
        footer={<Button onClick={() => setReceipt(null)}>Done</Button>}
      >
        <p className="oi-meta" style={{ marginBottom: 10 }}>
          Your ballot was counted. Save this receipt — it is the only way to verify
          inclusion later, and it cannot be recovered. Anyone holding it can see the
          ballot it proves, so keep it private.
        </p>
        <code style={{
          display: 'block', padding: 12, borderRadius: 'var(--oi-radius-md)',
          background: 'var(--oi-bg-secondary)', fontSize: 13, wordBreak: 'break-all',
          userSelect: 'all',
        }}>{receipt}</code>
      </Modal>

      {/* ---- receipt verification ---- */}
      <Modal
        open={verifyOpen} onClose={() => setVerifyOpen(false)} title="Verify a ballot receipt"
        footer={
          <>
            <Button variant="ghost" onClick={() => setVerifyOpen(false)}>Close</Button>
            <Button disabled={!verifyCode.trim()} onClick={() => void verifyReceipt()}>Verify</Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 10 }}>
          <p className="oi-meta">Paste a ballot receipt code to confirm the ballot is in the tally set.</p>
          <Input placeholder="Receipt code" value={verifyCode} onChange={(ev) => setVerifyCode(ev.target.value)} />
          {verified ? (
            <p className="oi-meta" style={{ color: 'var(--oi-success, #2da56f)' }}>
              Counted — ballot for candidacy {verified.candidacyId.slice(0, 8)}… is in this election's tally.
            </p>
          ) : null}
        </div>
      </Modal>

      {/* ---- challenge ---- */}
      <Modal
        open={chOpen} onClose={() => setChOpen(false)} title="Challenge the tally"
        footer={
          <>
            <Button variant="ghost" onClick={() => setChOpen(false)}>Cancel</Button>
            <Button
              disabled={chBody.trim().length < 4}
              onClick={async () => {
                if (!e) return;
                if (await act(`/v1/governance/elections/${e.id}/challenge`, {
                  kind: chKind, body: chBody.trim(), evidence: chEvidence.trim() || undefined,
                }, 'Challenge filed — certification is paused')) {
                  setChOpen(false); setChBody(''); setChEvidence(''); setChKind('TALLY_DISCREPANCY');
                }
              }}
            >File challenge</Button>
          </>
        }
      >
        <p className="oi-meta" style={{ marginBottom: 10 }}>
          Voters may challenge a frozen tally until {e ? fmt(e.challengesCloseAt) : 'the window closes'}.
          An upheld challenge cancels the election; a rejected one resumes certification.
        </p>
        <div style={{ display: 'grid', gap: 10 }}>
          <Select
            value={chKind} onChange={(ev) => setChKind(ev.target.value)} aria-label="Challenge grounds"
            options={[
              { value: 'TALLY_DISCREPANCY', label: 'Tally discrepancy' },
              { value: 'VOTING_IRREGULARITY', label: 'Voting irregularities' },
              { value: 'SUSPECTED_MANIPULATION', label: 'Suspected manipulation' },
              { value: 'ELIGIBILITY_DISPUTE', label: 'Eligibility dispute' },
              { value: 'CANDIDACY_DISQUALIFICATION', label: 'Candidate disqualification' },
              { value: 'PROCEDURAL_VIOLATION', label: 'Procedural violation' },
            ]}
          />
          <textarea
            className="oi-input" placeholder="Grounds — describe the integrity issue"
            style={{ minHeight: 90, resize: 'vertical' }}
            value={chBody} onChange={(ev) => setChBody(ev.target.value)}
          />
          <textarea
            className="oi-input" placeholder="Evidence (optional) — links, report ids, observations"
            style={{ minHeight: 60, resize: 'vertical' }}
            value={chEvidence} onChange={(ev) => setChEvidence(ev.target.value)}
          />
        </div>
      </Modal>
    </ScreenStub>
  );
}
