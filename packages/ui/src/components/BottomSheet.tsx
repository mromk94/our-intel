'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
}

/**
 * Mobile-pattern bottom sheet. Animates up (sheetPresent token), dismisses on
 * overlay tap or Escape. Renders through a portal.
 */
export function BottomSheet({ open, onClose, title, children }: BottomSheetProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  if (!mounted || !open) return null;

  return createPortal(
    <>
      <div className="oi-overlay" onClick={onClose} aria-hidden="true" />
      <div className="oi-sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="oi-sheet__handle" aria-hidden="true" />
        {title && <h2 className="oi-sheet__title">{title}</h2>}
        {children}
      </div>
    </>,
    document.body,
  );
}
