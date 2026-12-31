import { Avatar } from './ProfileCard';

export interface CommentData {
  id: string;
  author: { name: string; handle: string; avatarUrl?: string | null };
  relativeTime: string;
  text: string;
  replies?: CommentData[];
}

export interface CommentItemProps {
  comment: CommentData;
  depth?: number;
  onReply?: (id: string) => void;
  onReact?: (id: string) => void;
}

/** Threaded comment row (recursive, one level of visual indent). */
export function CommentItem({ comment, depth = 0, onReply, onReact }: CommentItemProps) {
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
          {onReply && (
            <button type="button" className="oi-comment__action" onClick={() => onReply(comment.id)}>
              Reply
            </button>
          )}
          {onReact && (
            <button type="button" className="oi-comment__action" onClick={() => onReact(comment.id)}>
              React
            </button>
          )}
        </div>
        {comment.replies?.map((reply) => (
          <CommentItem key={reply.id} comment={reply} depth={depth + 1} onReply={onReply} onReact={onReact} />
        ))}
      </div>
    </div>
  );
}
