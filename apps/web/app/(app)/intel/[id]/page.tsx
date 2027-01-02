'use client';

import { use, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, CommentItem, EmptyState, LocationHeader, Modal, StatusIndicator, VerificationBadge } from '@our-intel/ui';
import type { CategoryKey } from '@our-intel/design-tokens';
import type { IncidentStatus, VerificationStatus } from '@our-intel/shared-types';
import { ScreenStub } from '../../../../components/screen-stub';
import { Hint, LoadingNote } from '../../../../components/plain-ux';
import { ReportDialog } from '../../../../components/report-dialog';
import { EvidenceDialog } from '../../../../components/evidence-dialog';
import { api, getToken } from '../../../../lib/api';
import { nudge, say } from '../../../../lib/delight';
import { markExplored } from '../../../../lib/learn';
import { friendlyError } from '../../../../lib/plain';
import { cacheSet, cacheGet, cacheAge, cacheKeys } from '../../../../lib/offline';
import { VariantImg, pickVideoSrc } from '../../../../components/media';
import { useNetwork } from '../../../../lib/net';
import {
  IAlert, IBookmark, ICheck, ICheckCircle, ICircleHalf, IClock, IEvidence, IFlag,
  IInbox, IMic, IPin, IPlay, IRepost, IShare, IUpvote,
} from '../../../../components/icons';

interface ReportDetail {
  id: string;
  publicRef: string;
  reportType: string;
  title?: string;
  description: string;
  addressText?: string;
  verificationStatus: VerificationStatus;
  incidentStatus?: IncidentStatus;
  lifecycle: string;
  publishedAt?: string;
  anonymousDisplay?: boolean;
  category?: { key: string; label: string };
  subcategory?: { key: string; label: string };
  country?: { id: string; iso2: string; name: string };
  adminArea?: { id: string; name: string };
  locality?: { id: string; name: string };
  landmark?: { id: string; name: string };
  author?: { id: string; handle: string; profile?: { displayName?: string; avatarUrl?: string; isVerified?: boolean } } | null;
  /** Provenance — server-stamped, never client-set (CONNECT-15). */
  authoredVia?: 'HUMAN' | 'AI_ASSISTED' | 'AI_PREPARED_HUMAN_APPROVED' | 'AGENT_SUBMITTED' | 'AGENT_SCHEDULED';
  authorAgent?: { id: string; clientId: string; name: string; provider?: string } | null;
  media?: { id: string; kind: string; url: string; thumbnailUrl?: string; renditions?: { label: string; url: string; width: number; height: number; format?: string }[] }[];
  evidence?: { id: string; kind: string; url: string; mimeType?: string | null; note?: string | null; status: string; createdAt: string; mine?: boolean; publicView?: boolean }[];
  _count?: { confirmations: number; comments: number; updates: number };
  incidents?: { publicRef: string; title: string; status: string }[];
  viewer?: { reactions: string[]; reposted: boolean; bookmarked: boolean; confirmed: boolean };
}

interface ApiComment {
  id: string;
  body: string;
  createdAt: string;
  author: { handle: string; profile?: { displayName?: string; avatarUrl?: string } };
  authoredVia?: string;
  authorAgent?: { id: string; name: string } | null;
  _count?: { replies: number };
  replyCount?: number;
  reactionCounts?: Record<string, number>;
  viewerReactions?: string[];
  replies?: ApiComment[];
}

interface ExplainPayload {
  verificationStatus: string;
  incidentStatus?: string;
  reasons: string[];
  confirmations: { total: number; weighted: number; byType: Record<string, number> };
  evidence: Record<string, number>;
  decisions: Array<{ toStatus: string; rationale: string; createdAt: string }>;
  note?: string;
}

