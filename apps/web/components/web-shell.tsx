'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BottomNav, Button } from '@our-intel/ui';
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
} from './icons';

/**
 * Web app shell — mirrors the mobile navigation contract:
 * primary destinations Home / Map / [REPORT] / Clips / Profile,
 * secondary destinations in the left rail on desktop and the
 * top-nav overflow on smaller screens.
 */
export function WebShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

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
        @media (max-width: 1023px) {
          .oi-web-rail { display: none; }
          .oi-web-topbar { display: flex; }
          .oi-web-bottomnav { display: block; position: fixed; inset: auto 0 0 0; z-index: var(--oi-z-nav); }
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
            <Link href="/" style={{ textDecoration: 'none', display: 'inline-flex' }}>
              <Brand size={24} />
            </Link>
          </div>
          {children}
        </div>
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
