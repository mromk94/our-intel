'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '../lib/api';
import { flagEmoji, relTime } from '../lib/intel';
import { ReportDialog } from './report-dialog';
import {
  IBookmark, ICheck, ICheckCircle, IClock, IFlag, IMessages, IPause,
  IPlay, IShare, ITrends, IVolume, IVolumeOff, IX,
} from './icons';

export interface StreamInfo {
  url: string;
  poster: string | null;
  captions: string | null;
  durationSec: number | null;
  status: string;
  renditions: { label: string; url: string; height: number }[];
}

export interface Clip {
  id: string;
  publicRef: string;
  title: string | null;
  description: string;
  verificationStatus: string;
  viewCount: number;
  publishedAt: string | null;
  category: { key: string; label: string } | null;
  country: { iso2: string; name: string } | null;
  locality: { name: string } | null;
  linkedReport: { id: string; publicRef: string; title: string | null } | null;
  author: { handle: string; profile?: { displayName: string; avatarUrl: string | null; isVerified: boolean } } | null;
  stream: StreamInfo | null;
  _count: { comments: number; confirmations: number };
}

interface Comment {
  id: string;
  body: string;
  createdAt: string;
  author?: { handle: string; profile?: { displayName: string | null; avatarUrl: string | null } | null } | null;
}

const VERIFY_BADGE: Record<string, { label: string; cls: string }> = {
  VERIFIED: { label: 'Verified', cls: 'oi-badge--verified' },
  CORROBORATED: { label: 'Corroborated', cls: 'oi-badge--corroborated' },
  UNVERIFIED: { label: 'Unverified', cls: 'oi-badge--unverified' },
  DISPUTED: { label: 'Disputed', cls: 'oi-badge--disputed' },
  FALSE_OR_RETRACTED: { label: 'False/Retracted', cls: 'oi-badge--false' },
};

