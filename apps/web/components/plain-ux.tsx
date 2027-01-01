'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { GLOSSARY, type GlossaryKey } from '../lib/plain';
import { getPrefs } from '../lib/prefs';
import { IBulb, ICheckCircle, IFeed, IGlobe, IMap, IX } from './icons';

/**
 * Plain-UX primitives:
 *  - Hint      — small dismissible contextual tip, persisted per key
 *  - Term      — inline "?" explainer for unfamiliar concepts
 *  - Onboarding — first-visit guided intro, skippable, shown once
 *  - Tour      — optional spotlight tour; completed tours never reshow
 */

// ---------------------------------------------------------------- Hint ----
export function Hint({ id, children }: { id: string; children: React.ReactNode }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try {
      // Experienced users can turn guidance off wholesale (Prompt 13 §4).
      setHidden(getPrefs().interface.guidance === false || localStorage.getItem(`oi-hint-${id}`) === '1');
    } catch { setHidden(false); }
  }, [id]);
  if (hidden) return null;
  return (
    <p className="oi-hint" role="note">
      <span className="oi-hint__icon" aria-hidden="true"><IBulb size={16} /></span>
      <span>{children}</span>
      <button
        className="oi-hint__dismiss"
        aria-label="Dismiss tip"
        onClick={() => {
          setHidden(true);
          try { localStorage.setItem(`oi-hint-${id}`, '1'); } catch { /* noop */ }
        }}
      ><IX size={12} /></button>
    </p>
  );
}

