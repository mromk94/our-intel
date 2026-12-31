import type { ReactNode } from 'react';
import { IconButton } from './IconButton';

export interface TopNavProps {
  title: ReactNode;
  /** Leading slot — back button or logo. */
  leading?: ReactNode;
  actions?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
}

/** Sticky screen header. `leading`/`actions` are slots for real controls. */
export function TopNav({ title, leading, actions, onBack, backLabel = 'Back' }: TopNavProps) {
  return (
    <header className="oi-topnav">
      {leading ??
        (onBack && (
          <IconButton label={backLabel} onClick={onBack}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </IconButton>
        ))}
      <h1 className="oi-topnav__title">{title}</h1>
      {actions && <div className="oi-topnav__actions">{actions}</div>}
    </header>
  );
}
