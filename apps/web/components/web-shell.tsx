'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { BottomNav, Button, IconButton } from '@our-intel/ui';
import { api, getToken } from '../lib/api';
import { cacheGet, cacheKeys, cacheSet } from '../lib/offline';
import { Brand } from './logo';
import {
  IAlert,
  IAround,
  IBell,
  IBolt,
  IBookmark,
  IBulb,
  ICollection,
  IClips,
  IDesign,
  IDigest,
  IEvidence,
  IFeed,
  IFlag,
  IGlobe,
  IHeart,
  ILive,
  IMap,
  IMessages,
  IMissions,
  IPeople,
  IPin,
  IPlus,
  IPro,
  IProfile,
  ISearch,
  ISettings,
  IShare,
  ISpark,
  ITrends,
  IX,
} from './icons';

/**
 * Web app shell — mirrors the mobile navigation contract:
 * primary destinations Home / Map / [REPORT] / Clips / Profile,
 * secondary destinations in the left rail on desktop and the
 * top-nav overflow on smaller screens.
 */
interface ShellMe { handle: string; profile?: { displayName?: string; avatarUrl?: string } }

export function WebShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [me, setMe] = useState<ShellMe | null>(null);
  const [signedIn, setSignedIn] = useState(false);

  // Avatar in the mobile topbar — same lazy fetch + cache fallback the feed
  // uses. The topbar only renders below 1024px, so skip the call on desktop.
  useEffect(() => {
    if (!window.matchMedia('(max-width: 1023px)').matches) return;
    const ok = !!getToken();
    setSignedIn(ok);
    if (ok) api.get<ShellMe>('/v1/users/me').then((r) => {
      if (r.ok && r.data) { setMe(r.data); cacheSet(cacheKeys.me, r.data); }
      else if (!r.ok) {
        const cached = cacheGet<ShellMe>(cacheKeys.me);
        if (cached) setMe(cached.data);
      }
    });
    else {
      const cached = cacheGet<ShellMe>(cacheKeys.me);
      if (cached) setMe(cached.data);
    }
  }, []);

  // Drawer lifecycle — close on route change + Esc, lock body scroll.
  useEffect(() => { setMenuOpen(false); }, [pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [menuOpen]);

  const primary = [
    { href: '/', label: 'Home', icon: <IFeed /> },
    { href: '/map', label: 'Map', icon: <IMap /> },
    { href: '/clips', label: 'Clips', icon: <IClips /> },
    { href: '/profile', label: 'Profile', icon: <IProfile /> },
  ];
  const secondary = [
    { href: '/around', label: 'Around You', icon: <IAround /> },
    { href: '/incidents', label: 'Incident Rooms', icon: <IAlert /> },
    { href: '/briefing', label: 'Your Briefing', icon: <IDigest /> },
    { href: '/dashboard', label: 'Dashboard', icon: <IBolt /> },
    { href: '/charter', label: 'Civic Charter', icon: <IBookmark /> },
    { href: '/elections', label: 'Elections', icon: <IPeople /> },
    { href: '/community', label: 'Community', icon: <IGlobe /> },
    { href: '/sheriff', label: 'Sheriff console', icon: <IFlag /> },
    { href: '/help', label: 'Help & Learn', icon: <IBulb /> },
    { href: '/search', label: 'Search', icon: <ISearch /> },
    { href: '/trends', label: 'Trends', icon: <ITrends /> },
    { href: '/missions', label: 'Missions', icon: <IMissions /> },
    { href: '/heritage', label: 'Heritage', icon: <IHeart /> },
    { href: '/campaigns', label: 'Campaigns', icon: <IGlobe /> },
    { href: '/integrity', label: 'Standing', icon: <IEvidence /> },
    { href: '/archive', label: 'Archive', icon: <ICollection /> },
    { href: '/digest', label: 'Digest', icon: <IDigest /> },
    { href: '/live', label: 'Intel Live', icon: <ILive /> },
    { href: '/ai', label: 'Intel AI', icon: <ISpark /> },
    { href: '/connect', label: 'Connect AI', icon: <IShare /> },
    { href: '/connect/collaborations', label: 'Agent teams', icon: <IPeople /> },
    { href: '/marketplace', label: 'Marketplace', icon: <IGlobe /> },
    { href: '/developers', label: 'Build', icon: <IBolt /> },
    { href: '/pro', label: 'Intel Pro', icon: <IPro /> },
    { href: '/notifications', label: 'Notifications', icon: <IBell /> },
    { href: '/messages', label: 'Messages', icon: <IMessages /> },
    { href: '/collections', label: 'Collections', icon: <ICollection /> },
    { href: '/memory', label: 'Memory', icon: <IBulb /> },
    { href: '/preferences', label: 'Preferences', icon: <IPin /> },
    { href: '/settings', label: 'Settings', icon: <ISettings /> },
    { href: '/design-system', label: 'Design system', icon: <IDesign /> },
  ];

  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

  return (
    <>
      <style>{`
        .oi-web-shell { display: flex; min-height: 100vh; }
        .oi-web-rail {
          width: 248px; flex: none; padding: 16px 12px 20px;
          display: flex; flex-direction: column; gap: 3px;
          position: sticky; top: 0; height: 100vh;
          overflow-y: auto; overscroll-behavior: contain;
          scrollbar-width: thin;
          background: var(--oi-glass-solid-primary);
          border-right: 1px solid var(--oi-glass-border);
          box-shadow: var(--oi-glass-edge);
        }
        @supports ((backdrop-filter: blur(2px)) or (-webkit-backdrop-filter: blur(2px))) {
          .oi-web-rail {
            background: var(--oi-glass-bg-primary);
            -webkit-backdrop-filter: blur(var(--oi-glass-blur-primary)) saturate(1.25);
            backdrop-filter: blur(var(--oi-glass-blur-primary)) saturate(1.25);
          }
        }
        @media (prefers-reduced-transparency: reduce) {
          .oi-web-rail { background: var(--oi-glass-solid-primary); backdrop-filter: none; -webkit-backdrop-filter: none; }
        }
        .oi-web-rail a {
          display: flex; align-items: center; gap: 12px;
          padding: 10px 12px; border-radius: var(--oi-radius-md);
          color: var(--oi-text-secondary); text-decoration: none;
          font-size: 14px; font-weight: 500;
          transition:
            background var(--oi-dur-fast) var(--oi-ease-standard),
            color var(--oi-dur-fast) var(--oi-ease-standard);
        }
        .oi-web-rail a:hover { background: var(--oi-bg-elevated); color: var(--oi-text-primary); }
        .oi-web-rail a.active {
          color: var(--oi-accent-primary);
          background: var(--oi-bg-accent-subtle);
          box-shadow: var(--oi-glass-edge);
        }
        .oi-web-content { flex: 1; min-width: 0; padding-bottom: 96px; }
        .oi-web-bottomnav { display: none; }
        .oi-web-topbar {
          display: none; align-items: center; gap: 10px;
          height: 52px; padding: 0 var(--oi-page-gutter);
          position: sticky; top: 0; z-index: var(--oi-z-sticky);
          background: var(--oi-glass-solid-primary);
          border-bottom: 1px solid var(--oi-glass-border);
        }
        @supports ((backdrop-filter: blur(2px)) or (-webkit-backdrop-filter: blur(2px))) {
          .oi-web-topbar {
            background: var(--oi-glass-bg-primary);
            -webkit-backdrop-filter: blur(var(--oi-glass-blur-primary)) saturate(1.25);
            backdrop-filter: blur(var(--oi-glass-blur-primary)) saturate(1.25);
          }
        }
        .oi-menu-btn {
          display: none; align-items: center; justify-content: center;
          width: 40px; height: 40px; margin-left: -8px; flex: none;
          border: none; border-radius: var(--oi-radius-md);
          background: transparent; color: var(--oi-text-primary); cursor: pointer;
        }
        .oi-menu-btn:hover { background: var(--oi-bg-elevated); }
        .oi-web-topbar__actions {
          margin-left: auto; display: flex; align-items: center; gap: 8px; flex: none;
        }
        .oi-drawer {
          position: fixed; inset: 0; z-index: var(--oi-z-nav);
          display: none;
        }
        .oi-drawer.open { display: block; }
        .oi-drawer__scrim {
          position: absolute; inset: 0;
          background: rgba(4, 8, 16, 0.55);
          animation: oi-drawer-fade var(--oi-dur-fast, 150ms) var(--oi-ease-standard, ease);
        }
        @keyframes oi-drawer-fade { from { opacity: 0; } to { opacity: 1; } }
        .oi-drawer__panel {
          position: absolute; top: 0; bottom: 0; left: 0;
          width: min(300px, 84vw);
          display: flex; flex-direction: column; gap: 3px;
          padding: 10px 12px 20px;
          overflow-y: auto; overscroll-behavior: contain;
          scrollbar-width: thin;
          background: var(--oi-glass-solid-primary);
          border-right: 1px solid var(--oi-glass-border);
          box-shadow: var(--oi-glass-edge);
          animation: oi-drawer-slide var(--oi-dur-med, 220ms) var(--oi-ease-standard, ease);
        }
        @keyframes oi-drawer-slide { from { transform: translateX(-100%); } to { transform: translateX(0); } }
        @media (prefers-reduced-motion: reduce) {
          .oi-drawer__scrim, .oi-drawer__panel { animation: none; }
        }
        .oi-drawer__panel a {
          display: flex; align-items: center; gap: 12px;
          padding: 10px 12px; border-radius: var(--oi-radius-md);
          color: var(--oi-text-secondary); text-decoration: none;
          font-size: 14px; font-weight: 500;
        }
        .oi-drawer__panel a:hover { background: var(--oi-bg-elevated); color: var(--oi-text-primary); }
        .oi-drawer__panel a.active {
          color: var(--oi-accent-primary);
          background: var(--oi-bg-accent-subtle);
        }
        @media (max-width: 1023px) {
          .oi-web-rail { display: none; }
          .oi-web-topbar { display: flex; }
          .oi-menu-btn { display: inline-flex; }
          .oi-web-bottomnav { display: block; position: fixed; inset: auto 0 0 0; z-index: var(--oi-z-nav); }
        }
        @media (min-width: 1024px) {
          .oi-drawer { display: none !important; }
        }
        @media (prefers-reduced-transparency: reduce) {
          .oi-web-topbar { background: var(--oi-glass-solid-primary); backdrop-filter: none; -webkit-backdrop-filter: none; }
        }
      `}</style>

      <div className="oi-ambient" aria-hidden="true">
        <div className="oi-orb oi-orb--a" />
        <div className="oi-orb oi-orb--b" />
        <div className="oi-orb oi-orb--c" />
        <div className="oi-ambient__fade" />
      </div>

      <div className="oi-web-shell">
        <nav className="oi-web-rail" aria-label="Primary">
          <Link href="/" style={{ textDecoration: 'none', display: 'block', padding: '10px 12px 18px' }}>
            <Brand size={26} />
          </Link>
          {primary.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`oi-nav-pill${isActive(item.href) ? ' active' : ''}`}
              data-active={isActive(item.href)}
            >
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
            </Link>
          ))}
          <div style={{ padding: '12px' }} data-tour="nav-report">
            <Link href="/report" style={{ textDecoration: 'none' }}>
              <Button block iconLeft={<IPlus size={16} strokeWidth={2} />}>
                Report
              </Button>
            </Link>
          </div>
          <div
            style={{
              margin: '8px 0 4px',
              borderTop: '1px solid var(--oi-border-subtle)',
              paddingTop: 8,
            }}
          />
          {secondary.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`oi-nav-pill${isActive(item.href) ? ' active' : ''}`}
              data-active={isActive(item.href)}
            >
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="oi-web-content">
          <div className="oi-web-topbar" aria-hidden={false}>
            <button
              type="button"
              className="oi-menu-btn"
              aria-label="Open navigation menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>
            <Link href="/" style={{ textDecoration: 'none', display: 'inline-flex' }}>
              <Brand size={24} />
            </Link>
            <div className="oi-web-topbar__actions">
              <IconButton label="Search" onClick={() => router.push('/search')}>
                <ISearch />
              </IconButton>
              <IconButton label="Notifications" onClick={() => router.push('/notifications')}>
                <IBell />
              </IconButton>
              <button
                className="oi-feed-avatar"
                aria-label={signedIn ? 'Your profile' : 'Sign in'}
                onClick={() => router.push(signedIn ? '/profile' : '/auth/login')}
              >
                {me?.profile?.avatarUrl
                  ? <img src={me.profile.avatarUrl} alt="" />
                  : (me?.profile?.displayName ?? me?.handle ?? '?').slice(0, 2).toUpperCase()}
              </button>
            </div>
          </div>
          {children}
        </div>
      </div>

      {/* Mobile navigation drawer — every rail destination behind one menu. */}
      <div className={`oi-drawer${menuOpen ? ' open' : ''}`} role="dialog" aria-modal="true" aria-label="Navigation menu">
        {menuOpen && (
          <>
            <div className="oi-drawer__scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />
            <nav className="oi-drawer__panel" aria-label="All destinations">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px 16px' }}>
                <Link href="/" style={{ textDecoration: 'none', display: 'inline-flex' }}>
                  <Brand size={24} />
                </Link>
                <button type="button" className="oi-menu-btn" style={{ margin: 0 }} aria-label="Close menu" onClick={() => setMenuOpen(false)}>
                  <IX size={20} />
                </button>
              </div>
              {primary.map((item) => (
                <Link key={item.href} href={item.href} className={isActive(item.href) ? 'active' : ''}>
                  <span aria-hidden="true">{item.icon}</span>
                  {item.label}
                </Link>
              ))}
              <div style={{ padding: '8px 12px 4px' }}>
                <Link href="/report" style={{ textDecoration: 'none' }}>
                  <Button block iconLeft={<IPlus size={16} strokeWidth={2} />}>Report</Button>
                </Link>
              </div>
              <div style={{ margin: '8px 0 4px', borderTop: '1px solid var(--oi-border-subtle)', paddingTop: 8 }} />
              {secondary.map((item) => (
                <Link key={item.href} href={item.href} className={isActive(item.href) ? 'active' : ''}>
                  <span aria-hidden="true">{item.icon}</span>
                  {item.label}
                </Link>
              ))}
            </nav>
          </>
        )}
      </div>

      <div className="oi-web-bottomnav">
        <BottomNav
          items={[
            { key: '/', label: 'Home', icon: <IFeed /> },
            { key: '/map', label: 'Map', icon: <IMap /> },
            { key: '/clips', label: 'Clips', icon: <IClips /> },
            { key: '/profile', label: 'Profile', icon: <IProfile /> },
          ]}
          activeKey={primary.find((i) => isActive(i.href))?.href ?? ''}
          onSelect={(key) => {
            window.location.href = key;
          }}
          report={{
            label: 'Report',
            icon: <IPlus size={22} strokeWidth={2.2} />,
            onPress: () => (window.location.href = '/report'),
          }}
        />
      </div>
    </>
  );
}
