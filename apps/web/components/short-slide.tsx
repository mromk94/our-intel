'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '../lib/api';

export interface StreamInfo {
  url: string;
  poster: string | null;
  captions: string | null;
  durationSec: number | null;
  status: string;
  renditions: { label: string; url: string; height: number }[];
}

export interface Short {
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

interface Comment { id: string; body: string; createdAt: string; author?: { handle: string } | null }

export const VERIFY_STYLE: Record<string, { label: string; color: string }> = {
  VERIFIED: { label: 'Verified', color: '#34d399' },
  CORROBORATED: { label: 'Corroborated', color: '#60a5fa' },
  UNVERIFIED: { label: 'Unverified', color: '#9ca3af' },
  DISPUTED: { label: 'Disputed', color: '#fbbf24' },
  FALSE_OR_RETRACTED: { label: 'False/Retracted', color: '#f87171' },
};

export function ShortSlide({ short, active, onView }: { short: Short; active: boolean; onView: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentDraft, setCommentDraft] = useState('');
  const [bookmarked, setBookmarked] = useState(false);
  const [shared, setShared] = useState(false);
  const viewed = useRef(false);
  const watchStart = useRef(0);

  // Autoplay when visible, pause when scrolled away; track watch time.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (active) {
      watchStart.current = Date.now();
      v.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
      if (!viewed.current) {
        viewed.current = true;
        onView();
      }
    } else {
      v.pause();
      setPlaying(false);
      if (viewed.current && Date.now() - watchStart.current > 1500) {
        void api.post(`/v1/shorts/${short.id}/view`, { watchMs: Date.now() - watchStart.current });
      }
    }
  }, [active, onView, short.id]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) { void v.play(); setPlaying(true); } else { v.pause(); setPlaying(false); }
  };

  const openComments = async () => {
    setCommentsOpen(true);
    const res = await api.get<{ items: Comment[] }>(`/v1/intel/${short.id}/comments?limit=30`);
    if (res.ok) setComments(res.data?.items ?? []);
  };

  const postComment = async () => {
    if (!commentDraft.trim()) return;
    const res = await api.post(`/v1/intel/${short.id}/comments`, { body: commentDraft.trim() });
    if (res.ok) { setCommentDraft(''); void openComments(); }
  };

  const toggleBookmark = async () => {
    const res = await api.post(`/v1/intel/${short.id}/bookmark`);
    if (res.ok) setBookmarked((b) => !b);
  };

  const share = async () => {
    const url = `${window.location.origin}/shorts/${short.id}`;
    if (navigator.share) {
      await navigator.share({ title: short.title ?? 'Intel Short', url }).catch(() => {});
    } else {
      await navigator.clipboard.writeText(url).catch(() => {});
    }
    setShared(true);
    setTimeout(() => setShared(false), 1500);
  };

  const reportContent = async (reason: string) => {
    await api.post(`/v1/intel/${short.id}/report`, { reason });
  };

  const ver = VERIFY_STYLE[short.verificationStatus] ?? VERIFY_STYLE.UNVERIFIED;
  const rendition = short.stream?.renditions.length
    ? [...short.stream.renditions].sort((a, b) => b.height - a.height)[0]
    : null;

  return (
    <section className="short-slide" aria-label={short.title ?? short.publicRef}>
      {short.stream?.url ? (
        <video
          ref={videoRef}
          className="short-video"
          src={rendition?.url ?? short.stream.url}
          poster={short.stream.poster ?? undefined}
          loop
          muted={muted}
          playsInline
          onClick={togglePlay}
        >
          {short.stream.captions ? (
            <track kind="captions" src={short.stream.captions} label="Captions" default />
          ) : null}
        </video>
      ) : (
        <div className="short-video short-empty">Processing video…</div>
      )}

      {!playing && active && (
        <button className="short-play-hint" onClick={togglePlay} aria-label="Play">▶</button>
      )}

      {/* Right action rail */}
      <div className="short-actions">
        <button onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '⏸' : '▶'}</button>
        <button onClick={() => setMuted((m) => !m)} aria-label={muted ? 'Unmute' : 'Mute'}>{muted ? '🔇' : '🔊'}</button>
        <button onClick={openComments} aria-label="Comments">💬 {short._count.comments}</button>
        <button onClick={toggleBookmark} aria-label="Bookmark" style={{ opacity: bookmarked ? 1 : 0.65 }}>
          {bookmarked ? '🔖' : '⌑'}
        </button>
        <button onClick={share} aria-label="Share">{shared ? '✓' : '↗'}</button>
        <button
          onClick={() => {
            const choice = window.prompt('Report this video:\n1 = False information\n2 = Harassment\n3 = Violence\n4 = Dangerous content\n5 = Copyright\n6 = Privacy');
            const map: Record<string, string> = {
              '1': 'FALSE_INFORMATION', '2': 'HARASSMENT', '3': 'VIOLENCE',
              '4': 'DANGEROUS_CONTENT', '5': 'COPYRIGHT', '6': 'PRIVACY',
            };
            if (choice && map[choice]) void reportContent(map[choice]);
          }}
          aria-label="Report"
        >⚑</button>
      </div>

      {/* Bottom metadata */}
      <div className="short-meta">
        <div className="short-creator">
          {short.author ? (
            <Link href={`/u/${short.author.handle}`}>@{short.author.handle}</Link>
          ) : (
            <span className="short-anon">Anonymous correspondent</span>
          )}
          <span className="short-ver" style={{ color: ver.color }}>● {ver.label}</span>
        </div>
        <p className="short-desc">{short.description}</p>
        <div className="short-tags">
          {short.country ? <span>{short.country.name}</span> : null}
          {short.locality ? <span>{short.locality.name}</span> : null}
          {short.category ? <span>{short.category.label}</span> : null}
          <span>{short.viewCount} views</span>
        </div>
        {short.linkedReport ? (
          <Link className="short-linked" href={`/intel/${short.linkedReport.publicRef}`}>
            ↳ Linked Intel {short.linkedReport.publicRef}
            {short.linkedReport.title ? ` — ${short.linkedReport.title}` : ''}
          </Link>
        ) : null}
      </div>

      {/* Comments drawer */}
      {commentsOpen && (
        <div className="short-comments">
          <header>
            <strong>Comments</strong>
            <button onClick={() => setCommentsOpen(false)} aria-label="Close">✕</button>
          </header>
          <div className="short-comments-list">
            {comments.length === 0 ? <p className="short-dim">No comments yet.</p> : null}
            {comments.map((c) => (
              <p key={c.id}><b>@{c.author?.handle ?? 'anon'}</b> {c.body}</p>
            ))}
          </div>
          <footer>
            <input
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              placeholder="Add a comment…"
              onKeyDown={(e) => { if (e.key === 'Enter') void postComment(); }}
            />
            <button onClick={() => void postComment()}>Post</button>
          </footer>
        </div>
      )}
    </section>
  );
}
