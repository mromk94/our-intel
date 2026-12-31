import type { ReactNode } from 'react';

/**
 * Screen stub — every navigable route renders purpose + content now;
 * data surfaces arrive in their feature prompts. `purpose` documents the
 * screen's job in the information architecture.
 */
export function ScreenStub({
  title,
  purpose,
  actions,
  children,
}: {
  title: string;
  purpose: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <main
      style={{
        maxWidth: 'var(--oi-container-md)',
        margin: '0 auto',
        padding: 'var(--oi-space-8) var(--oi-page-gutter)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
        <div>
          <h1 className="oi-title">{title}</h1>
          <p className="oi-meta" style={{ marginTop: 4 }}>
            {purpose}
          </p>
        </div>
        {actions}
      </div>
      <div style={{ marginTop: 'var(--oi-space-6)' }}>{children}</div>
    </main>
  );
}
