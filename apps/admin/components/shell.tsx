'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import {
  ELECTORAL, GEOGRAPHY, MODERATION, PLATFORM, STAFF, TRUST_SAFETY, VERIFICATION,
  useAuth, type StaffRole,
} from '../lib/auth';
import { Btn, Input } from './ui';

interface NavItem {
  href: string;
  label: string;
  roles: StaffRole[]; // minimum set — SUPER_ADMIN sees everything
}

const NAV: NavItem[] = [
  { href: '/', label: 'Overview', roles: STAFF },
  { href: '/users', label: 'Users', roles: STAFF },
  { href: '/intel', label: 'Intel reports', roles: STAFF },
  { href: '/verification', label: 'Verification queue', roles: VERIFICATION },
  { href: '/moderation', label: 'Moderation queue', roles: [...MODERATION, 'SUPPORT_AGENT'] },
  { href: '/appeals', label: 'Appeals', roles: [...MODERATION, 'SUPPORT_AGENT'] },
  { href: '/incidents', label: 'Incidents', roles: STAFF },
  { href: '/media', label: 'Media', roles: STAFF },
  { href: '/geo', label: 'Geographic data', roles: [...GEOGRAPHY, 'ANALYST', 'MODERATOR', 'TRUST_SAFETY_LEAD', 'VERIFICATION_REVIEWER', 'SUPPORT_AGENT'] },
  { href: '/categories', label: 'Categories', roles: STAFF },
  { href: '/analytics', label: 'Analytics', roles: STAFF },
  { href: '/notifications', label: 'Notifications', roles: STAFF },
  { href: '/security', label: 'Security logs', roles: STAFF },
  { href: '/access', label: 'Privileged access', roles: TRUST_SAFETY },
  { href: '/governance', label: 'Governance', roles: ELECTORAL },
  { href: '/charter', label: 'Civic Charter', roles: PLATFORM },
  { href: '/config', label: 'Configuration', roles: STAFF },
];

function SignIn() {
  const { signIn } = useAuth();
  const [handle, setHandle] = useState('admin');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <main style={{ maxWidth: 380, margin: '15vh auto', padding: '0 20px' }}>
      <div className="oi-card" style={{ padding: 24 }}>
        <p className="oi-overline" style={{ color: 'var(--oi-accent-primary)' }}>Our Intel</p>
        <h1 style={{ fontSize: 22, margin: '4px 0 16px' }}>Admin console</h1>
        <form onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true); setErr(null);
          const r = await signIn(handle.trim());
          if (r) setErr(r);
          setBusy(false);
        }}>
          <label className="oi-caption oi-text-secondary">Staff handle</label>
          <Input value={handle} onChange={(e) => setHandle(e.target.value)} autoFocus />
          {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
          <Btn kind="primary" type="submit" disabled={busy} >Sign in</Btn>
        </form>
      </div>
    </main>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const { me, loading, can, signOut } = useAuth();
  const pathname = usePathname();

  if (loading) {
    return <main style={{ padding: 48, textAlign: 'center' }}><span className="oi-spin" /></main>;
  }
  if (!me) return <SignIn />;
  // ELECTORAL_ADMIN reaches the console for the Governance surface only —
  // every other nav entry's role set still excludes it.
  if (!can([...STAFF, 'ELECTORAL_ADMIN'])) {
    return (
      <main style={{ maxWidth: 420, margin: '15vh auto', padding: '0 20px' }}>
        <div className="oi-card" style={{ padding: 24 }}>
          <h1 style={{ fontSize: 20 }}>No staff access</h1>
          <p className="oi-text-secondary" style={{ fontSize: 14 }}>
            @{me.handle} is signed in but has role <code>{me.role}</code> — this
            console requires a staff role. Permissions are enforced by the API.
          </p>
          <Btn onClick={signOut}>Sign out</Btn>
        </div>
      </main>
    );
  }

  const items = NAV.filter((n) => can(n.roles));
  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      <nav style={{
        width: 218, flexShrink: 0, borderRight: '1px solid var(--oi-border-subtle)',
        padding: '18px 12px', display: 'flex', flexDirection: 'column', gap: 2,
        position: 'sticky', top: 0, height: '100vh', overflowY: 'auto',
        background: 'var(--oi-bg-secondary)',
      }}>
        <div style={{ padding: '4px 10px 16px' }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Our Intel</div>
          <div className="oi-caption oi-text-tertiary">Admin console</div>
        </div>
        {items.map((n) => {
          const active = n.href === '/' ? pathname === '/' : pathname.startsWith(n.href);
          return (
            <Link key={n.href} href={n.href} style={{
              padding: '8px 10px', borderRadius: 'var(--oi-radius-md)', fontSize: 13.5,
              color: active ? 'var(--oi-text-on-accent)' : 'var(--oi-text-secondary)',
              background: active ? 'var(--oi-accent-primary)' : 'transparent',
              textDecoration: 'none', fontWeight: active ? 600 : 400,
            }}>{n.label}</Link>
          );
        })}
        <div style={{ marginTop: 'auto', padding: '12px 10px 4px', borderTop: '1px solid var(--oi-border-subtle)' }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>@{me.handle}</div>
          <div className="oi-caption oi-text-tertiary">{me.role}</div>
          <Btn sm kind="ghost" onClick={signOut}>Sign out</Btn>
        </div>
      </nav>
      <main style={{ flex: 1, padding: '24px 28px', maxWidth: 1200, overflowX: 'hidden' }}>
        {children}
      </main>
    </div>
  );
}
