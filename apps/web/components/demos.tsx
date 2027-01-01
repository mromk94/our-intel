'use client';

import { useCallback, useEffect, useState } from 'react';
import { DEMOS, markExplored, type DemoMeta } from '../lib/learn';
import {
  ICheckCircle, IChevronRight, IFeed, IGlobe, IMap, IPin, IX, inlineIcon,
} from './icons';

/**
 * Interactive demonstrations — scripted, simulated UI walkthroughs.
 * Everything below renders example markup only: no API calls, nothing
 * reaches the real intelligence network, and every step is labelled.
 */

interface DemoStep { caption: string; ui: React.ReactNode }

/* ---------------- simulated slices (fake UI, example data only) ---------- */

const FAKE_REPORT = {
  title: 'Power restored on Atlantic Ave after outage',
  place: 'Brooklyn, New York',
  time: '12m ago',
};

function FakeFeedCard({ highlight, confirmed }: { highlight?: 'badge' | 'body' | 'meta'; confirmed?: boolean }) {
  return (
    <div className={`oi-demo-card${highlight === 'body' ? ' is-hi' : ''}`}>
      <div className="oi-demo-card__top">
        <span className="oi-demo-cat">Utilities</span>
        <span className={`oi-demo-badge${highlight === 'badge' ? ' is-hi' : ''}`}>
          {confirmed ? '✓ Corroborated' : 'Unverified'}
        </span>
      </div>
      <p className="oi-demo-card__title">{FAKE_REPORT.title}</p>
      <p className={`oi-demo-card__meta${highlight === 'meta' ? ' is-hi' : ''}`}>
        {FAKE_REPORT.place} · {FAKE_REPORT.time} · 3 confirmations · 2 evidence
      </p>
    </div>
  );
}

function FakeMap({ open, cluster }: { open?: boolean; cluster?: boolean }) {
  return (
    <div className="oi-demo-map">
      <span className="oi-demo-map__dot" style={{ top: '30%', left: '22%' }} />
      <span className="oi-demo-map__dot" style={{ top: '62%', left: '68%' }} />
      {cluster
        ? <span className="oi-demo-map__dot oi-demo-map__dot--cluster" style={{ top: '45%', left: '44%' }}>7</span>
        : <span className="oi-demo-map__dot is-hi" style={{ top: '45%', left: '44%' }} />}
      {open && (
        <div className="oi-demo-map__callout">
          <p className="oi-demo-card__title">{FAKE_REPORT.title}</p>
          <p className="oi-demo-card__meta">{FAKE_REPORT.place} · Unverified</p>
          <span className="oi-demo-link">Open report →</span>
        </div>
      )}
    </div>
  );
}

function FakeComposer({ step }: { step: number }) {
  return (
    <div className="oi-demo-composer">
      <div className={`oi-demo-field${step === 0 ? ' is-hi' : ''}`}>
        <span className="oi-demo-label">What happened?</span>
        <span className={step >= 0 ? '' : 'oi-demo-muted'}>
          {step >= 0 ? 'Water main break — street flooded near the metro entrance' : 'Describe what you saw…'}
        </span>
      </div>
      <div className={`oi-demo-field${step === 1 ? ' is-hi' : ''}`}>
        <span className="oi-demo-label">Category</span>
        <span className="oi-demo-cat">{step >= 1 ? 'Infrastructure' : 'Pick a category…'}</span>
      </div>
      <div className={`oi-demo-field${step === 2 ? ' is-hi' : ''}`}>
        <span className="oi-demo-label">Place</span>
        <span>{step >= 2 ? <><IPin size={11} style={inlineIcon} /> Downtown Brooklyn (area — not exact GPS)</> : 'Choose how precisely…'}</span>
      </div>
      <div className={`oi-demo-field${step === 3 ? ' is-hi' : ''}`}>
        <span className="oi-demo-label">Evidence</span>
        <span>{step >= 3 ? 'photo.jpg attached' : 'Attach a photo or clip (optional)'}</span>
      </div>
      {step >= 4 && (
        <div className="oi-demo-publish">
          <span className="oi-demo-badge">Unverified</span>
          <span className="oi-caption">Published — starts unverified until the community weighs in</span>
        </div>
      )}
    </div>
  );
}

