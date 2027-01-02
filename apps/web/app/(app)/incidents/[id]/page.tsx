'use client';

import { use, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Avatar, Button, CommentItem, EmptyState, FilterChip, SkeletonCard, VerificationBadge,
} from '@our-intel/ui';
import type { CommentData } from '@our-intel/ui';
import type { VerificationStatus } from '@our-intel/shared-types';
import { api, getToken } from '../../../../lib/api';
import { friendlyError } from '../../../../lib/plain';
import { say } from '../../../../lib/delight';
import { ReportDialog } from '../../../../components/report-dialog';
import {
  IAlert, IBolt, ICheck, ICheckCircle, IClock, IEvidence, IFlag, IMessages, IPin, IShare,
} from '../../../../components/icons';

/* ------------------------------------------------------------------ types */

type IncidentStatus = 'UNKNOWN' | 'DEVELOPING' | 'ACTIVE' | 'RESOLVED' | 'CLOSED';
type Frequency = 'INSTANT' | 'DIGEST' | 'MUTED';

interface RoomEvidence {
  id: string; kind: string; url: string; note: string | null; status: string;
  submittedAt: string; submittedBy: string | null; reviewStatus: string;
}
interface RoomReport {
  id: string; publicRef: string; title: string | null; excerpt: string;
  reportType: string; verificationStatus: VerificationStatus; incidentStatus: string;
  publishedAt: string | null; eventAt: string | null;
  contributor: { handle: string; displayName: string | null } | null;
  place: string | null;
  evidence: RoomEvidence[];
  media: { id: string; kind: string; url: string; thumbnailUrl: string | null }[];
  updates: { id: string; body: string; createdAt: string; by: string }[];
}
interface TimelineEntry {
  kind: 'REPORT' | 'REPORT_UPDATE' | 'INCIDENT_UPDATE' | 'STATUS';
  at: string | null; eventAt?: string | null;
  contributor: string | null; title: string | null; body: string | null;
  reportRef?: string; verificationStatus?: string; reviewStatus?: string;
  attachments?: number; status?: { from?: string; to?: string };
}
interface Room {
  incident: {
    id: string; publicRef: string; title: string; summary: string | null;
    status: IncidentStatus; startedAt: string; resolvedAt: string | null;
    category: { key: string; label: string } | null;
    place: string; country: { iso2: string; name: string } | null;
    adminArea: { name: string } | null;
    locations: { id: string; label: string | null }[];
  };
  stats: {
    reports: number; contributors: number; evidence: number; updates: number;
    comments: number; followers: number; verifiedPct: number;
  };
  verification: { mix: Record<string, number>; verifiedPct: number };
  originalReport: RoomReport | null;
  reports: RoomReport[];
  timeline: TimelineEntry[];
  viewer: { following: boolean; frequency: Frequency | null };
  restricted: boolean;
}
interface ApiComment {
  id: string; body: string; createdAt: string; parentId?: string | null;
  author: { handle: string; profile?: { displayName?: string | null; avatarUrl?: string | null } | null };
  reactionCounts?: Record<string, number>; viewerReactions?: string[];
  replyCount?: number; _count?: { replies: number }; replies?: ApiComment[];
  authoredVia?: string; authorAgent?: { id: string; name: string } | null;
}

const STATUS_META: Record<IncidentStatus, { label: string; cls: string; note: string }> = {
  UNKNOWN: { label: 'Unclassified', cls: 'unknown', note: 'Situation not yet classified.' },
  DEVELOPING: { label: 'Developing', cls: 'developing', note: 'Reports are still coming in — details may change.' },
  ACTIVE: { label: 'Active', cls: 'active', note: 'Ongoing situation with recent confirmed activity.' },
  RESOLVED: { label: 'Resolved', cls: 'resolved', note: 'This incident has been marked resolved.' },
  CLOSED: { label: 'Closed', cls: 'closed', note: 'This room is archived.' },
};

const FREQ_LABEL: Record<Frequency, string> = {
  INSTANT: 'Instant', DIGEST: 'Hourly digest', MUTED: 'Muted',
};

