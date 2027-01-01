'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '../lib/api';
import { IBookmark, ICheck, IMessages, IPause, IPlay, IShare, IVolume, IVolumeOff, IX } from './icons';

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

interface Comment { id: string; body: string; createdAt: string; author?: { handle: string } | null }

export const VERIFY_STYLE: Record<string, { label: string; color: string }> = {
  VERIFIED: { label: 'Verified', color: '#34d399' },
  CORROBORATED: { label: 'Corroborated', color: '#60a5fa' },
  UNVERIFIED: { label: 'Unverified', color: '#9ca3af' },
  DISPUTED: { label: 'Disputed', color: '#fbbf24' },
  FALSE_OR_RETRACTED: { label: 'False/Retracted', color: '#f87171' },
};

export function ClipSlide({ clip, active, autoplay = true, onView }: { clip: Clip; active: boolean; autoplay?: boolean; onView: () => void }) {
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

  const reportContent = async (reason: string) => {
    await api.post(`/v1/intel/${clip.id}/report`, { reason });
  };

  const ver = VERIFY_STYLE[clip.verificationStatus] ?? VERIFY_STYLE.UNVERIFIED;
  const rendition = clip.stream?.renditions.length
    ? [...clip.stream.renditions].sort((a, b) => b.height - a.height)[0]
    : null;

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
            <track kind="captions" src={clip.stream.captions} label="Captions" default />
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
        <button onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <IPause size={18} /> : <IPlay size={18} />}</button>
        <button onClick={() => setMuted((m) => !m)} aria-label={muted ? 'Unmute' : 'Mute'}>{muted ? <IVolumeOff size={18} /> : <IVolume size={18} />}</button>
        <button onClick={openComments} aria-label="Comments"><IMessages size={16} /> {clip._count.comments}</button>
        <button onClick={toggleBookmark} aria-label="Bookmark" style={{ opacity: bookmarked ? 1 : 0.65 }}>
          <IBookmark size={16} style={bookmarked ? { fill: 'currentColor' } : undefined} />
        </button>
        <button onClick={share} aria-label="Share">{shared ? <ICheck size={16} /> : <IShare size={16} />}</button>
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
      <div className="clip-meta">
        <div className="clip-creator">
          {clip.author ? (
            <Link href={`/u/${clip.author.handle}`}>@{clip.author.handle}</Link>
          ) : (
            <span className="clip-anon">Anonymous correspondent</span>
          )}
          <span className="clip-ver" style={{ color: ver.color }}>● {ver.label}</span>
        </div>
        <p className="clip-desc">{clip.description}</p>
        <div className="clip-tags">
          {clip.country ? <span>{clip.country.name}</span> : null}
          {clip.locality ? <span>{clip.locality.name}</span> : null}
          {clip.category ? <span>{clip.category.label}</span> : null}
          <span>{clip.viewCount} views</span>
        </div>
        {clip.linkedReport ? (
          <Link className="clip-linked" href={`/intel/${clip.linkedReport.publicRef}`}>
            ↳ Linked Intel {clip.linkedReport.publicRef}
            {clip.linkedReport.title ? ` — ${clip.linkedReport.title}` : ''}
          </Link>
        ) : null}
      </div>

      {/* Comments drawer */}
      {commentsOpen && (
        <div className="clip-comments">
          <header>
            <strong>Comments</strong>
            <button onClick={() => setCommentsOpen(false)} aria-label="Close"><IX size={14} /></button>
          </header>
          <div className="clip-comments-list">
            {comments.length === 0 ? <p className="clip-dim">No comments yet.</p> : null}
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
