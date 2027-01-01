import type { ReactNode } from 'react';
import { Brand } from './logo';

/**
 * Screen scaffold — shared page frame for every navigable route.
 * Atmospheric Intelligence: the title band floats as a primary-glass
 * sticky header over the ambient background; content lives beneath.
 */
export function ScreenStub({
  title,
  purpose,
  actions,
  head,
  children,
}: {
  title: string;
  purpose: string;
  actions?: ReactNode;
  /** Replaces the default title/purpose block inside the sticky head. */
  head?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <main
      className="oi-page-enter"
      style={{
        maxWidth: 'var(--oi-container-md)',
        margin: '0 auto',
        padding: '0 var(--oi-page-gutter) var(--oi-space-8)',
      }}
    >
      <div
        className="oi-page-head"
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}
      >
        {head ?? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <span className="oi-page-head__brand">
              <Brand size={26} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h1 className="oi-title">{title}</h1>
              <p className="oi-meta" style={{ marginTop: 4 }}>
                {purpose}
              </p>
            </div>
          </div>
        )}
        {actions}
      </div>
      <div style={{ marginTop: 'var(--oi-space-6)' }}>{children}</div>
    </main>
  );
}