const relTime = (iso?: string | null) => {
  if (!iso) return '—';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

const VIA_LABEL: Record<string, string> = {
  AI_ASSISTED: 'AI-assisted',
  AI_PREPARED_HUMAN_APPROVED: 'AI-assisted · human-approved',
  AGENT_SUBMITTED: 'AI agent · delegated',
  AGENT_SCHEDULED: 'AI agent · scheduled',
};

const attributionFor = (
  via: string | undefined, agent: { id: string; name: string } | null | undefined,
) => {
  if (!via || via === 'HUMAN') return undefined;
  const base = VIA_LABEL[via] ?? 'AI-assisted';
  return agent
    ? { text: `${base} · ${agent.name}`, href: `/connect/agents/${agent.id}` }
    : { text: base };
};

const toCommentData = (c: ApiComment): CommentData => ({
  id: c.id,
  author: {
    name: c.author.profile?.displayName ?? `@${c.author.handle}`,
    handle: c.author.handle,
    avatarUrl: c.author.profile?.avatarUrl,
  },
  relativeTime: relTime(c.createdAt),
  text: c.body,
  reactionCounts: c.reactionCounts,
  viewerReactions: c.viewerReactions,
  replyCount: c.replyCount ?? c._count?.replies,
  replies: c.replies?.map(toCommentData),
  attribution: attributionFor(c.authoredVia, c.authorAgent),
});

const SECTIONS = [
  { id: 'timeline', label: 'Timeline' },
  { id: 'reports', label: 'Reports' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'discussion', label: 'Discussion' },
];

/** Incident Room — one continuously updated workspace per incident (Prompt 16). */
export default function IncidentRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [room, setRoom] = useState<Room | null>(null);
  const [comments, setComments] = useState<ApiComment[]>([]);
  const [commentCursor, setCommentCursor] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [loadingReplies, setLoadingReplies] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [section, setSection] = useState('timeline');
  const [flagId, setFlagId] = useState<string | null>(null);
  const [flagNote, setFlagNote] = useState(false);
  // Post-mount gate — reading getToken() during render diverges SSR/client.
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(!!getToken()), []);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mySeq = ++seq.current;
    const [r, c] = await Promise.all([
      api.get<Room>(`/v1/incidents/${id}/room`),
      api.get<{ items: ApiComment[]; meta?: { nextCursor?: string | null } }>(`/v1/incidents/${id}/comments`),
    ]);
    if (mySeq !== seq.current) return; // stale response
    if (r.ok && r.data) setRoom(r.data);
    else setError(friendlyError(r.error, "We couldn't find that incident room."));
    if (c.ok && c.data) {
      setComments(c.data.items);
      setCommentCursor(c.data.meta?.nextCursor ?? null);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  // Continuously updated — re-sync when the tab regains focus.
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [load]);

  // Track which section is in view for the floating nav.
  useEffect(() => {
    const obs = new IntersectionObserver(
      (es) => es.forEach((e) => e.isIntersecting && setSection(e.target.id.replace('room-', ''))),
      { rootMargin: '-30% 0px -60% 0px' },
    );
    SECTIONS.forEach((s) => { const el = document.getElementById(`room-${s.id}`); if (el) obs.observe(el); });
    return () => obs.disconnect();
  }, [room]);

  const flash = (msg: string) => { setNotice(msg); setTimeout(() => setNotice(null), 3000); };

  const follow = async (freq?: Frequency) => {
    if (!signedIn || !room) return;
    const f = freq ?? room.viewer.frequency ?? 'INSTANT';
    const r = await api.post<{ following: boolean; frequency: Frequency }>(
      `/v1/incidents/${id}/follow`, { frequency: f },
    );
    if (r.ok) setRoom({ ...room, viewer: { following: true, frequency: f } });
  };

  const unfollow = async () => {
    if (!room) return;
    const r = await api.del(`/v1/incidents/${id}/follow`);
    if (r.ok) setRoom({ ...room, viewer: { following: false, frequency: null } });
  };

  const share = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/incidents/${room?.incident.publicRef ?? id}`);
      flash('Room link copied');
    } catch { /* clipboard unavailable */ }
  };

  // ---- comments (same thread mechanics as intel detail) --------------------

  const patchComment = useCallback((cid: string, fn: (c: ApiComment) => ApiComment) => {
    const walk = (c: ApiComment): ApiComment =>
      c.id === cid ? fn(c) : { ...c, replies: c.replies?.map(walk) };
    setComments((prev) => prev.map(walk));
  }, []);

  const postComment = async () => {
    const body = draft.trim();
    if (!body) return;
    const r = await api.post<ApiComment>(`/v1/incidents/${id}/comments`, { body });
    if (r.ok && r.data) {
      setComments((prev) => [r.data!, ...prev]);
      setDraft('');
    }
  };

  /** Inline reply from inside the comment row — never scrolls the user up. */
  const postReply = async (parentId: string, body: string): Promise<boolean> => {
    const r = await api.post<ApiComment>(`/v1/incidents/${id}/comments`, { body, parentId });
    if (r.ok && r.data) {
      patchComment(parentId, (c) => ({
        ...c,
        replies: [...(c.replies ?? []), r.data!],
        replyCount: (c.replyCount ?? c._count?.replies ?? 0) + 1,
      }));
      return true;
    }
    return false;
  };

  const loadMoreComments = async () => {
    const r = await api.get<{ items: ApiComment[]; meta?: { nextCursor?: string | null } }>(
      `/v1/incidents/${id}/comments?cursor=${commentCursor}`,
    );
    if (r.ok && r.data) {
      setComments((prev) => [...prev, ...r.data!.items]);
      setCommentCursor(r.data.meta?.nextCursor ?? null);
    }
  };

  const reactComment = (cid: string, kind: string) => {
    if (!signedIn) return;
    const before = comments;
    patchComment(cid, (c) => {
      const mine = new Set(c.viewerReactions ?? []);
      const counts = { ...(c.reactionCounts ?? {}) };
      if (mine.has(kind)) { mine.delete(kind); counts[kind] = Math.max(0, (counts[kind] ?? 1) - 1); }
      else { mine.add(kind); counts[kind] = (counts[kind] ?? 0) + 1; }
      return { ...c, viewerReactions: [...mine], reactionCounts: counts };
    });
    const target = (function find(list: ApiComment[]): ApiComment | undefined {
      for (const c of list) { if (c.id === cid) return c; const r = find(c.replies ?? []); if (r) return r; }
    })(comments);
    const wasActive = target?.viewerReactions?.includes(kind) ?? false;
    void (wasActive
      ? api.del(`/v1/comments/${cid}/reactions/${kind}`)
      : api.put(`/v1/comments/${cid}/reactions/${kind}`)
    ).then((r) => { if (!r.ok) setComments(before); });
  };

  const loadReplies = async (cid: string) => {
    if (loadingReplies.has(cid)) return;
    setLoadingReplies((s) => new Set(s).add(cid));
    try {
      const r = await api.get<{ items: ApiComment[] }>(`/v1/comments/${cid}/replies`);
      if (r.ok && r.data) {
        const seen = new Set<string>();
        const collect = (list?: ApiComment[]) => list?.forEach((c) => { seen.add(c.id); collect(c.replies); });
        collect(comments);
        patchComment(cid, (c) => ({
          ...c,
          replies: [...(c.replies ?? []), ...r.data!.items.filter((x) => !seen.has(x.id))],
        }));
      }
    } finally {
      setLoadingReplies((s) => { const n = new Set(s); n.delete(cid); return n; });
    }
  };

  /* ------------------------------------------------------------------ render */

  if (error) {
    return (
      <main className="oi-page-enter" style={{ maxWidth: 'var(--oi-container-md)', margin: '0 auto', padding: '0 var(--oi-page-gutter)' }}>
        <EmptyState title="Incident room unavailable" body={error} />
      </main>
    );
  }
  if (!room) {
    return (
      <main className="oi-page-enter" style={{ maxWidth: 'var(--oi-container-md)', margin: '0 auto', padding: '0 var(--oi-page-gutter)' }}>
        <div className="oi-stack" style={{ marginTop: 'var(--oi-space-6)' }}>{[0, 1, 2].map((i) => <SkeletonCard key={i} />)}</div>
      </main>
    );
  }

  const sm = STATUS_META[room.incident.status] ?? STATUS_META.UNKNOWN;
  const allEvidence = room.reports.flatMap((r) => r.evidence.map((e) => ({ ...e, reportRef: r.publicRef })));
  const allMedia = room.reports.flatMap((r) => r.media.map((m) => ({ ...m, reportRef: r.publicRef })));

  return (
    <main className="oi-page-enter oi-room" style={{ maxWidth: 'var(--oi-container-md)', margin: '0 auto', padding: '0 var(--oi-page-gutter) var(--oi-space-8)' }}>
      {notice && <div className="oi-toast" role="status">{notice}</div>}

      {/* ---------- immersive header ---------- */}
      <header className="oi-room-hero">
        <div className="oi-room-hero__top">
          <span className={`oi-room-status oi-room-status--${sm.cls}`}>
            <IAlert size={13} /> {sm.label}
          </span>
          <span className="oi-room-hero__ref">{room.incident.publicRef}</span>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            <Button variant="ghost" onClick={() => void share()} aria-label="Copy room link">
              <IShare size={15} /> Share
            </Button>
            {signedIn && room.viewer.following ? (
              <Button variant="primary" onClick={() => void unfollow()}>
                <ICheck size={15} /> Following · {FREQ_LABEL[room.viewer.frequency ?? 'INSTANT']}
              </Button>
            ) : signedIn ? (
              <Button variant="primary" onClick={() => void follow()}>
                <IFlag size={15} /> Follow room
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => { window.location.href = '/login'; }}>
                <IFlag size={15} /> Sign in to follow
              </Button>
            )}
          </div>
        </div>

        <h1 className="oi-room-hero__title">{room.incident.title}</h1>
        <p className="oi-room-hero__meta">
          {room.incident.place}
          {room.incident.category ? ` · ${room.incident.category.label}` : ''}
          {' · '}started {relTime(room.incident.startedAt)}
          {room.incident.resolvedAt ? ` · resolved ${relTime(room.incident.resolvedAt)}` : ''}
        </p>
        {room.incident.summary && <p className="oi-room-hero__summary">{room.incident.summary}</p>}

        {/* Verification honesty — never dress unverified as emergency. */}
        <div className="oi-room-hero__verify">
          <ICheckCircle size={15} />
          {room.stats.reports === 0
            ? 'No reports attached yet.'
            : room.verification.verifiedPct > 0
              ? `${room.verification.verifiedPct}% of attached reports are verified or corroborated.`
              : 'Reports attached are still awaiting verification.'}
          {' '}{sm.note}
        </div>

        {room.restricted && (
          <div className="oi-room-hero__restricted" role="note">
            This incident's country is outside your access — some content may be withheld by regional policy.
          </div>
        )}

        {signedIn && room.viewer.following && (
          <div className="oi-room-freq" role="radiogroup" aria-label="Notification frequency">
            <span className="oi-meta">Notify me:</span>
            {(['INSTANT', 'DIGEST', 'MUTED'] as Frequency[]).map((f) => (
              <FilterChip
                key={f} role="radio" aria-checked={room.viewer.frequency === f}
                active={room.viewer.frequency === f}
                onClick={() => void follow(f)}
              >
                {FREQ_LABEL[f]}
              </FilterChip>
            ))}
          </div>
        )}
      </header>

      {/* ---------- compact stats ---------- */}
      <div className="oi-room-stats">
        {[
          ['Reports', room.stats.reports],
          ['Contributors', room.stats.contributors],
          ['Evidence', room.stats.evidence],
          ['Updates', room.stats.updates],
          ['Discussion', room.stats.comments],
          ['Followers', room.stats.followers],
        ].map(([label, n]) => (
          <div key={label} className="oi-room-stat">
            <strong>{n}</strong><span>{label}</span>
          </div>
        ))}
      </div>

      {/* ---------- floating section nav ---------- */}
      <nav className="oi-room-nav" aria-label="Room sections">
        {SECTIONS.map((s) => (
          <a
            key={s.id}
            href={`#room-${s.id}`}
            className={section === s.id ? 'on' : ''}
            onClick={(e) => {
              e.preventDefault();
              document.getElementById(`room-${s.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            {s.label}
          </a>
        ))}
      </nav>

      {/* ---------- timeline ---------- */}
      <section id="room-timeline" className="oi-room-sec">
        <h2 className="oi-room-sec__h"><IClock size={15} /> Timeline</h2>
        {room.timeline.length === 0 && <p className="oi-caption">Nothing recorded yet.</p>}
        <ol className="oi-room-tl">
          {room.timeline.map((t, i) => (
            <li key={i} className={`oi-room-tl__row oi-room-tl__row--${t.kind.toLowerCase()}`}>
              <span className="oi-room-tl__dot" aria-hidden />
              <div className="oi-room-tl__card">
                <div className="oi-room-tl__head">
                  <span className="oi-room-tl__kind">
                    {t.kind === 'REPORT' ? 'Report filed' : t.kind === 'REPORT_UPDATE' ? 'Report update'
                      : t.kind === 'INCIDENT_UPDATE' ? 'Room update' : 'Status change'}
                  </span>
                  <span className="oi-room-tl__when">
                    submitted {relTime(t.at)}
                    {t.eventAt ? ` · occurred ${relTime(t.eventAt)}` : ''}
                  </span>
                </div>
                {t.status && (
                  <p className="oi-room-tl__body">
                    Status moved <strong>{t.status.from?.toLowerCase() ?? '—'}</strong> → <strong>{t.status.to?.toLowerCase() ?? '—'}</strong>
                  </p>
                )}
                {t.title && <p className="oi-room-tl__title">{t.title}</p>}
                {t.body && <p className="oi-room-tl__body">{t.body}</p>}
                <div className="oi-room-tl__foot">
                  {t.contributor && <span>{t.contributor}</span>}
                  {t.reportRef && (
                    <Link href={`/intel/${t.reportRef}`} className="oi-room-tl__ref">{t.reportRef}</Link>
                  )}
                  {typeof t.attachments === 'number' && t.attachments > 0 && (
                    <span><IEvidence size={12} /> {t.attachments} attachments</span>
                  )}
                  {t.reviewStatus && t.kind === 'REPORT' && (
                    <VerificationBadge status={t.reviewStatus as VerificationStatus} compact />
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* ---------- reports ---------- */}
      <section id="room-reports" className="oi-room-sec">
        <h2 className="oi-room-sec__h"><IPin size={15} /> Attached reports</h2>
        {room.originalReport && (
          <Link href={`/intel/${room.originalReport.publicRef}`} className="oi-room-report oi-room-report--origin">
            <span className="oi-room-report__tag"><IBolt size={12} /> Original report</span>
            <strong>{room.originalReport.title ?? room.originalReport.excerpt.slice(0, 90)}</strong>
            <span className="oi-room-report__meta">
              {room.originalReport.publicRef}
              {room.originalReport.contributor
                ? ` · ${room.originalReport.contributor.displayName ?? '@' + room.originalReport.contributor.handle}`
                : ' · Anonymous'}
              {' · '}{relTime(room.originalReport.publishedAt)}
            </span>
            <VerificationBadge status={room.originalReport.verificationStatus} compact />
          </Link>
        )}
        <div className="oi-stack">
          {room.reports.slice(room.originalReport ? 1 : 0).map((r) => (
            <Link key={r.id} href={`/intel/${r.publicRef}`} className="oi-room-report">
              <div className="oi-room-report__row">
                <strong>{r.title ?? r.excerpt.slice(0, 90)}</strong>
                <VerificationBadge status={r.verificationStatus} compact />
              </div>
              <span className="oi-room-report__meta">
                {r.publicRef}
                {r.contributor ? ` · ${r.contributor.displayName ?? '@' + r.contributor.handle}` : ' · Anonymous'}
                {r.place ? ` · ${r.place}` : ''}
                {' · '}{relTime(r.publishedAt)}
                {r.eventAt ? ` · occurred ${relTime(r.eventAt)}` : ''}
              </span>
            </Link>
          ))}
        </div>
      </section>

      {/* ---------- evidence + media ---------- */}
      <section id="room-evidence" className="oi-room-sec">
        <h2 className="oi-room-sec__h"><IEvidence size={15} /> Evidence &amp; media</h2>
        {allEvidence.length === 0 && allMedia.length === 0 && (
          <p className="oi-caption">No evidence attached yet.</p>
        )}
        <div className="oi-stack">
          {allEvidence.map((e) => (
            <div key={e.id} className="oi-room-ev">
              <span className="oi-room-ev__kind">{e.kind.toLowerCase()}</span>
              <div className="oi-room-ev__main">
                <a href={e.url} target="_blank" rel="noreferrer">{e.note ?? e.url.slice(0, 80)}</a>
                <span className="oi-room-ev__meta">
                  {e.submittedBy ? `by ${e.submittedBy} · ` : ''}{relTime(e.submittedAt)}
                  {' · '}on {e.reportRef}
                </span>
              </div>
              <span className={`oi-room-ev__status oi-room-ev__status--${e.reviewStatus.toLowerCase()}`}>
                {e.reviewStatus.toLowerCase().replace(/_/g, ' ')}
              </span>
            </div>
          ))}
        </div>
        {allMedia.length > 0 && (
          <div className="oi-room-media">
            {allMedia.map((m) => (
              <a key={m.id} href={m.url} target="_blank" rel="noreferrer" className="oi-room-media__cell">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={m.thumbnailUrl ?? m.url} alt={`Media on ${m.reportRef}`} loading="lazy" />
              </a>
            ))}
          </div>
        )}
      </section>

      {/* ---------- discussion ---------- */}
      <section id="room-discussion" className="oi-room-sec">
        <h2 className="oi-room-sec__h"><IMessages size={15} /> Discussion</h2>
        {signedIn ? (
          <div className="oi-room-composer">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Share what you know about this incident…"
              rows={3}
              maxLength={1000}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button variant="primary" disabled={!draft.trim()} onClick={() => void postComment()}>
                Post
              </Button>
            </div>
          </div>
        ) : (
          <p className="oi-caption">Sign in to join the discussion.</p>
        )}
        <div className="oi-stack">
          {comments.map((c) => (
            <CommentItem
              key={c.id}
              comment={toCommentData(c)}
              onPostReply={signedIn ? postReply : undefined}
              onReact={signedIn ? reactComment : undefined}
              onLoadReplies={loadReplies}
              isReplyLoading={(cid) => loadingReplies.has(cid)}
              onReport={signedIn ? (cid) => setFlagId(cid) : undefined}
            />
          ))}
          {comments.length === 0 && <p className="oi-caption">No discussion yet.</p>}
          {commentCursor && (
            <Button variant="ghost" onClick={() => void loadMoreComments()}>Load more</Button>
          )}
          {flagNote && (
            <p className="oi-caption" style={{ color: 'var(--oi-accent-primary)', textAlign: 'center' }}>{say.flagged}</p>
          )}
        </div>
      </section>
      <ReportDialog
        open={flagId !== null}
        path={flagId ? `/v1/comments/${flagId}/report` : ''}
        subject="Report this comment — moderators will review it."
        onClose={() => setFlagId(null)}
        onDone={(ok) => {
          if (!ok) return;
          setFlagNote(true);
          setTimeout(() => setFlagNote(false), 3000);
        }}
      />
    </main>
  );
}
