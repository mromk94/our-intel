import type { ReactNode } from 'react';
import { ICheck } from './icons';

export interface AvatarProps {
  src?: string | null;
  name: string;
  size?: number;
}

export function Avatar({ src, name, size = 44 }: AvatarProps) {
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <span className="oi-avatar" style={{ width: size, height: size, fontSize: size * 0.36 }} aria-hidden={!!src}>
      {src ? <img src={src} alt="" /> : initials || '?'}
    </span>
  );
}

export interface ProfileCardProps {
  name: string;
  handle: string;
  avatarUrl?: string | null;
  meta?: string;
  verified?: boolean;
  /** Trailing action — e.g. a Follow button. */
  action?: ReactNode;
  onPress?: () => void;
}

/** Compact user identity row used in lists, cards and search results. */
export function ProfileCard({ name, handle, avatarUrl, meta, verified, action, onPress }: ProfileCardProps) {
  return (
    <div
      className={`oi-card oi-profile-card${onPress ? ' oi-card--interactive' : ''}`}
      role={onPress ? 'button' : undefined}
      tabIndex={onPress ? 0 : undefined}
      onClick={onPress}
      onKeyDown={onPress ? (e) => (e.key === 'Enter' || e.key === ' ') && onPress() : undefined}
    >
      <Avatar src={avatarUrl} name={name} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <p className="oi-profile-card__name">
          {name}
          {verified && (
            <span title="Verified account" style={{ color: 'var(--oi-accent-primary)', marginLeft: 6, display: 'inline-flex' }} aria-label="Verified account">
              <ICheck size={12} strokeWidth={2.4} />
            </span>
          )}
        </p>
        <p className="oi-profile-card__meta">
          @{handle}
          {meta ? ` · ${meta}` : ''}
        </p>
      </div>
      {action}
    </div>
  );
}
