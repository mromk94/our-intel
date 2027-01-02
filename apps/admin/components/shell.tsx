'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  ELECTORAL, GEOGRAPHY, MODERATION, PLATFORM, STAFF, TRUST_SAFETY, VERIFICATION,
  useAuth, type StaffRole,
} from '../lib/auth';
import { Btn, Input } from './ui';

/** Brand mark — same radar glyph as the web app, kept in sync manually. */
function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false"
      style={{ display: 'block', flex: 'none' }}>
      <defs>
        <linearGradient id="oi-mark-g" x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6D9BFF" />
          <stop offset="0.55" stopColor="#4F7DF9" />
          <stop offset="1" stopColor="#7C5CFF" />
        </linearGradient>
      </defs>
      <rect x="1.5" y="1.5" width="29" height="29" rx="8.5" fill="url(#oi-mark-g)" />
      <rect x="1.5" y="1.5" width="29" height="29" rx="8.5" fill="none"
        stroke="rgba(255,255,255,0.35)" strokeWidth="0.75" />
      <circle cx="16" cy="16" r="2.6" fill="#fff" />
      <path d="M16 10.4a5.6 5.6 0 0 1 5.6 5.6" fill="none" stroke="#fff"
        strokeWidth="2" strokeLinecap="round" opacity="0.72" />
      <path d="M16 6a10 10 0 0 1 10 10" fill="none" stroke="#fff"
        strokeWidth="2" strokeLinecap="round" opacity="0.42" />
    </svg>
  );
}

/** Mark + wordmark lockup — matches the public app's brand header. */
function Brand({ size = 24, sub }: { size?: number; sub?: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
      <BrandMark size={size} />
      <span style={{ minWidth: 0 }}>
        <span style={{ fontSize: 15.5, fontWeight: 800, letterSpacing: '0.015em', whiteSpace: 'nowrap' }}>
          Our&nbsp;<span style={{ color: 'var(--oi-accent-primary)' }}>Intel</span>
        </span>
        {sub ? <div className="oi-caption oi-text-tertiary" style={{ marginTop: 1 }}>{sub}</div> : null}
      </span>
    </span>
  );
}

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
  { href: '/reputation', label: 'Reputation', roles: [...MODERATION, 'SUPPORT_AGENT', 'ANALYST'] },
  { href: '/marketplace', label: 'Marketplace', roles: STAFF },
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

function RedirectTo({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => { router.replace(href); }, [router, href]);
  return <main style={{ padding: 48, textAlign: 'center' }}><span className="oi-spin" /></main>;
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
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

  // Route protection — nav filtering alone isn't enough: a signed-in staffer
  // could still type an out-of-scope URL (e.g. an ELECTORAL_ADMIN visiting
  // /moderation). Gate on the NAV role sets directly; the API re-checks every
  // operation regardless.
  const route = NAV.find((n) => n.href === '/' ? pathname === '/' : pathname.startsWith(n.href));
  if (route && !can(route.roles)) {
    // Landing on a blocked root (e.g. an ELECTORAL_ADMIN signing in) sends
    // the operator straight to their first permitted section.
    if (pathname === '/' && items.length) {
      return <RedirectTo href={items[0].href} />;
    }
    return (
      <main style={{ maxWidth: 420, margin: '15vh auto', padding: '0 20px' }}>
        <div className="oi-card" style={{ padding: 24 }}>
          <h1 style={{ fontSize: 20 }}>Restricted surface</h1>
          <p className="oi-text-secondary" style={{ fontSize: 14 }}>
            @{me.handle} ({me.role}) has no access to this section. Electoral
            administrators reach the Governance command surface only.
          </p>
          <Btn onClick={signOut}>Sign out</Btn>
        </div>
      </main>
    );
  }
  const linkStyle = (href: string) => ({
    padding: '8px 10px', borderRadius: 'var(--oi-radius-md)', fontSize: 13.5,
    color: isActive(href) ? 'var(--oi-text-on-accent)' : 'var(--oi-text-secondary)',
    background: isActive(href) ? 'var(--oi-accent-primary)' : 'transparent',
    textDecoration: 'none', fontWeight: isActive(href) ? 600 : 400, whiteSpace: 'nowrap' as const,
  });
  return (
    <div style={{ display: 'flex', minHeight: '100vh' }} className="oi-admin-shell">
      <style>{`
        .oi-admin-topbar { display: none; }
        @media (max-width: 860px) {
          .oi-admin-shell { flex-direction: column; }
          .oi-admin-rail { display: none !important; }
          .oi-admin-topbar {
            display: block; position: sticky; top: 0; z-index: 50;
            background: var(--oi-bg-secondary);
            border-bottom: 1px solid var(--oi-border-subtle);
          }
          .oi-admin-topnav { display: flex; gap: 4px; overflow-x: auto; padding: 0 12px 10px; scrollbar-width: thin; }
          .oi-admin-main { padding: 16px 14px !important; }
        }
      `}</style>

      {/* Desktop rail */}
      <nav className="oi-admin-rail" style={{
        width: 218, flexShrink: 0, borderRight: '1px solid var(--oi-border-subtle)',
        padding: '18px 12px', display: 'flex', flexDirection: 'column', gap: 2,
        position: 'sticky', top: 0, height: '100vh', overflowY: 'auto',
        background: 'var(--oi-bg-secondary)',
      }}>
        <div style={{ padding: '4px 10px 16px' }}>
          <Link href="/" style={{ textDecoration: 'none', color: 'inherit' }}>
            <Brand size={26} sub="Admin console" />
          </Link>
        </div>
        {items.map((n) => (
          <Link key={n.href} href={n.href} style={linkStyle(n.href)}>{n.label}</Link>
        ))}
        <div style={{ marginTop: 'auto', padding: '12px 10px 4px', borderTop: '1px solid var(--oi-border-subtle)' }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>@{me.handle}</div>
          <div className="oi-caption oi-text-tertiary">{me.role}</div>
          <Btn sm kind="ghost" onClick={signOut}>Sign out</Btn>
        </div>
      </nav>

      {/* Mobile top bar — brand + horizontal nav */}
      <div className="oi-admin-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px 8px' }}>
          <Link href="/" style={{ textDecoration: 'none', color: 'inherit' }}>
            <Brand size={22} sub="Admin console" />
          </Link>
          <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="oi-caption oi-text-tertiary">@{me.handle}</span>
            <Btn sm kind="ghost" onClick={signOut}>Sign out</Btn>
          </span>
        </div>
        <nav className="oi-admin-topnav">
          {items.map((n) => (
            <Link key={n.href} href={n.href} style={linkStyle(n.href)}>{n.label}</Link>
          ))}
        </nav>
      </div>

      <main className="oi-admin-main" style={{ flex: 1, padding: '24px 28px', maxWidth: 1200, overflowX: 'hidden' }}>
        {children}
      </main>
    </div>
  );
}
