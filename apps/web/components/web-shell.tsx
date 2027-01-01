'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BottomNav, Button } from '@our-intel/ui';

/**
 * Web app shell — mirrors the mobile navigation contract:
 * primary destinations Home / Map / [REPORT] / Clips / Profile,
 * secondary destinations in the left rail on desktop and the
 * top-nav overflow on smaller screens.
 */
export function WebShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  const primary = [
    { href: '/', label: 'Home', icon: '📰' },
    { href: '/map', label: 'Map', icon: '🗺' },
    { href: '/clips', label: 'Clips', icon: '▶' },
    { href: '/profile', label: 'Profile', icon: '👤' },
  ];
  const secondary = [
    { href: '/search', label: 'Search', icon: '🔎' },
    { href: '/trends', label: 'Trends', icon: '📈' },
    { href: '/live', label: 'Intel Live', icon: '📡' },
    { href: '/ai', label: 'Intel AI', icon: '✦' },
    { href: '/pro', label: 'Intel Pro', icon: '◆' },
    { href: '/notifications', label: 'Notifications', icon: '🔔' },
    { href: '/messages', label: 'Messages', icon: '✉' },
    { href: '/collections', label: 'Collections', icon: '🗂' },
    { href: '/settings', label: 'Settings', icon: '⚙' },
    { href: '/design-system', label: 'Design system', icon: '🎨' },
  ];

  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

  return (
    <>
      <style>{`
        .oi-web-shell { display: flex; min-height: 100vh; }
        .oi-web-rail {
          width: 240px; flex: none; padding: 20px 12px;
          border-right: 1px solid var(--oi-border-subtle);
          display: flex; flex-direction: column; gap: 4px;
          position: sticky; top: 0; height: 100vh;
        }
        .oi-web-rail a {
          display: flex; align-items: center; gap: 12px;
          padding: 10px 12px; border-radius: var(--oi-radius-md);
          color: var(--oi-text-secondary); text-decoration: none;
          font-size: 14px; font-weight: 500;
          transition: background var(--oi-dur-fast) var(--oi-ease-standard);
        }
        .oi-web-rail a:hover { background: var(--oi-bg-elevated); }
        .oi-web-rail a.active { color: var(--oi-accent-primary); background: var(--oi-bg-accent-subtle); }
        .oi-web-content { flex: 1; min-width: 0; padding-bottom: 80px; }
        .oi-web-bottomnav { display: none; }
        @media (max-width: 1023px) {
          .oi-web-rail { display: none; }
          .oi-web-bottomnav { display: block; }
        }
      `}</style>

      <div className="oi-web-shell">
        <nav className="oi-web-rail" aria-label="Primary">
          <Link href="/" style={{ textDecoration: 'none' }}>
            <span
              style={{
                color: 'var(--oi-accent-primary)',
                fontWeight: 800,
                fontSize: 18,
                letterSpacing: '0.02em',
                padding: '10px 12px 18px',
                display: 'block',
              }}
            >
              OUR INTEL
            </span>
          </Link>
          {primary.map((item) => (
            <Link key={item.href} href={item.href} className={isActive(item.href) ? 'active' : ''}>
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
            </Link>
          ))}
          <div style={{ padding: '12px' }}>
            <Link href="/report" style={{ textDecoration: 'none' }}>
              <Button block iconLeft="＋">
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
            <Link key={item.href} href={item.href} className={isActive(item.href) ? 'active' : ''}>
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="oi-web-content">{children}</div>
      </div>

      <div className="oi-web-bottomnav">
        <BottomNav
          items={[
            { key: '/', label: 'Home', icon: '📰' },
            { key: '/map', label: 'Map', icon: '🗺' },
            { key: '/clips', label: 'Clips', icon: '▶' },
            { key: '/profile', label: 'Profile', icon: '👤' },
          ]}
          activeKey={primary.find((i) => isActive(i.href))?.href ?? ''}
          onSelect={(key) => {
            window.location.href = key;
          }}
          report={{ label: 'Report', icon: '＋', onPress: () => (window.location.href = '/report') }}
        />
      </div>
    </>
  );
}
