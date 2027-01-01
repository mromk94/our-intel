'use client';

/**
 * Adaptive learning layer (Prompt 18).
 *
 * `explored` tracks which features the user has already touched — hints
 * and auto-tours check it so we never re-explain familiar functionality.
 * LocalStorage-first (`oi-learn-v1`); when signed in the set merges into
 * user_preferences.personalization.learn so it follows the account.
 */

import { api, getToken } from './api';

export interface FeatureMeta {
  key: string;
  label: string;
  /** Help-centre section anchor / demo it maps to. */
  demo?: string;
}

export const FEATURES: FeatureMeta[] = [
  { key: 'feed', label: 'Browsing the feed', demo: 'feed' },
  { key: 'map', label: 'The map', demo: 'map' },
  { key: 'report', label: 'Submitting a report', demo: 'report' },
  { key: 'follow-geo', label: 'Following places', demo: 'follow' },
  { key: 'verification', label: 'Verification status', demo: 'verify' },
  { key: 'around', label: 'Around You' },
  { key: 'incidents', label: 'Incident rooms' },
  { key: 'briefing', label: 'Your briefing' },
  { key: 'clips', label: 'Clips' },
  { key: 'notifications', label: 'Notifications' },
];

const KEY = 'oi-learn-v1';
const listeners = new Set<() => void>();
let cache: Set<string> | null = null;
let syncedOnce = false;
let syncTimer: ReturnType<typeof setTimeout> | null = null;

function readLocal(): Set<string> {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return new Set(JSON.parse(raw) as string[]);
  } catch { /* corrupted */ }
  return new Set();
}

function writeLocal(s: Set<string>) {
  try { localStorage.setItem(KEY, JSON.stringify([...s])); } catch { /* quota */ }
}

export function getExplored(): Set<string> {
  if (!cache) cache = typeof window === 'undefined' ? new Set() : readLocal();
  return cache;
}

export function isExplored(feature: string): boolean {
  return getExplored().has(feature);
}

/** Server wins: union of local + remote so nothing is ever un-explored. */
export async function fetchExplored(): Promise<Set<string>> {
  if (syncedOnce || typeof window === 'undefined' || !getToken()) return getExplored();
  syncedOnce = true;
  const r = await api.get<{ preferences?: { personalization?: { learn?: { explored?: string[] } } } }>('/v1/users/me');
  if (r.ok) {
    const remote = r.data?.preferences?.personalization?.learn?.explored ?? [];
    const merged = new Set([...getExplored(), ...remote]);
    cache = merged;
    writeLocal(merged);
    listeners.forEach((fn) => fn());
  }
  return getExplored();
}

function scheduleSync() {
  if (!getToken()) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    void api.patch('/v1/users/me/personalization', {
      personalization: { learn: { explored: [...getExplored()] } },
    });
  }, 1500);
}

/** Mark a feature as touched — call on first meaningful visit. */
export function markExplored(feature: string) {
  const s = getExplored();
  if (s.has(feature)) return;
  s.add(feature);
  writeLocal(s);
  listeners.forEach((fn) => fn());
  scheduleSync();
}

/* ---------------------------------------------------------- articles ---- */

export interface Article {
  id: string;
  title: string;
  section: 'Basics' | 'Reporting' | 'Trust' | 'Places & alerts' | 'Privacy';
  keywords: string[];
  paragraphs: string[];
}