/** "Why this status" — lazy-loads the transparency payload on first expand. */
function WhyStatus({ id, signedIn, onAppealed }: { id: string; signedIn: boolean; onAppealed: (m: string) => void }) {
  const [data, setData] = useState<ExplainPayload | null>(null);
  const [open, setOpen] = useState(false);

  const load = () => {
    const next = !open;
    setOpen(next);
    if (next && !data) {
      void api.get<ExplainPayload>(`/v1/verification/reports/${id}/explain`)
        .then((r) => { if (r.ok && r.data) setData(r.data); });
    }
  };

  const appeal = async () => {
    const reason = window.prompt('Why should a reviewer take another look at this report?');
    if (!reason?.trim()) return;
    const r = await api.post(`/v1/verification/reports/${id}/appeal`, { reason: reason.trim() });
    onAppealed(r.ok ? 'Appeal filed — a reviewer will take a second look' : (r.error ?? 'Appeal failed'));
  };

  return (
    <div style={{ marginBottom: 'var(--oi-space-4)' }}>
      <button className="oi-comment__action" onClick={load} style={{ fontSize: '0.9em' }}>
        {open ? '▾' : '▸'} Why this status?
      </button>
      {open && (
        <div style={{
          marginTop: 'var(--oi-space-2)', padding: 'var(--oi-space-3)',
          background: 'var(--oi-bg-secondary)', borderRadius: 'var(--oi-radius-md)',
          border: '1px solid var(--oi-border-subtle)',
        }}>
          {!data ? <p className="oi-caption">Loading…</p> : (
            <>
              {data.reasons.map((reason, i) => (
                <p key={i} className="oi-caption" style={{ marginBottom: 4 }}>{reason}</p>
              ))}
              {data.note && <p className="oi-caption" style={{ opacity: 0.7, fontStyle: 'italic' }}>{data.note}</p>}
              {signedIn && (
                <button className="oi-comment__action" onClick={appeal} style={{ marginTop: 6 }}>
                  Appeal this status
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function relTime(iso?: string) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

const VIA_LABEL: Record<string, string> = {
  AI_ASSISTED: 'AI-assisted',
  AI_PREPARED_HUMAN_APPROVED: 'AI-assisted · human-approved',
  AGENT_SUBMITTED: 'AI agent · delegated',
  AGENT_SCHEDULED: 'AI agent · scheduled',
};

const attributionFor = (
  via: string | undefined, agent: { id: string; name: string } | null | undefined,
): { text: string; href?: string } | undefined => {
  if (!via || via === 'HUMAN') return undefined;
  const base = VIA_LABEL[via] ?? 'AI-assisted';
  return agent
    ? { text: `${base} · ${agent.name}`, href: `/connect/agents/${agent.id}` }
    : { text: base };
};

const toCommentData = (c: ApiComment): import('@our-intel/ui').CommentData => ({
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

/** Intel detail — full report, confirmation, evidence-weighted actions, comment thread. */
export default function IntelDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [report, setReport] = useState<ReportDetail | null>(null);
  const [comments, setComments] = useState<ApiComment[]>([]);
  const [commentCursor, setCommentCursor] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [loadingReplies, setLoadingReplies] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [followedArea, setFollowedArea] = useState(false);
  const [staleAt, setStaleAt] = useState<number | null>(null);
  const netState = useNetwork();
  // Post-mount gate — reading getToken() during render diverges SSR/client.
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(!!getToken()), []);

  useEffect(() => {
    markExplored('verification');

    void (async () => {
      const [r, c] = await Promise.all([
        api.get<ReportDetail>(`/v1/intel/${id}`),
        api.get<{ items: ApiComment[]; meta?: { nextCursor?: string | null } }>(`/v1/intel/${id}/comments`),
      ]);
      if (r.ok && r.data) {
        setReport(r.data);
        cacheSet(cacheKeys.intel(id), r.data); // recently-viewed cache — readable offline
      } else {
        const cached = cacheGet<ReportDetail>(cacheKeys.intel(id));
        if (cached) {
          setReport(cached.data);
          setStaleAt(cached.savedAt);
        } else {
          setError(friendlyError(r.error, "We couldn't find that report — it may have been removed."));
        }
      }
      if (c.ok && c.data) {
        setComments(c.data.items);
        setCommentCursor(c.data.meta?.nextCursor ?? null);
      }
    })();
  }, [id]);

  const optimistic = useCallback(async (fn: () => Promise<{ ok: boolean }>, apply: () => void, undo: () => void) => {
    apply();
    const r = await fn();
    if (!r.ok) undo();
  }, []);

  const viewer = report?.viewer;

  /* Misclick guard — confirm and upvote arm on first tap and only commit
     on a deliberate second tap inside a short window; anything else
     disarms. Prevents accidental confirmations from casual taps. */
  const [armed, setArmed] = useState<'confirm' | 'upvote' | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armOr = useCallback((act: 'confirm' | 'upvote', run: () => void) => {
    if (armed === act) {
      setArmed(null);
      if (armTimer.current) clearTimeout(armTimer.current);
      run();
      return;
    }
    setArmed(act);
    if (armTimer.current) clearTimeout(armTimer.current);
    armTimer.current = setTimeout(() => setArmed(null), 3500);
  }, [armed]);
  const armedStyle = (act: 'confirm' | 'upvote') =>
    armed === act ? { outline: '2px solid var(--oi-accent-primary)', outlineOffset: 1 } : undefined;

  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [evidenceView, setEvidenceView] = useState<NonNullable<ReportDetail['evidence']>[number] | null>(null);

  const doAct = (action: 'react' | 'bookmark' | 'repost' | 'confirm') => {
    if (!report || !signedIn) return;
    const v = viewer ?? { reactions: [], reposted: false, bookmarked: false, confirmed: false };
    const set = (patch: Partial<typeof v>) =>
      setReport({ ...report, viewer: { ...v, ...patch } });

    if (action === 'react') {
      const active = v.reactions.includes('UPVOTE');
      void optimistic(
        () => (active ? api.del(`/v1/intel/${id}/reactions/UPVOTE`) : api.put(`/v1/intel/${id}/reactions/UPVOTE`)),
        () => { set({ reactions: active ? v.reactions.filter((k) => k !== 'UPVOTE') : [...v.reactions, 'UPVOTE'] }); if (!active) nudge(6); },
        () => set({ reactions: v.reactions }),
      );
    } else if (action === 'bookmark' || action === 'repost') {
      const key = action === 'bookmark' ? 'bookmarked' : 'reposted';
      void optimistic(
        () => (v[key] ? api.del(`/v1/intel/${id}/${action}`) : api.post(`/v1/intel/${id}/${action}`)),
        () => {
          set({ [key]: !v[key] });
          nudge(8);
          if (action === 'bookmark') {
            setNotice(v[key] ? say.unsaved : say.saved);
            setTimeout(() => setNotice(null), 2500);
          }
        },
        () => set({ [key]: v[key] }),
      );
    } else if (!v.confirmed) {
      void optimistic(
        async () => api.post(`/v1/verification/reports/${id}/confirm`),
        () => {
          set({ confirmed: true });
          nudge(10);
          setNotice(say.confirmed);
          setTimeout(() => setNotice(null), 3000);
        },
        () => set({ confirmed: false }),
      );
    }
  };

  const share = async () => {
    const url = `${window.location.origin}/intel/${report?.publicRef ?? id}`;
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Share link copied');
      setTimeout(() => setNotice(null), 2500);
    } catch { /* clipboard unavailable */ }
  };

  /* Flag/report flow — shared dialog for the report itself and comments. */
  const [reportTarget, setReportTarget] = useState<{ path: string; subject?: string } | null>(null);
  const reportContent = () =>
    setReportTarget({
      path: `/v1/intel/${id}/report`,
      subject: 'Report this report — tell moderators what\'s wrong. Flags are reviewed.',
    });
  const reportComment = (cid: string) =>
    setReportTarget({
      path: `/v1/comments/${cid}/report`,
      subject: 'Report this comment — moderators will review it.',
    });

  const postComment = async () => {
    const body = draft.trim();
    if (!body) return;
    const r = await api.post<ApiComment>(`/v1/intel/${id}/comments`, { body });
    if (r.ok && r.data) {
      setComments((prev) => [r.data!, ...prev]);
      setDraft('');
    }
  };

  /** Inline reply from inside the comment row — never scrolls the user up. */
  const postReply = async (parentId: string, body: string): Promise<boolean> => {
    const r = await api.post<ApiComment>(`/v1/intel/${id}/comments`, { body, parentId });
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
      `/v1/intel/${id}/comments?cursor=${commentCursor}`,
    );
    if (r.ok && r.data) {
      setComments((prev) => [...prev, ...r.data!.items]);
      setCommentCursor(r.data.meta?.nextCursor ?? null);
    }
  };

  /** Map a patch over the whole comment tree (replies included). */
  const patchComment = useCallback((cid: string, fn: (c: ApiComment) => ApiComment) => {
    const walk = (c: ApiComment): ApiComment =>
      c.id === cid ? fn(c) : { ...c, replies: c.replies?.map(walk) };
    setComments((prev) => prev.map(walk));
  }, []);

  /** Optimistic comment-reaction toggle — server stays source of truth. */
  const reactComment = (cid: string, kind: string) => {
    if (!signedIn) return;
    const before = comments;
    patchComment(cid, (c) => {
      const mine = new Set(c.viewerReactions ?? []);
      const counts = { ...(c.reactionCounts ?? {}) };
      if (mine.has(kind)) {
        mine.delete(kind);
        counts[kind] = Math.max(0, (counts[kind] ?? 1) - 1);
      } else {
        mine.add(kind);
        counts[kind] = (counts[kind] ?? 0) + 1;
      }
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

  /** Lazy-load remaining replies for a comment and merge into the tree. */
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

  if (error) {
    return (
      <ScreenStub title="Report" purpose="Full report view.">
        <EmptyState icon={<IAlert size={30} />} title="Couldn't load this report" body={error}
          action={{ label: 'Back to feed', onPress: () => router.push('/') }} />
      </ScreenStub>
    );
  }
  if (!report) return <ScreenStub title="Report" purpose="Loading…"><LoadingNote label={say.loadingReport} /></ScreenStub>;

  const counts = report._count ?? { confirmations: 0, comments: 0, updates: 0 };

  return (
    <ScreenStub title="Report" purpose={`${report.publicRef} — full report, interactions and discussion.`}>
      {staleAt && (
        <p className="oi-netbar__stale" role="status">
          <IInbox size={13} /> Saved copy from {cacheAge(staleAt)} — may be out of date.
        </p>
      )}
      <LocationHeader
        countryCode={report.country?.iso2 ?? 'UN'}
        country={report.country?.name ?? 'Unknown'}
        region={report.adminArea?.name}
        locality={report.locality?.name}
        landmark={report.landmark?.name}
        category={report.category ? { key: report.category.key as CategoryKey, label: report.category.label } : undefined}
      />

      {/* Contextual assist — offer to follow the report's deepest area */}
      {signedIn && (() => {
        const target = report.landmark
          ? { type: 'LANDMARK', id: report.landmark.id, name: report.landmark.name }
          : report.locality
            ? { type: 'LOCALITY', id: report.locality.id, name: report.locality.name }
            : report.adminArea
              ? { type: 'ADMIN_AREA', id: report.adminArea.id, name: report.adminArea.name }
              : report.country
                ? { type: 'COUNTRY', id: report.country.id, name: report.country.name }
                : null;
        if (!target) return null;
        return followedArea ? (
          <p className="oi-caption" style={{ marginTop: 'var(--oi-space-2)', display: 'flex', alignItems: 'center', gap: 5 }}>
            <ICheckCircle size={12} /> You&rsquo;re following {target.name} — new reports here will reach you.
          </p>
        ) : (
          <p className="oi-caption" style={{ marginTop: 'var(--oi-space-2)' }}>
            Want updates about this area?{' '}
            <button type="button"
              style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--oi-accent-primary)', font: 'inherit' }}
              onClick={() => {
                void api.post(`/v1/social/geo/${target.type}/${target.id}/follow`).then((r) => {
                  if (r.ok) setFollowedArea(true);
                });
              }}>
              Follow {target.name}
            </button>
          </p>
        );
      })()}

      {report.title && (
        <h2 className="oi-title" style={{ margin: 'var(--oi-space-4) 0 var(--oi-space-2)' }}>{report.title}</h2>
      )}
      <p className="oi-meta">
        {report.author
          ? <Link href={`/u/${report.author.handle}`}>{report.author.profile?.displayName ?? `@${report.author.handle}`}</Link>
          : 'Anonymous report'}
        {' · '}{relTime(report.publishedAt)}{' · '}{report.publicRef}
        {(() => {
          const attr = attributionFor(report.authoredVia, report.authorAgent);
          return attr ? (
            <>
              {' · '}
              {attr.href
                ? <Link href={attr.href} className="oi-comment__attr">{attr.text}</Link>
                : <span className="oi-comment__attr">{attr.text}</span>}
            </>
          ) : null;
        })()}
      </p>

      <div className="oi-row" style={{ margin: 'var(--oi-space-4) 0' }}>
        <VerificationBadge status={report.verificationStatus} />
        {report.incidentStatus && <StatusIndicator status={report.incidentStatus} />}
      </div>

      {(report.incidents ?? []).length > 0 && (
        <div className="oi-row" style={{ margin: '0 0 var(--oi-space-4)', flexWrap: 'wrap' }}>
          {(report.incidents ?? []).map((i) => (
            <Link key={i.publicRef} href={`/incidents/${i.publicRef}`} className="oi-room-chip">
              <IAlert size={12} /> Incident room: {i.title}
              <span className="oi-room-chip__status">{i.status.toLowerCase()}</span>
            </Link>
          ))}
        </div>
      )}

      <WhyStatus id={id} signedIn={signedIn} onAppealed={(m) => { setNotice(m); setTimeout(() => setNotice(null), 3500); }} />

      <p className="oi-body">{report.description}</p>
      {report.addressText && (
        <p className="oi-meta" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <IPin size={13} /> {report.addressText}
        </p>
      )}

      {report.media && report.media.length > 0 && (
        <div className="oi-row" style={{ flexWrap: 'wrap', gap: 'var(--oi-space-3)', margin: 'var(--oi-space-4) 0' }}>
          {report.media.map((m) => m.kind === 'IMAGE' ? (
            <VariantImg key={m.id} media={m}
              prefer={['standard', 'hires']}
              sizes="(max-width: 768px) 92vw, 640px"
              style={{ maxWidth: '100%', borderRadius: 'var(--oi-radius-md)', maxHeight: 300, objectFit: 'cover' }} />
          ) : m.kind === 'VIDEO' ? (
            <video key={m.id} src={pickVideoSrc(m, { constrained: netState.constrained })} poster={m.thumbnailUrl ?? undefined}
              controls preload="metadata" style={{ maxWidth: '100%', borderRadius: 'var(--oi-radius-md)', maxHeight: 300 }} />
          ) : (
            <audio key={m.id} src={m.url} controls preload="metadata" />
          ))}
        </div>
      )}

      {/* ---- evidence trail — uploader-controlled public visibility ---- */}
      {((report.evidence ?? []).length > 0 || signedIn) && (
        <section style={{ margin: 'var(--oi-space-4) 0' }}>
          <div className="oi-row" style={{ justifyContent: 'space-between', marginBottom: 'var(--oi-space-3)' }}>
            <p className="oi-overline" style={{ margin: 0 }}>
              Evidence{(report.evidence ?? []).length > 0 ? ` · ${report.evidence!.length}` : ''}
            </p>
            {signedIn && (
              <Button variant="secondary" size="sm" onClick={() => setEvidenceOpen(true)}>
                Add evidence
              </Button>
            )}
          </div>
          {(report.evidence ?? []).length > 0 && (
            <div className="oi-ev">
              {report.evidence!.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  className="oi-ev__tile"
                  onClick={() => setEvidenceView(e)}
                  aria-label={`View ${e.kind.toLowerCase()} evidence${e.note ? ` — ${e.note}` : ''}`}
                >
                  {e.kind === 'IMAGE' ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={e.url} alt={e.note ?? 'Submitted evidence'} loading="lazy" />
                  ) : e.kind === 'VIDEO' ? (
                    <span className="oi-ev__center"><IPlay size={22} /></span>
                  ) : e.kind === 'AUDIO' ? (
                    <span className="oi-ev__center"><IMic size={22} /></span>
                  ) : (
                    <span className="oi-ev__center"><IEvidence size={22} /></span>
                  )}
                  <span className={`oi-ev__status oi-ev__status--${e.status === 'ACCEPTED' ? 'ok' : 'pending'}`}>
                    {e.status === 'ACCEPTED' ? <><ICheck size={10} /> Reviewed</> : 'Under review'}
                  </span>
                  {e.publicView === false && (
                    <span className="oi-ev__private" title="Visible only to you and reviewers">
                      <ICircleHalf size={11} /> Private
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
          {(report.evidence ?? []).length === 0 && (
            <p className="oi-caption">No evidence filed yet — photo, video or audio submissions corroborate this report.</p>
          )}
        </section>
      )}

      <Hint id="intel-confirm">
        Only confirm something you personally observed or can genuinely support — confirmations are not likes.
      </Hint>
      <div className="oi-row" style={{ margin: 'var(--oi-space-5) 0', flexWrap: 'wrap' }}>
        <Button
          onClick={() => armOr('confirm', () => doAct('confirm'))}
          disabled={!signedIn || viewer?.confirmed}
          style={armedStyle('confirm')}
          title={signedIn ? 'Confirms carry more weight with evidence — this is not a like' : 'Sign in to confirm'}
        >
          {armed === 'confirm'
            ? 'Tap again to confirm'
            : viewer?.confirmed ? 'Confirmed' : 'Confirm what you saw'}
        </Button>
        <Button
          variant="secondary"
          onClick={() => armOr('upvote', () => doAct('react'))}
          disabled={!signedIn}
          style={armedStyle('upvote')}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IUpvote size={14} /> {armed === 'upvote'
              ? 'Tap again to upvote'
              : viewer?.reactions.includes('UPVOTE') ? 'Upvoted' : 'Upvote'}
          </span>
        </Button>
        <Button variant="secondary" onClick={() => doAct('repost')} disabled={!signedIn}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IRepost size={14} /> {viewer?.reposted ? 'Reposted' : 'Repost'}
          </span>
        </Button>
        <Button variant="ghost" onClick={() => doAct('bookmark')} disabled={!signedIn}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IBookmark size={14} /> {viewer?.bookmarked ? 'Saved' : 'Save'}
          </span>
        </Button>
        <Button variant="ghost" onClick={share}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IShare size={14} /> Share
          </span>
        </Button>
        {signedIn && (
          <Button variant="ghost" onClick={reportContent}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IFlag size={14} /> Report
            </span>
          </Button>
        )}
      </div>
      {notice && <p className="oi-caption" style={{ color: 'var(--oi-accent-primary)' }}>{notice}</p>}
      {!signedIn && <p className="oi-caption"><Link href="/login">Sign in</Link> to confirm, react, save or discuss.</p>}

      <p className="oi-meta">
        {counts.confirmations} confirmations · {counts.comments} comments · {counts.updates} updates
      </p>

      <div style={{ marginTop: 'var(--oi-space-5)' }}>
        {signedIn && (
          <div style={{ marginBottom: 'var(--oi-space-4)' }}>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Add what you saw, know, or a correction…"
              rows={3}
              style={{
                width: '100%', background: 'var(--oi-bg-secondary)', color: 'var(--oi-text-primary)',
                border: '1px solid var(--oi-border-subtle)', borderRadius: 'var(--oi-radius-md)',
                padding: 'var(--oi-space-3)', font: 'inherit', resize: 'vertical',
              }}
            />
            <div style={{ textAlign: 'right', marginTop: 'var(--oi-space-2)' }}>
              <Button variant="secondary" onClick={postComment} disabled={!draft.trim()}>
                Comment
              </Button>
            </div>
          </div>
        )}

        {comments.map((c) => (
          <CommentItem
            key={c.id}
            comment={toCommentData(c)}
            onPostReply={signedIn ? postReply : undefined}
            onReact={signedIn ? reactComment : undefined}
            onLoadReplies={loadReplies}
            isReplyLoading={(cid) => loadingReplies.has(cid)}
            onReport={signedIn ? reportComment : undefined}
          />
        ))}
        {comments.length === 0 && <p className="oi-caption">No comments yet — share what you saw or know.</p>}
        {commentCursor && (
          <div style={{ textAlign: 'center', padding: 'var(--oi-space-4)' }}>
            <Button variant="ghost" onClick={loadMoreComments}>Load more comments</Button>
          </div>
        )}
      </div>
      <ReportDialog
        open={reportTarget !== null}
        path={reportTarget?.path ?? ''}
        subject={reportTarget?.subject}
        onClose={() => setReportTarget(null)}
        onDone={(ok) => {
          if (!ok) return;
          setNotice(say.flagged);
          setTimeout(() => setNotice(null), 3000);
        }}
      />

      {/* Evidence submit dialog */}
      <EvidenceDialog
        reportId={id}
        open={evidenceOpen}
        onClose={() => setEvidenceOpen(false)}
        onSubmitted={() => {
          void api.get<ReportDetail>(`/v1/intel/${id}`).then((r) => {
            if (r.ok && r.data) setReport(r.data);
          });
        }}
      />

      {/* Evidence lightbox */}
      <Modal
        open={evidenceView !== null}
        onClose={() => setEvidenceView(null)}
        title={evidenceView?.note ?? 'Evidence'}
      >
        {evidenceView && (
          <div className="oi-stack" style={{ gap: 'var(--oi-space-3)' }}>
            {evidenceView.kind === 'IMAGE' ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={evidenceView.url}
                alt={evidenceView.note ?? 'Submitted evidence'}
                style={{ maxWidth: '100%', borderRadius: 'var(--oi-radius-md)' }}
              />
            ) : evidenceView.kind === 'VIDEO' ? (
              <video src={evidenceView.url} controls autoPlay style={{ maxWidth: '100%', borderRadius: 'var(--oi-radius-md)' }} />
            ) : evidenceView.kind === 'AUDIO' ? (
              <audio src={evidenceView.url} controls autoPlay style={{ width: '100%' }} />
            ) : (
              <Button variant="secondary" onClick={() => window.open(evidenceView.url, '_blank')}>
                Open attachment
              </Button>
            )}
            <p className="oi-caption" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
              {evidenceView.status === 'ACCEPTED' ? (
                <><ICheckCircle size={12} /> Reviewed by the verification team</>
              ) : (
                <><IClock size={12} /> Under review — dispositions land in the evidence trail</>
              )}
              {' · '}{relTime(evidenceView.createdAt)}
              {evidenceView.publicView === false && ' · visible only to you and reviewers'}
            </p>
          </div>
        )}
      </Modal>
    </ScreenStub>
  );
}
