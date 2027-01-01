import type { ReactNode } from 'react';
import { Button } from './Button';
import { IAlert, ICircleOpen } from './icons';

export interface StateViewProps {
  icon?: ReactNode;
  title: string;
  body?: string;
  action?: { label: string; onPress: () => void };
}

/** Empty state — explains absence, offers the way forward when one exists. */
export function EmptyState({ icon = <ICircleOpen size={30} />, title, body, action }: StateViewProps) {
  return (
    <div className="oi-empty" role="status">
      <span className="oi-empty__icon" aria-hidden="true">{icon}</span>
      <h3 className="oi-empty__title">{title}</h3>
      {body && <p className="oi-empty__body">{body}</p>}
      {action && (
        <Button variant="secondary" size="sm" onClick={action.onPress}>
          {action.label}
        </Button>
      )}
    </div>
  );
}

/** Error state — explains failure and always offers retry where possible. */
export function ErrorState({ icon = <IAlert size={30} />, title = 'Something went wrong', body, action }: StateViewProps) {
  return (
    <div className="oi-error" role="alert">
      <span className="oi-error__icon" aria-hidden="true">{icon}</span>
      <h3 className="oi-error__title">{title}</h3>
      {body && <p className="oi-error__body">{body}</p>}
      {action && (
        <Button variant="secondary" size="sm" onClick={action.onPress}>
          {action.label}
        </Button>
      )}
    </div>
  );
}
