/**
 * Product personality (Prompt 19) — one shared microcopy bank and a
 * light haptic nudge so every surface speaks with the same warm,
 * clear, confident voice. Sensitive events never get praise or
 * gamified language — see `tone.ts` notes below.
 *
 * Rules: short sentences, second person, honest about uncertainty.
 * Never "Amazing!", streaks, points or confetti on crisis content.
 */

export const say = {
  /* ---- success ---- */
  published: 'Good find. Your report is now published.',
  queued: "Your report is saved. We'll send it when you're back online.",
  saved: 'Saved — find it in Collections.',
  unsaved: 'Removed from Saved.',
  confirmed: 'Confirmed — thanks for adding your sighting.',
  commentPosted: 'Posted.',
  followed: (place: string) => `Following ${place} — you'll hear when something changes.`,
  unfollowed: 'Unfollowed.',
  flagged: 'Flagged — moderators will take a look.',
  prefsSaved: 'Saved.',
  subscribed: (place: string) => `You'll get updates from ${place}.`,

  /* ---- empty states ---- */
  caughtUp: "You're all caught up.",
  nothingHere: 'Nothing new in this area yet.',
  nothingHereBody: 'When someone nearby reports something, it will show up here.',
  quietTopic: 'Nothing in this topic yet — try All topics or a wider scope.',
  quietScope: 'Nothing reported in this ring yet — widen the scope or check a nearby area.',
  feedFresh: 'Fresh intelligence will appear here as people report.',
  feedFollow: 'Follow correspondents and places to build your feed.',
  allCaughtUpBody: 'Report updates, confirmations and area alerts appear here.',
  noResults: (q: string) => `Nothing matches “${q}” yet.`,
  noResultsBody: 'Try a simpler word, or a nearby place name.',

  /* ---- loading ---- */
  loadingFeed: 'Pulling in the latest reports…',
  loadingAround: "Checking what's near you…",
  loadingBriefing: 'Assembling your briefing…',
  loadingReport: 'Opening the report…',
  loadingMap: 'Reading the map…',
  loadingIncidents: 'Checking developing situations…',
  loadingMore: 'Looking for more…',

  /* ---- neutral updates for sensitive content ---- */
  statusChanged: (status: string) => `This report is now marked ${status}.`,
  resolved: 'This situation has been marked resolved.',
};

/** Rotating contextual loading lines, picked per-mount. */
export const LOADING_LINES = [
  say.loadingFeed,
  'Checking for anything new…',
  'Almost there…',
];

/** Pick a stable loading line per mount (no layout flicker). */
export function loadingLine(seed?: string): string {
  const base = seed ?? LOADING_LINES[Math.floor(Math.random() * LOADING_LINES.length)];
  return base;
}

/**
 * Tiny haptic nudge for completed actions — maps to `navigator.vibrate`
 * on supporting devices (Android Chrome), silently no-ops elsewhere
 * (iOS Safari ignores the API entirely). One tier, always subtle.
 */
export function nudge(pattern: number | number[] = 8): void {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(pattern);
  } catch { /* haptics are a nicety, never a failure */ }
}
