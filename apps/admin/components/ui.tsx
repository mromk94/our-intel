'use client';

import { useState } from 'react';

/** Shared primitives for admin pages — design-system tokens via CSS vars. */

export function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="oi-card" style={{ padding: 16, minWidth: 150 }}>
      <div className="oi-caption oi-text-tertiary" style={{ textTransform: 'uppercase', letterSpacing: '0.08em' }}>{label}</div>
      <div className="oi-stat-value" style={{ fontSize: 26, fontWeight: 650 }}>{value}</div>
      {hint ? <div className="oi-caption oi-text-secondary">{hint}</div> : null}
    </div>
  );
}

export function Card({ title, children, right }: { title?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="oi-card" style={{ padding: 16 }}>
      {title ? (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 style={{ fontSize: 15, fontWeight: 650, margin: 0 }}>{title}</h2>
          {right}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} style={{
                textAlign: 'left', padding: '8px 10px', fontWeight: 600, fontSize: 12,
                color: 'var(--oi-text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.06em',
                borderBottom: '1px solid var(--oi-border-subtle)',
              }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Td({ children, mono, style }: { children: React.ReactNode; mono?: boolean; style?: React.CSSProperties }) {
  return (
    <td style={{
      padding: '9px 10px', borderBottom: '1px solid var(--oi-border-subtle)',
      verticalAlign: 'top', fontFamily: mono ? 'ui-monospace, monospace' : undefined,
      fontSize: mono ? 12 : undefined, ...style,
    }}>{children}</td>
  );
}

export function Badge({ children, tone }: { children: React.ReactNode; tone?: 'warn' | 'danger' | 'ok' | 'info' }) {
  const bg = { warn: 'var(--oi-bg-warning-subtle)', danger: 'var(--oi-bg-danger-subtle)', ok: 'var(--oi-bg-success-subtle)', info: 'var(--oi-bg-info-subtle)' };
  return (
    <span className="oi-badge" style={tone ? { background: bg[tone] } : undefined}>{children}</span>
  );
}

export function Btn({ children, kind = 'secondary', sm, onClick, disabled, type }: {
  children: React.ReactNode; kind?: 'primary' | 'secondary' | 'ghost' | 'danger';
  sm?: boolean; onClick?: () => void; disabled?: boolean; type?: 'submit' | 'button';
}) {
  return (
    <button type={type ?? 'button'} disabled={disabled} onClick={onClick}
      className={`oi-btn oi-btn--${kind}${sm ? ' oi-btn--sm' : ''}`}>{children}</button>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className="oi-input" {...props} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className="oi-select" {...props} />;
}

export function Modal({ open, onClose, title, children }: {
  open: boolean; onClose: () => void; title: string; children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="oi-modal-wrap" onClick={onClose}>
      <div className="oi-modal oi-card" style={{ maxWidth: 520, width: '92%', padding: 20 }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0, fontSize: 16 }}>{title}</h3>
        {children}
      </div>
    </div>
  );
}

export function Notice({ kind, children }: { kind: 'error' | 'info' | 'ok'; children: React.ReactNode }) {
  const bg = { error: 'var(--oi-bg-danger-subtle)', info: 'var(--oi-bg-info-subtle)', ok: 'var(--oi-bg-success-subtle)' }[kind];
  return <div style={{ background: bg, borderRadius: 'var(--oi-radius-md)', padding: '10px 14px', fontSize: 13 }}>{children}</div>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="oi-empty oi-text-secondary" style={{ padding: 24, textAlign: 'center' }}>{children}</div>;
}

/** Confirm-by-justification input used for privileged reveals. */
export function JustifyField({ value, onChange, placeholder }: {
  value: string; onChange: (v: string) => void; placeholder?: string;
}) {
  return (
    <Input
      value={value} onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder ?? 'Justification (min 10 chars) — logged to privileged access audit'}
    />
  );
}

export function useToggle(): [boolean, () => void] {
  const [v, setV] = useState(false);
  return [v, () => setV((x) => !x)];
}