function FakeFollow({ step }: { step: number }) {
  const following = step >= 2;
  return (
    <div className="oi-demo-card">
      <div className="oi-demo-card__top">
        <span className={step === 0 ? 'is-hi' : ''}><IPin size={13} style={inlineIcon} /> Ikeja, Lagos</span>
        <span className={`oi-demo-followbtn${step === 1 ? ' is-hi' : ''}`}>
          {following ? <><ICheckCircle size={12} style={inlineIcon} /> Following</> : '+ Follow'}
        </span>
      </div>
      <p className="oi-demo-card__meta">142 reports this month · Lagos, Nigeria</p>
      {step >= 3 && (
        <div className={`oi-demo-freq${step === 3 ? ' is-hi' : ''}`}>
          <span className="oi-demo-freq__opt on">Instant</span>
          <span className="oi-demo-freq__opt">Digest</span>
          <span className="oi-demo-freq__opt">Muted</span>
        </div>
      )}
    </div>
  );
}

function FakeVerify({ step }: { step: number }) {
  const stages = [
    { label: 'Unverified', note: 'One person reported it' },
    { label: 'Corroborated', note: '3 independent confirmations' },
    { label: 'Verified', note: 'Evidence passed review' },
  ];
  return (
    <div className="oi-demo-verify">
      {stages.map((s, i) => (
        <div key={s.label} className={`oi-demo-verify__stage${step >= i ? ' is-on' : ''}${step === i ? ' is-hi' : ''}`}>
          <span className="oi-demo-badge">{s.label}</span>
          <span className="oi-caption">{s.note}</span>
        </div>
      ))}
      {step >= 4 && (
        <p className="oi-demo-verify__check">
          <ICheckCircle size={14} style={inlineIcon} /> Check the label before you share it as fact.
        </p>
      )}
    </div>
  );
}

/* ----------------------------------------------------------- scripts ---- */

const SCRIPTS: Record<string, DemoStep[]> = {
  feed: [
    {
      caption: 'This is the feed — a stream of reports from the places and people you follow. The tabs up top switch between "For you", "Following" and "Global".',
      ui: (
        <div>
          <div className="oi-demo-seg"><span className="on">For you</span><span>Following</span><span>Global</span></div>
          <FakeFeedCard /><FakeFeedCard confirmed />
        </div>
      ),
    },
    {
      caption: 'Each card tells you what happened, where and when — plus how the community responded: confirmations, comments, evidence.',
      ui: <FakeFeedCard highlight="meta" />,
    },
    {
      caption: 'The badge is the verification status. "Unverified" is a lead, not a fact — check it before you share.',
      ui: <FakeFeedCard highlight="badge" />,
    },
    {
      caption: 'When new reports arrive while you scroll, a pill appears — tap it to jump to the newest. That\'s the whole loop: read, open what matters, confirm what you witnessed.',
      ui: (
        <div>
          <span className="oi-demo-pill">↑ 3 new reports</span>
          <FakeFeedCard /><FakeFeedCard confirmed />
        </div>
      ),
    },
  ],
  map: [
    {
      caption: 'The map shows reports where they happened. Each dot is a report — zoomed out, nearby reports cluster into a numbered bubble.',
      ui: <FakeMap cluster />,
    },
    {
      caption: 'Zoom in and clusters split into individual markers. The colour follows the report\'s category.',
      ui: <FakeMap />,
    },
    {
      caption: 'Tap any marker for a quick preview — title, place, status — without leaving the map.',
      ui: <FakeMap open />,
    },
    {
      caption: 'From the preview, one tap opens the full report: evidence, timeline and discussion. Same flow works for incident rooms.',
      ui: <FakeMap open />,
    },
  ],
  report: [
    {
      caption: 'Say what you saw in plain words — a sentence is enough. No format to learn.',
      ui: <FakeComposer step={0} />,
    },
    {
      caption: 'Pick the closest category. It helps neighbours filter the feed and helps reviewers route your report.',
      ui: <FakeComposer step={1} />,
    },
    {
      caption: 'Mark the place — a broad area is fine. Your exact GPS is never required; you choose the precision.',
      ui: <FakeComposer step={2} />,
    },
    {
      caption: 'Attach a photo or clip if you have one — real evidence is how reports get verified.',
      ui: <FakeComposer step={3} />,
    },
    {
      caption: 'Publish — and your report appears immediately, labelled UNVERIFIED until others confirm it. (In this example nothing was actually published.)',
      ui: <FakeComposer step={4} />,
    },
  ],
  follow: [
    {
      caption: 'Every place — country, region, city, neighbourhood — can be followed. This example place is Ikeja, Lagos.',
      ui: <FakeFollow step={0} />,
    },
    {
      caption: 'Tap Follow and its reports start surfacing in your feed and your daily briefing.',
      ui: <FakeFollow step={1} />,
    },
    {
      caption: 'Following… now pick how often you want to hear about it.',
      ui: <FakeFollow step={2} />,
    },
    {
      caption: 'Instant pushes every report, Digest batches them, Muted just files them away. Change it any time — follows are yours to tune, not a commitment.',
      ui: <FakeFollow step={3} />,
    },
  ],
  verify: [
    {
      caption: 'Every report starts UNVERIFIED — even from experienced contributors. Trust is earned per report.',
      ui: <FakeVerify step={0} />,
    },
    {
      caption: 'When other people independently confirm they saw it too, it becomes CORROBORATED.',
      ui: <FakeVerify step={1} />,
    },
    {
      caption: 'When submitted evidence passes moderator review, it reaches VERIFIED — the strongest label.',
      ui: <FakeVerify step={2} />,
    },
    {
      caption: 'If the community or reviewers find conflicting information, a report can be DISPUTED or retracted — labels can move both ways.',
      ui: <FakeVerify step={2} />,
    },
    {
      caption: 'The one habit that keeps the network trustworthy: check the label before sharing anything as fact.',
      ui: <FakeVerify step={4} />,
    },
  ],
};