export function ClipSlide({ clip, active, autoplay = true, onView }: { clip: Clip; active: boolean; autoplay?: boolean; onView: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [ccOn, setCcOn] = useState(true);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentDraft, setCommentDraft] = useState('');
  const [bookmarked, setBookmarked] = useState(false);
  const [shared, setShared] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const viewed = useRef(false);
  const watchStart = useRef(0);

  // Autoplay when visible, pause when scrolled away; track watch time.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (active) {
      watchStart.current = Date.now();
      // Autoplay honors the user's media preference (Prompt 13) — a manual
      // tap still plays; it just never starts on its own.
      if (autoplay) v.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
      else setPlaying(false);
      if (!viewed.current) {
        viewed.current = true;
        onView();
      }
    } else {
      v.pause();
      setPlaying(false);
      if (viewed.current && Date.now() - watchStart.current > 1500) {
        void api.post(`/v1/clips/${clip.id}/view`, { watchMs: Date.now() - watchStart.current });
      }
    }
  }, [active, autoplay, onView, clip.id]);

  // Caption track follows the CC toggle.
  useEffect(() => {
    const track = videoRef.current?.textTracks?.[0];
    if (track) track.mode = ccOn ? 'showing' : 'hidden';
  }, [ccOn, clip.id]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) { void v.play(); setPlaying(true); } else { v.pause(); setPlaying(false); }
  };

  const openComments = async () => {
    setCommentsOpen(true);
    const res = await api.get<{ items: Comment[] }>(`/v1/intel/${clip.id}/comments?limit=30`);
    if (res.ok) setComments(res.data?.items ?? []);
  };

  const postComment = async () => {
    if (!commentDraft.trim()) return;
    const res = await api.post(`/v1/intel/${clip.id}/comments`, { body: commentDraft.trim() });
    if (res.ok) { setCommentDraft(''); void openComments(); }
  };

  const toggleBookmark = async () => {
    const res = await api.post(`/v1/intel/${clip.id}/bookmark`);
    if (res.ok) setBookmarked((b) => !b);
  };

  const share = async () => {
    const url = `${window.location.origin}/clips/${clip.id}`;
    if (navigator.share) {
      await navigator.share({ title: clip.title ?? 'Intel Clip', url }).catch(() => {});
    } else {
      await navigator.clipboard.writeText(url).catch(() => {});
    }
    setShared(true);
    setTimeout(() => setShared(false), 1500);
  };

  const ver = VERIFY_BADGE[clip.verificationStatus] ?? VERIFY_BADGE.UNVERIFIED;
  const rendition = clip.stream?.renditions.length
    ? [...clip.stream.renditions].sort((a, b) => b.height - a.height)[0]
    : null;
  const authorName = clip.author?.profile?.displayName || clip.author?.handle;
  const catColor = clip.category ? `var(--oi-cat-${clip.category.key}, var(--oi-cat-general))` : undefined;

  return (
    <section className="clip-slide" aria-label={clip.title ?? clip.publicRef}>
      {clip.stream?.url ? (
        <video
          ref={videoRef}
          className="clip-video"
          src={rendition?.url ?? clip.stream.url}
          poster={clip.stream.poster ?? undefined}
          loop
          muted={muted}
          playsInline
          onClick={togglePlay}
        >
          {clip.stream.captions ? (
            <track kind="captions" src={clip.stream.captions} label="Captions" />
          ) : null}
        </video>
      ) : (
        <div className="clip-video clip-empty">Processing video…</div>
      )}

      {!playing && active && (
        <button className="clip-play-hint" onClick={togglePlay} aria-label="Play"><IPlay size={20} /></button>
      )}

      {/* Right action rail */}
      <div className="clip-actions">
        <button className="clip-act" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? <IPause size={20} /> : <IPlay size={20} />}
        </button>
        <button className="clip-act" onClick={() => setMuted((m) => !m)} aria-label={muted ? 'Unmute' : 'Mute'} aria-pressed={!muted}>
          {muted ? <IVolumeOff size={18} /> : <IVolume size={18} />}
        </button>
        {clip.stream?.captions ? (
          <button
            className={`clip-act${ccOn ? ' clip-act--on' : ''}`}
            onClick={() => setCcOn((c) => !c)}
            aria-label={ccOn ? 'Hide captions' : 'Show captions'}
            aria-pressed={ccOn}
          >
            <span className="clip-act__cc">CC</span>
          </button>
        ) : null}
        <button className="clip-act" onClick={openComments} aria-label={`${clip._count.comments} comments`}>
          <IMessages size={18} />
          <span className="clip-act__n">{clip._count.comments}</span>
        </button>
        <button
          className={`clip-act${bookmarked ? ' clip-act--on' : ''}`}
          onClick={toggleBookmark}
          aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark'}
          aria-pressed={bookmarked}
        >
          <IBookmark size={18} style={bookmarked ? { fill: 'currentColor' } : undefined} />
        </button>
        <button className="clip-act" onClick={share} aria-label="Share">
          {shared ? <ICheck size={18} /> : <IShare size={18} />}
        </button>
        <button className="clip-act clip-act--danger" onClick={() => setReportOpen(true)} aria-label="Report this clip">
          <IFlag size={16} />
        </button>
      </div>

      {/* Bottom metadata */}
      <div className="clip-meta">
        <div className="clip-creator">
          {clip.author ? (
            <Link className="clip-author" href={`/u/${clip.author.handle}`}>
              <span className="oi-avatar clip-avatar" aria-hidden="true">
                {clip.author.profile?.avatarUrl
                  ? <img src={clip.author.profile.avatarUrl} alt="" />
                  : (authorName ?? 'A')[0]?.toUpperCase()}
              </span>
              <span className="clip-author__name">
                {authorName}
                {clip.author.profile?.isVerified ? <ICheckCircle size={13} /> : null}
              </span>
              <span className="clip-author__handle">@{clip.author.handle}</span>
            </Link>
          ) : (
            <span className="clip-anon">Anonymous correspondent</span>
          )}
          <span className={`oi-badge ${ver.cls}`}>{ver.label}</span>
        </div>
        {clip.title ? <p className="clip-title">{clip.title}</p> : null}
        <p className="clip-desc">{clip.description}</p>
        <div className="clip-tags">
          {clip.country ? <span>{flagEmoji(clip.country.iso2)} {clip.country.name}</span> : null}
          {clip.locality ? <span>{clip.locality.name}</span> : null}
          {clip.category ? <span style={{ color: catColor }}>{clip.category.label}</span> : null}
        </div>
        <div className="clip-foot">
          <span><IClock size={12} /> {clip.publishedAt ? relTime(clip.publishedAt) : 'just now'}</span>
          <span><ITrends size={12} /> {clip.viewCount.toLocaleString()} views</span>
          <span><ICheckCircle size={12} /> {clip._count.confirmations} confirmed</span>
        </div>
        {clip.linkedReport ? (
          <Link className="clip-linked" href={`/intel/${clip.linkedReport.publicRef}`}>
            ↳ Linked Intel {clip.linkedReport.publicRef}
            {clip.linkedReport.title ? ` — ${clip.linkedReport.title}` : ''}
          </Link>
        ) : null}
      </div>

      {/* Comments sheet */}
      {commentsOpen && (
        <div className="clip-comments" role="dialog" aria-label="Comments">
          <header>
            <strong>Comments · {clip._count.comments}</strong>
            <button onClick={() => setCommentsOpen(false)} aria-label="Close comments"><IX size={14} /></button>
          </header>
          <div className="clip-comments-list">
            {comments.length === 0 ? <p className="clip-dim">No comments yet — share what you saw.</p> : null}
            {comments.map((c) => (
              <div className="clip-c" key={c.id}>
                <span className="oi-avatar clip-avatar clip-avatar--xs" aria-hidden="true">
                  {c.author?.profile?.avatarUrl
                    ? <img src={c.author.profile.avatarUrl} alt="" />
                    : (c.author?.profile?.displayName ?? c.author?.handle ?? 'A')[0]?.toUpperCase()}
                </span>
                <div className="clip-c__body">
                  <p className="clip-c__head">
                    {c.author ? (
                      <Link href={`/u/${c.author.handle}`}>{c.author.profile?.displayName ?? `@${c.author.handle}`}</Link>
                    ) : (
                      <span>Anonymous</span>
                    )}
                    <time>{relTime(c.createdAt)}</time>
                  </p>
                  <p className="clip-c__text">{c.body}</p>
                </div>
              </div>
            ))}
          </div>
          <footer>
            <input
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              placeholder="Add a comment…"
              onKeyDown={(e) => { if (e.key === 'Enter') void postComment(); }}
            />
            <button onClick={() => void postComment()} disabled={!commentDraft.trim()}>Post</button>
          </footer>
        </div>
      )}

      <ReportDialog
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        path={`/v1/intel/${clip.id}/report`}
        subject={clip.title ?? `Clip ${clip.publicRef}`}
      />
    </section>
  );
}
