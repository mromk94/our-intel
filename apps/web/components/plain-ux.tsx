'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { GLOSSARY, type GlossaryKey } from '../lib/plain';
import { isExplored } from '../lib/learn';
import { getPrefs } from '../lib/prefs';
import { IBulb, ICheckCircle, IFeed, IGlobe, IMap, IPin, IX } from './icons';

/**
 * Plain-UX primitives:
 *  - Hint      — small dismissible contextual tip, persisted per key
 *  - Term      — inline "?" explainer for unfamiliar concepts
 *  - Onboarding — first-visit guided intro, skippable, shown once
 *  - Tour      — optional spotlight tour; completed tours never reshow
 */

// ---------------------------------------------------------------- Hint ----
export function Hint({ id, feature, children }: { id: string; feature?: string; children: React.ReactNode }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try {
      // Experienced users can turn guidance off wholesale (Prompt 13 §4);
      // features already explored stop explaining themselves (Prompt 18).
      setHidden(
        getPrefs().interface.guidance === false
        || localStorage.getItem(`oi-hint-${id}`) === '1'
        || (feature ? isExplored(feature) : false),
      );
    } catch { setHidden(false); }
  }, [id, feature]);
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
    title: 'Discover what\'s happening',
    body: 'Reports from real people — feed, map and Around You surface what\'s going on in the places you care about.',
  },
  {
    icon: <IFeed size={30} />,
    title: 'Report what you see',
    body: 'Tap Report and describe it in plain words. A broad area is enough — your exact position is never required.',
  },
  {
    icon: <IPin size={30} />,
    title: 'Follow places that matter',
    body: 'Follow countries, cities or neighbourhoods — and topics. Choose instant alerts or a digest for each one.',
  },
  {
    icon: <IMap size={30} />,
    title: 'Help the community understand',
    body: 'Confirm what you witnessed, add evidence, discuss — that\'s how developing situations become clear.',
  },
  {
    icon: <ICheckCircle size={30} />,
    title: 'Check before you share',
    body: 'Reports start unverified and earn their label openly. Look at the badge before passing anything on as fact.',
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
          {last && (
            <a className="oi-ob__nav" href="/help" onClick={finish}>
              See a guided example →
            </a>
          )}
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
export function Tour({ id, feature, steps }: { id: string; feature?: string; steps: TourStep[] }) {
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
          && getPrefs().interface.guidance !== false
          // Explored features don't need the tour (Prompt 18 adaptive guidance).
          && !(feature && isExplored(feature))) {
        const t = setTimeout(() => { setIdx(0); measure(0); }, 1200);
        return () => clearTimeout(t);
      }
    } catch { /* noop */ }
  }, [id, feature, measure]);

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

// ----------------------------------------------------- Loading note (P19) ----

/**
 * Contextual loading line shown under skeletons — warm, specific to the
 * surface, and gently rotating so long waits never feel frozen.
 */
export function LoadingNote({ label, lines }: { label?: string; lines?: string[] }) {
  const pool = useRef<string[]>(lines ?? [
    'Checking for anything new…',
    'Almost there…',
    'Still looking — hold on…',
  ]);
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((v) => (v + 1) % pool.current.length), 2400);
    return () => clearInterval(t);
  }, []);
  return (
    <p className="oi-loading-note" aria-live="polite">
      {label ?? pool.current[i]}
    </p>
  );
}

// ------------------------------------------------- First-use art (P19) ----
// Lightweight line illustrations for empty states and first-use moments.
// Pure SVG strokes in the accent ink — no external assets.

function illus(children: React.ReactNode) {
  return (
    <svg width="46" height="46" viewBox="0 0 46 46" fill="none"
      stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

/** Radar sweep — local discovery / Around You. */
export function IllusRadar() {
  return illus(<>
    <circle cx="23" cy="23" r="18" opacity="0.35" />
    <circle cx="23" cy="23" r="11" opacity="0.55" />
    <circle cx="23" cy="23" r="4" />
    <path d="M23 23 L33 12" opacity="0.7" />
    <circle cx="33" cy="30" r="2" fill="currentColor" stroke="none" opacity="0.8" />
  </>);
}

/** Stacked report cards — feeds and lists. */
export function IllusCards() {
  return illus(<>
    <rect x="8" y="10" width="30" height="9" rx="2.5" opacity="0.5" />
    <rect x="8" y="22" width="30" height="9" rx="2.5" />
    <rect x="8" y="34" width="20" height="6" rx="2.5" opacity="0.35" />
    <circle cx="32" cy="26.5" r="1.6" fill="currentColor" stroke="none" />
  </>);
}

/** Map pin in a ring — places and the map. */
export function IllusPin() {
  return illus(<>
    <circle cx="23" cy="23" r="18" opacity="0.3" />
    <path d="M23 10c-5.2 0-9 4-9 9 0 6.5 9 15 9 15s9-8.5 9-15c0-5-3.8-9-9-9Z" />
    <circle cx="23" cy="19" r="3" />
  </>);
}

/** Open notebook — help centre and learning surfaces. */
export function IllusBook() {
  return illus(<>
    <path d="M23 12c-4-2.5-9-3-13-3v26c4 0 9 .5 13 3 4-2.5 9-3 13-3V9c-4 0-9 .5-13 3Z" />
    <path d="M23 12v26" opacity="0.6" />
    <path d="M15 16h4M15 21h4M27 16h4M27 21h4" opacity="0.5" />
  </>);
}