/* ------------------------------------------------------------ player ---- */

export function DemoPlayer({ demo, onClose }: { demo: DemoMeta; onClose: () => void }) {
  const steps = SCRIPTS[demo.id] ?? [];
  const [idx, setIdx] = useState(0);

  const finish = useCallback(() => {
    markExplored(demo.feature);
    onClose();
  }, [demo.feature, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish();
      if (e.key === 'ArrowRight') setIdx((i) => Math.min(i + 1, steps.length - 1));
      if (e.key === 'ArrowLeft') setIdx((i) => Math.max(i - 1, 0));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finish, steps.length]);

  if (!steps.length) return null;
  const s = steps[idx];
  const last = idx === steps.length - 1;

  return (
    <div className="oi-demo" role="dialog" aria-modal="true" aria-label={`Example: ${demo.title}`}>
      <div className="oi-demo__frame oi-glass--floating">
        <div className="oi-demo__head">
          <span className="oi-demo__flag">EXAMPLE — nothing here is real or published</span>
          <button className="oi-ob__nav" onClick={finish} aria-label="Close example"><IX size={13} /></button>
        </div>
        <div className="oi-demo__stage">{s.ui}</div>
        <p className="oi-demo__caption">{s.caption}</p>
        <div className="oi-demo__foot">
          <span className="oi-tour__count">{idx + 1} of {steps.length}</span>
          <div className="oi-row" style={{ gap: 10 }}>
            {idx > 0 && <button className="oi-ob__nav" onClick={() => setIdx((i) => i - 1)}>Back</button>}
            <button className="oi-ob__cta" onClick={() => (last ? finish() : setIdx((i) => i + 1))}>
              {last ? 'Done' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Grid of demo launchers — each card opens its simulated walkthrough. */
export function DemoGrid() {
  const [active, setActive] = useState<DemoMeta | null>(null);
  const ICONS: Record<string, React.ReactNode> = {
    feed: <IFeed size={18} />, map: <IMap size={18} />, report: <IChevronRight size={18} />,
    follow: <IPin size={18} />, verify: <ICheckCircle size={18} />,
  };
  return (
    <>
      <div className="oi-learn-demos">
        {DEMOS.map((d) => (
          <button key={d.id} className="oi-learn-demo" onClick={() => setActive(d)}>
            <span className="oi-learn-demo__icon"><IGlobe size={0} />{ICONS[d.id]}</span>
            <span className="oi-learn-demo__title">{d.title}</span>
            <span className="oi-learn-demo__blurb">{d.blurb}</span>
            <span className="oi-learn-demo__steps">{d.steps} steps · example</span>
          </button>
        ))}
      </div>
      {active && <DemoPlayer demo={active} onClose={() => setActive(null)} />}
    </>
  );
}