// ---------------------------------------------------------------- Term ----
export function Term({ of, children }: { of: GlossaryKey; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="oi-term">
      <button
        className="oi-term__word"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {children}
      </button>
      {open && (
        <span className="oi-term__pop oi-glass--floating" role="note">
          {GLOSSARY[of]}
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------- Onboarding ----
const SLIDES: { icon: React.ReactNode; title: string; body: string }[] = [
  {
    icon: <IGlobe size={30} />,
    title: 'Welcome to Our Intel',
    body: 'Real reports from real people about what is happening around the world — confirmed by the community, not by clicks.',
  },
  {
    icon: <IMap size={30} />,
    title: 'Discover what matters to you',
    body: 'Browse the map or the feed to see reports from any country, state, or city. Follow places and people to keep their reports in your feed.',
  },
  {
    icon: <IFeed size={30} />,
    title: 'Share what you see',
    body: 'Tap Report and describe what happened. Picking a location helps neighbours find your report — your exact position is never required.',
  },
  {
    icon: <ICheckCircle size={30} />,
    title: 'How trust works',
    body: 'Reports start unverified. They build trust when other people independently confirm them and evidence is reviewed. You control what notifications you get in Settings.',
  },
];

export function Onboarding() {
  const [show, setShow] = useState(false);
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    try {
      if (localStorage.getItem('oi-onboarded') !== '1') setShow(true);
    } catch { setShow(true); }
  }, []);

  const finish = useCallback(() => {
    setShow(false);
    try { localStorage.setItem('oi-onboarded', '1'); } catch { /* noop */ }
  }, []);

  if (!show) return null;
  const s = SLIDES[idx];
  const last = idx === SLIDES.length - 1;
  return (
    <div className="oi-ob" role="dialog" aria-modal="true" aria-label="Welcome tour">
      <div className="oi-ob__card oi-glass--floating">
        <button className="oi-ob__skip" onClick={finish}>Skip</button>
        <span className="oi-ob__icon" aria-hidden="true">{s.icon}</span>
        <h2 className="oi-ob__title">{s.title}</h2>
        <p className="oi-ob__body">{s.body}</p>
        <div className="oi-ob__dots" aria-hidden="true">
          {SLIDES.map((_, i) => <span key={i} className={i === idx ? 'on' : ''} />)}
        </div>
        <div className="oi-row" style={{ justifyContent: 'space-between', width: '100%' }}>
          {idx > 0
            ? <button className="oi-ob__nav" onClick={() => setIdx((i) => i - 1)}>Back</button>
            : <span />}
          <button className="oi-ob__cta" onClick={() => (last ? finish() : setIdx((i) => i + 1))}>
            {last ? 'Get started' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------- Tour ----
export interface TourStep { target: string; title: string; body: string }

/**
 * Spotlight tour — one feature at a time, focus ring over the live
 * element, skippable, and completed tours never reappear. Restart any
 * time from Settings ("Take the tour again").
 */
export function Tour({ id, steps }: { id: string; steps: TourStep[] }) {
  const [idx, setIdx] = useState(-1);
  const [rect, setRect] = useState<DOMRect | null>(null);

  const measure = useCallback((i: number) => {
    const el = document.querySelector(steps[i]?.target ?? '');
    if (!el) { setRect(null); return; }
    setRect(el.getBoundingClientRect());
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [steps]);

  const finish = useCallback(() => {
    setIdx(-1);
    try { localStorage.setItem(`oi-tour-${id}`, '1'); } catch { /* noop */ }
  }, [id]);

  useEffect(() => {
    // First run: auto-start once — but only after onboarding is done,
    // so the two overlays never compete for focus.
    try {
      if (localStorage.getItem(`oi-tour-${id}`) !== '1'
          && localStorage.getItem('oi-onboarded') === '1'
          && getPrefs().interface.guidance !== false) {
        const t = setTimeout(() => { setIdx(0); measure(0); }, 1200);
        return () => clearTimeout(t);
      }
    } catch { /* noop */ }
  }, [id, measure]);

  // Restart signal: "Take the tour again" dispatches a custom event.
  useEffect(() => {
    const onStart = (e: Event) => {
      if ((e as CustomEvent).detail !== id) return;
      setIdx(0);
      requestAnimationFrame(() => measure(0));
    };
    window.addEventListener('oi-start-tour', onStart);
    return () => window.removeEventListener('oi-start-tour', onStart);
  }, [id, measure]);

  useEffect(() => {
    if (idx >= 0) measure(idx);
  }, [idx, measure]);

  useEffect(() => {
    if (idx < 0) return;
    const onResize = () => measure(idx);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [idx, measure]);

  if (idx < 0 || idx >= steps.length) return null;
  const s = steps[idx];
  const last = idx === steps.length - 1;
  const popStyle: React.CSSProperties = rect
    ? {
        top: Math.min(rect.bottom + 14, window.innerHeight - 200),
        left: Math.min(Math.max(rect.left + rect.width / 2 - 160, 12), window.innerWidth - 332),
      }
    : { top: '40%', left: '50%', transform: 'translate(-50%,-50%)' };

  return (
    <div className="oi-tour" role="dialog" aria-modal="true" aria-label={`Tour step ${idx + 1}`}>
      <div className="oi-tour__shade" />
      {rect && (
        <div
          className="oi-tour__ring"
          style={{
            top: rect.top - 6, left: rect.left - 6,
            width: rect.width + 12, height: rect.height + 12,
          }}
        />
      )}
      <div className="oi-tour__pop oi-glass--floating" style={popStyle}>
        <p className="oi-tour__count">{idx + 1} of {steps.length}</p>
        <h3 className="oi-tour__title">{s.title}</h3>
        <p className="oi-tour__body">{s.body}</p>
        <div className="oi-row" style={{ justifyContent: 'space-between' }}>
          <button className="oi-ob__nav" onClick={finish}>Skip tour</button>
          <button className="oi-ob__cta" onClick={() => (last ? finish() : setIdx((i) => i + 1))}>
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Dispatch from anywhere to restart a tour (e.g. Settings link). */
export function startTour(id: string) {
  window.dispatchEvent(new CustomEvent('oi-start-tour', { detail: id }));
  try { localStorage.removeItem(`oi-tour-${id}`); } catch { /* noop */ }
}

/** Settings link — restarts the home tour from step one. */
export function TourRestartLink() {
  return (
    <button
      className="oi-ob__nav"
      style={{ textAlign: 'left', padding: 0 }}
      onClick={() => startTour('home')}
    >
      Take the tour again →
    </button>
  );
}
