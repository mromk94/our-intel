'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Avatar, Button, EmptyState, Input, Modal, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../../lib/api';
import { ScreenStub } from '../../../../components/screen-stub';

interface Candidacy {
  id: string; status: string; statement: string | null; createdAt: string;
  ballots: number | null;
  user: { handle: string; profile: { displayName: string | null; avatarUrl: string | null } | null };
}

interface Election {
  id: string; level: string; status: string; seats: number;
  name: string | null; description: string | null;
  country: string | null; countryIso: string | null;
  adminArea: string | null; locality: string | null;
  nominationsOpenAt: string; nominationsCloseAt: string;
  votingOpenAt: string; votingCloseAt: string;
  certifiedAt: string | null; cancelledReason: string | null;
  votingMethod: string; minParticipation: number; tieBreak: string;
  termDays: number | null; challengeWindowHours: number; challengesCloseAt: string | null;
  voterRules: { minAccountAgeDays?: number; requireVerifiedResidency?: boolean } | null;
  candidateRules: { minAccountAgeDays?: number; requireVerifiedResidency?: boolean } | null;
  candidacies: Candidacy[];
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
            </div>
          </section>

          {/* ---- viewer actions ---- */}
          {signedIn && (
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
          {!signedIn ? (
            <p className="oi-meta">Sign in to stand, vote, or challenge.</p>
          ) : null}

          {/* ---- candidates ---- */}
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
                  onClick={async () => {
                    if (!pick || !e) return;
                    if (await act(`/v1/governance/elections/${e.id}/vote`, { candidacyId: pick }, 'Ballot cast')) setPick(null);
                  }}
                >
                  Cast ballot
                </Button>
              </div>
            ) : null}
          </section>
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
                if (await act(`/v1/governance/elections/${e.id}/challenge`, { body: chBody.trim() }, 'Challenge filed — certification is paused')) {
                  setChOpen(false); setChBody('');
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
        <textarea
          className="oi-input" placeholder="Grounds — describe the integrity issue"
          style={{ minHeight: 110, resize: 'vertical' }}
          value={chBody} onChange={(ev) => setChBody(ev.target.value)}
        />
      </Modal>
    </ScreenStub>
  );
}
