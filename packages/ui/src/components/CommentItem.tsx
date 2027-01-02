'use client';

import { useState, type ReactNode } from 'react';
import { Avatar } from './ProfileCard';
import { IBulb, IExclaimCircle, IFlag, IHeart, IUpvote } from './icons';

export interface CommentData {
  id: string;
  author: { name: string; handle: string; avatarUrl?: string | null };
  relativeTime: string;
  text: string;
  /** Per-kind reaction counts (UPVOTE/SUPPORT/INSIGHTFUL/URGENT). */
  reactionCounts?: Record<string, number>;
  /** Reaction kinds the viewer already applied. */
  viewerReactions?: string[];
  /** Total replies server-side — may exceed loaded `replies.length`. */
  replyCount?: number;
  replies?: CommentData[];
  /** Agent provenance chip, e.g. "AI-assisted · via Personal Assistant" —
   *  rendered when the comment was authored through a connected agent. */
  attribution?: { text: string; href?: string };
}

export interface CommentItemProps {
  comment: CommentData;
  depth?: number;
  /** Post a reply under this comment — shows an inline composer in-place
   *  (the user never scrolls back to the top-level box). */
  onPostReply?: (commentId: string, body: string) => Promise<boolean> | boolean;
  /** kind = ReactionKind; toggles the viewer's reaction of that kind. */
  onReact?: (id: string, kind: string) => void;
  /** Load the remaining replies for a comment. */
  onLoadReplies?: (id: string) => void;
  /** Per-comment in-flight check for the replies fetch. */
  isReplyLoading?: (id: string) => boolean;
  /** Report/flag this comment for moderators. */
  onReport?: (id: string) => void;
}

const REACTION_META: Record<string, { label: string; icon: (s: number) => ReactNode }> = {
  UPVOTE: { label: 'Upvote', icon: (s) => <IUpvote size={s} /> },
  SUPPORT: { label: 'Support', icon: (s) => <IHeart size={s} /> },
  INSIGHTFUL: { label: 'Insightful', icon: (s) => <IBulb size={s} /> },
  URGENT: { label: 'Urgent', icon: (s) => <IExclaimCircle size={s} /> },
};

const REACTION_ORDER = ['UPVOTE', 'SUPPORT', 'INSIGHTFUL', 'URGENT'];

/** Inline reply box — lives inside the comment being answered. */
function InlineReply({
  id, onPostReply, onCancel,
}: {
  id: string;
  onPostReply: (commentId: string, body: string) => Promise<boolean> | boolean;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const body = draft.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      const ok = await onPostReply(id, body);
      if (ok) { setDraft(''); onCancel(); }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="oi-comment__replybox">
      <textarea
        autoFocus
        rows={2}
        maxLength={1000}
        placeholder="Write a reply…"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit();
          if (e.key === 'Escape') onCancel();
        }}
      />
      <div className="oi-comment__replybox-actions">
        <button type="button" className="oi-comment__action" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="oi-comment__action oi-comment__action--on"
          onClick={() => void submit()}
          disabled={busy || !draft.trim()}
        >
          {busy ? 'Posting…' : 'Reply'}
        </button>
      </div>
    </div>
  );
}

/** Threaded comment row (recursive, one level of visual indent). */
export function CommentItem({
  comment, depth = 0, onPostReply, onReact, onLoadReplies, isReplyLoading, onReport,
}: CommentItemProps) {
  const [replyOpen, setReplyOpen] = useState(false);
  const counts = comment.reactionCounts ?? {};
  const mine = new Set(comment.viewerReactions ?? []);
  const totalReactions = Object.values(counts).reduce((a, b) => a + b, 0);
  const shownReplies = comment.replies?.length ?? 0;
  const hiddenReplies = Math.max(0, (comment.replyCount ?? shownReplies) - shownReplies);

  return (
    <div className="oi-comment" style={depth > 0 ? { paddingLeft: 20, borderLeft: '2px solid var(--oi-border-subtle)' } : undefined}>
      <Avatar src={comment.author.avatarUrl} name={comment.author.name} size={32} />
      <div className="oi-comment__body">
        <div className="oi-comment__head">
          <span className="oi-comment__author">{comment.author.name}</span>
          <span className="oi-comment__time">
            @{comment.author.handle} · {comment.relativeTime}
          </span>
          {comment.attribution && (
            comment.attribution.href
              ? <a className="oi-comment__attr" href={comment.attribution.href}>{comment.attribution.text}</a>
              : <span className="oi-comment__attr">{comment.attribution.text}</span>
          )}
        </div>
        <p className="oi-comment__text">{comment.text}</p>
        <div className="oi-comment__actions">
          {onReact && REACTION_ORDER.map((kind) => {
            const n = counts[kind] ?? 0;
            const active = mine.has(kind);
            const meta = REACTION_META[kind];
            return (
              <button
                key={kind}
                type="button"
                className={`oi-comment__action${active ? ' oi-comment__action--on' : ''}`}
                aria-pressed={active}
                title={meta.label}
                onClick={() => onReact(comment.id, kind)}
              >
                {meta.icon(14)}{n > 0 ? ` ${n}` : ''}
              </button>
            );
          })}
          {!onReact && totalReactions > 0 && (
            <span className="oi-comment__time">
              {REACTION_ORDER.filter((k) => counts[k]).map((k) => (
                <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginRight: 10 }}>
                  {REACTION_META[k].icon(12)}{counts[k]}
                </span>
              ))}
            </span>
          )}
          {onPostReply && (
            <button
              type="button"
              className="oi-comment__action"
              aria-expanded={replyOpen}
              onClick={() => setReplyOpen((v) => !v)}
            >
              Reply
            </button>
          )}
          {onReport && (
            <button
              type="button"
              className="oi-comment__action oi-comment__action--flag"
              title="Report this comment"
              aria-label="Report this comment"
              onClick={() => onReport(comment.id)}
            >
              <IFlag size={13} />
            </button>
          )}
          {hiddenReplies > 0 && onLoadReplies && (
            <button
              type="button"
              className="oi-comment__action"
              disabled={isReplyLoading?.(comment.id)}
              onClick={() => onLoadReplies(comment.id)}
            >
              {isReplyLoading?.(comment.id) ? 'Loading…' : `View ${hiddenReplies} more ${hiddenReplies === 1 ? 'reply' : 'replies'}`}
            </button>
          )}
        </div>
        {replyOpen && onPostReply && (
          <InlineReply id={comment.id} onPostReply={onPostReply} onCancel={() => setReplyOpen(false)} />
        )}
        {comment.replies?.map((reply) => (
          <CommentItem
            key={reply.id}
            comment={reply}
            depth={depth + 1}
            onPostReply={onPostReply}
            onReact={onReact}
            onLoadReplies={onLoadReplies}
            isReplyLoading={isReplyLoading}
            onReport={onReport}
          />
        ))}
      </div>
    </div>
  );
}
