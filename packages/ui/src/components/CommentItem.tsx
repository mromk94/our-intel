import type { ReactNode } from 'react';
import { Avatar } from './ProfileCard';
import { IBulb, IExclaimCircle, IHeart, IUpvote } from './icons';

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
}

export interface CommentItemProps {
  comment: CommentData;
  depth?: number;
  onReply?: (id: string) => void;
  /** kind = ReactionKind; toggles the viewer's reaction of that kind. */
  onReact?: (id: string, kind: string) => void;
  /** Load the remaining replies for a comment. */
  onLoadReplies?: (id: string) => void;
  /** Per-comment in-flight check for the replies fetch. */
  isReplyLoading?: (id: string) => boolean;
}

const REACTION_ICON: Record<string, (size: number) => ReactNode> = {
  UPVOTE: (s) => <IUpvote size={s} />,
  SUPPORT: (s) => <IHeart size={s} />,
  INSIGHTFUL: (s) => <IBulb size={s} />,
  URGENT: (s) => <IExclaimCircle size={s} />,
};

const REACTION_ORDER = ['UPVOTE', 'SUPPORT', 'INSIGHTFUL', 'URGENT'];

/** Threaded comment row (recursive, one level of visual indent). */
export function CommentItem({
  comment, depth = 0, onReply, onReact, onLoadReplies, isReplyLoading,
}: CommentItemProps) {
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
        </div>
        <p className="oi-comment__text">{comment.text}</p>
        <div className="oi-comment__actions">
          {onReact && REACTION_ORDER.filter((k) => counts[k] || k === 'UPVOTE').slice(0, 4).map((kind) => {
            const n = counts[kind] ?? 0;
            const active = mine.has(kind);
            return (
              <button
                key={kind}
                type="button"
                className={`oi-comment__action${active ? ' oi-comment__action--on' : ''}`}
                aria-pressed={active}
                title={kind.charAt(0) + kind.slice(1).toLowerCase()}
                onClick={() => onReact(comment.id, kind)}
              >
                {REACTION_ICON[kind]?.(14)} {n > 0 ? n : ''}
              </button>
            );
          })}
          {!onReact && totalReactions > 0 && (
            <span className="oi-comment__time">
              {REACTION_ORDER.filter((k) => counts[k]).map((k) => (
                <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginRight: 10 }}>
                  {REACTION_ICON[k]?.(12)}{counts[k]}
                </span>
              ))}
            </span>
          )}
          {onReply && (
            <button type="button" className="oi-comment__action" onClick={() => onReply(comment.id)}>
              Reply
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
        {comment.replies?.map((reply) => (
          <CommentItem
            key={reply.id}
            comment={reply}
            depth={depth + 1}
            onReply={onReply}
            onReact={onReact}
            onLoadReplies={onLoadReplies}
            isReplyLoading={isReplyLoading}
          />
        ))}
      </div>
    </div>
  );
}
