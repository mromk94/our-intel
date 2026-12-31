'use client';

import type { ReactNode } from 'react';

export interface BottomNavItem {
  key: string;
  label: string;
  icon: ReactNode;
}

export interface BottomNavProps {
  items: BottomNavItem[];
  activeKey: string;
  onSelect: (key: string) => void;
  /** Prominent center action (the Report button). */
  report?: { label: string; icon: ReactNode; onPress: () => void };
}

/**
 * Five-destination primary navigation (web/mobile-bottom pattern).
 * The Report action renders as a raised center FAB — visually prominent
 * per product spec.
 */
export function BottomNav({ items, activeKey, onSelect, report }: BottomNavProps) {
  return (
    <nav className="oi-bottomnav" aria-label="Primary navigation">
      {items.slice(0, 2).map((item) => (
        <NavItem key={item.key} item={item} active={item.key === activeKey} onSelect={onSelect} />
      ))}
      {report ? (
        <button
          type="button"
          className="oi-bottomnav__item"
          onClick={report.onPress}
          aria-label={report.label}
        >
          <span className="oi-bottomnav__report">{report.icon}</span>
          <span>{report.label}</span>
        </button>
      ) : (
        <span style={{ flex: 1 }} />
      )}
      {items.slice(2).map((item) => (
        <NavItem key={item.key} item={item} active={item.key === activeKey} onSelect={onSelect} />
      ))}
    </nav>
  );
}

function NavItem({ item, active, onSelect }: { item: BottomNavItem; active: boolean; onSelect: (key: string) => void }) {
  return (
    <button
      type="button"
      className={`oi-bottomnav__item${active ? ' oi-bottomnav__item--active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={() => onSelect(item.key)}
    >
      {item.icon}
      <span>{item.label}</span>
    </button>
  );
}