export const ARTICLES: Article[] = [
  {
    id: 'what-is-our-intel', title: 'What is Our Intel?', section: 'Basics',
    keywords: ['about', 'intro', 'platform', 'purpose'],
    paragraphs: [
      'Our Intel is a community intelligence network. People report what they see happening around them — power cuts, road closures, weather, community news — and others confirm or add detail.',
      'Nothing here is published by a newsroom. Every report comes from a real person on the ground, and its trust level is shown openly so you can judge it yourself.',
    ],
  },
  {
    id: 'reading-report-card', title: 'Reading a report card', section: 'Basics',
    keywords: ['card', 'title', 'badge', 'feed', 'icons'],
    paragraphs: [
      'Each card shows what was reported, where and when, and how the community has responded — confirmations, comments and evidence counts sit on the card.',
      'The coloured label is the category; the badge is the verification status. Tap any card to open the full report.',
    ],
  },
  {
    id: 'verification-labels', title: 'What the verification labels mean', section: 'Trust',
    keywords: ['verified', 'unverified', 'corroborated', 'disputed', 'label', 'badge', 'status'],
    paragraphs: [
      'UNVERIFIED means one person reported it — it might be true, but nobody has confirmed it yet. CORROBORATED means other people independently said they saw the same thing.',
      'VERIFIED means evidence was reviewed by moderators. DISPUTED means the community or reviewers found conflicting information. FALSE OR RETRACTED means the report was withdrawn or debunked.',
      'Always check the label before sharing a report as fact — that single habit is what keeps the network trustworthy.',
    ],
  },
  {
    id: 'why-unverified-first', title: 'Why reports start unverified', section: 'Trust',
    keywords: ['trust', 'new', 'first', 'unverified', 'review'],
    paragraphs: [
      'Every report starts UNVERIFIED — even from experienced contributors. That is deliberate: trust is earned per report, not assumed per person.',
      'A report gains standing through independent confirmations, accepted evidence and moderator review — not through the reporter\'s reputation alone.',
    ],
  },
  {
    id: 'confirming-reports', title: 'Confirming reports you witnessed', section: 'Trust',
    keywords: ['confirm', 'corroborate', 'saw it', 'agree'],
    paragraphs: [
      'If you personally saw the same thing a report describes, tap Confirm on it. Your confirmation is independent evidence — it is how reports climb from unverified to corroborated.',
      'Only confirm what you actually witnessed. Confirming things you did not see hurts the network\'s accuracy.',
    ],
  },
  {
    id: 'following-places', title: 'Following places and topics', section: 'Places & alerts',
    keywords: ['follow', 'watch', 'place', 'city', 'topic', 'category', 'alert'],
    paragraphs: [
      'Follow a country, region, city or neighbourhood and its reports surface in your feed and briefing. You can also follow a topic — like weather or transport — everywhere.',
      'Each follow has a frequency: instant alerts, a digest, or muted. Change it any time from the place or your watch list.',
    ],
  },
  {
    id: 'daily-briefing', title: 'Your daily briefing', section: 'Basics',
    keywords: ['briefing', 'digest', 'morning', 'evening', 'summary'],
    paragraphs: [
      'Your briefing is a short editorial-style summary of what happened in the places and topics you follow — morning, evening or weekly, your choice.',
      'It is generated only from real reports on the platform: confirmed developments are separated from unverified community submissions, and every item links to its source.',
    ],
  },
  {
    id: 'incident-rooms', title: 'Incident rooms', section: 'Basics',
    keywords: ['incident', 'room', 'developing', 'situation', 'timeline'],
    paragraphs: [
      'When several reports describe the same situation, they are grouped into an incident room — one place with the full timeline, evidence and discussion.',
      'Follow a room to get notified when new reports are attached, staff post updates, its status changes, or it is resolved.',
    ],
  },
  {
    id: 'around-you', title: 'How Around You works', section: 'Places & alerts',
    keywords: ['around', 'nearby', 'local', 'near me', 'discovery'],
    paragraphs: [
      'Around You shows reports near any place you pick — a pin, a searched place, or (optionally) your current location. Precise location is never required.',
      'It separates active incidents from everyday community information so urgency is always clear.',
    ],
  },
  {
    id: 'submitting-reports', title: 'Submitting a report', section: 'Reporting',
    keywords: ['report', 'submit', 'write', 'post', 'publish'],
    paragraphs: [
      'Tap Report, say what happened in plain words, pick a category and mark the place. You can attach photos or clips as evidence.',
      'Your report appears immediately as UNVERIFIED. Neighbours confirm it, reviewers weigh evidence, and its label updates openly.',
    ],
  },
  {
    id: 'location-precision', title: 'Sharing reports safely — your location', section: 'Privacy',
    keywords: ['location', 'gps', 'precise', 'position', 'privacy', 'safe'],
    paragraphs: [
      'You choose how precisely a report is placed — a broad area is often enough for neighbours to find it. Your exact GPS is never required.',
      'Reports show a public location you pick; your device position is only used if you explicitly tap "use my location".',
    ],
  },
  {
    id: 'community-submission', title: 'What "community submission" means', section: 'Trust',
    keywords: ['community', 'submission', 'unverified', 'source'],
    paragraphs: [
      'It means the report came from a regular member, not a verified outlet or reviewer. It can still be completely accurate — it just has not passed independent checks yet.',
      'Treat it as a lead, not a fact: look for confirmations and evidence before you rely on it.',
    ],
  },
  {
    id: 'notifications-quiet', title: 'Notifications and quiet controls', section: 'Places & alerts',
    keywords: ['notification', 'alert', 'quiet', 'mute', 'digest', 'frequency'],
    paragraphs: [
      'Every follow has its own frequency — instant, digest or muted — so you are never flooded. Incident follows work the same way.',
      'Your briefing schedule is separate: pick morning, evening and/or weekly delivery times in your timezone from the briefing page.',
    ],
  },
  {
    id: 'reporting-problem', title: 'Flagging a problem with a report', section: 'Reporting',
    keywords: ['flag', 'problem', 'moderation', 'spam', 'dangerous', 'appeal'],
    paragraphs: [
      'If a report looks wrong, dangerous or abusive, use Report on it — moderators review flags and can hide or remove content.',
      'If your own report is actioned, you can appeal: a different reviewer takes a second look.',
    ],
  },
  {
    id: 'privacy-controls', title: 'Your privacy controls', section: 'Privacy',
    keywords: ['privacy', 'private', 'profile', 'anonymous', 'data'],
    paragraphs: [
      'Control who sees your profile and your home place from Settings → Privacy. You can report under your handle or anonymously — anonymous reports carry no public author.',
      'Preferences like guidance hints, motion and autoplay live under Preferences and sync across your devices.',
    ],
  },
];

/* ------------------------------------------------------------- demos ---- */

export interface DemoMeta {
  id: string;
  title: string;
  blurb: string;
  feature: string; // marks explored on completion
  steps: number;
}

export const DEMOS: DemoMeta[] = [
  { id: 'feed', title: 'Browse the feed', blurb: 'Segments, cards and the new-items pill', feature: 'feed', steps: 4 },
  { id: 'map', title: 'Open a map marker', blurb: 'Markers, clusters and the preview card', feature: 'map', steps: 4 },
  { id: 'report', title: 'Submit a report', blurb: 'From first word to published-unverified', feature: 'report', steps: 5 },
  { id: 'follow', title: 'Follow a place', blurb: 'Frequency choices and what changes', feature: 'follow-geo', steps: 4 },
  { id: 'verify', title: 'Understand verification', blurb: 'How a report earns its label', feature: 'verification', steps: 5 },
];
