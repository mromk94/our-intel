'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode, RefObject } from 'react';

export interface AnchoredProps {
  /** Element the panel is anchored to. */
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Stretch the panel to the anchor's width (default true). */
  matchWidth?: boolean;
  /** Gap between anchor and panel in px (default 6). */
  offset?: number;
  /** Preferred max height — clamped to available space (default 320). */
  maxHeight?: number;
  /** Preferred placement; auto-flips when space runs out (default 'bottom'). */
  side?: 'bottom' | 'top';
  className?: string;
  id?: string;
  role?: string;
}

interface Rect {
  top: number;
  bottom: number;
  left: number;
  width: number;
}

const VIEWPORT_PAD = 8;
const MIN_SPACE = 120;

/**
 * Anchored overlay layer — portaled to document.body so it escapes every
 * ancestor stacking context, transform and overflow clip. Fixed-positioned
 * against the anchor's live bounding rect, flips top/bottom when space runs
 * out, clamps inside the visual viewport (mobile-keyboard aware), and tracks
 * scroll/resize. Dismisses on outside pointer-down and Escape; clicks on the
 * anchor itself never count as "outside".
 *
 * Elevation: var(--oi-z-popover) — above modals so popovers work inside
 * dialogs, below toasts.
 */
export function Anchored({
  anchorRef,
  open,
  onClose,
  children,
  matchWidth = true,
  offset = 6,
  maxHeight = 320,
  side = 'bottom',
  className,
  id,
  role,
}: AnchoredProps) {
  const [mounted, setMounted] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  useEffect(() => setMounted(true), []);

  const measure = useCallback(() => {
    const el = anchorRef.current;
    if (!el) { setRect(null); return; }
    const r = el.getBoundingClientRect();
    setRect({ top: r.top, bottom: r.bottom, left: r.left, width: r.width });
  }, [anchorRef]);

  // Measure on open; track scroll (capture phase catches nested scroll
  // containers), resize and visual-viewport changes (mobile keyboard).
  useEffect(() => {
    if (!open) return;
    measure();
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('scroll', measure);
    document.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('scroll', measure);
      document.removeEventListener('scroll', measure, true);
    };
  }, [open, measure]);

  // Dismiss: Escape + pointer-down outside panel and anchor.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t)) return;
      if (anchorRef.current?.contains(t)) return;
      // Nested overlays (e.g. an autocomplete panel spawned from inside a
      // picker popover) portal to body — outside this panel's DOM subtree.
      // A tap inside any popover layer must not collapse its parent.
      if ((t as Element).closest?.('.oi-popover')) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer, true);
    };
  }, [open, onClose, anchorRef]);

  if (!mounted || !open || !rect) return null;

  const vh = window.visualViewport?.height ?? window.innerHeight;
  const vw = window.visualViewport?.width ?? window.innerWidth;
  const vvTop = window.visualViewport?.offsetTop ?? 0;
  const vvLeft = window.visualViewport?.offsetLeft ?? 0;

  const spaceBelow = vh + vvTop - rect.bottom - offset - VIEWPORT_PAD;
  const spaceAbove = rect.top - vvTop - offset - VIEWPORT_PAD;
  const placeAbove =
    side === 'top' ? spaceAbove >= MIN_SPACE || spaceAbove > spaceBelow
                   : spaceBelow < MIN_SPACE && spaceAbove > spaceBelow;
  const available = Math.max(80, placeAbove ? spaceAbove : spaceBelow);
  const height = Math.min(maxHeight, available);

  const width = matchWidth ? rect.width : undefined;
  let left = rect.left;
  if (width) left = Math.min(Math.max(left, vvLeft + VIEWPORT_PAD), vvLeft + vw - VIEWPORT_PAD - width);
  else left = Math.min(Math.max(left, vvLeft + VIEWPORT_PAD), vvLeft + vw - VIEWPORT_PAD - 240);

  // Anchor scrolled fully out of view — hide rather than float detached.
  if (rect.bottom < vvTop || rect.top > vvTop + vh) return null;

  return createPortal(
    <div
      ref={panelRef}
      id={id}
      role={role}
      className={`oi-popover${className ? ` ${className}` : ''}`}
      style={{
        position: 'fixed',
        left,
        width,
        maxHeight: height,
        ...(placeAbove
          ? { bottom: vh + vvTop - rect.top + offset }
          : { top: rect.bottom + offset }),
        zIndex: 'var(--oi-z-popover)',
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
