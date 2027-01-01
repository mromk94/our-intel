/**
 * Plain-language layer — single source of truth for glossary
 * explanations and friendly error mapping. Mirrors mobile
 * `design_system/plain.dart`. See docs/design/LANGUAGE-STANDARDS.md.
 */

export const GLOSSARY = {
  intel: 'A report about something happening in a place.',
  verification: 'Checks that decide how much a report can be trusted.',
  corroboration: 'Other people independently reporting the same thing.',
  evidence: 'A photo, video or recording that supports a report.',
  developing: 'A situation still unfolding — it updates as new reports arrive.',
  followingPlace: 'See new reports from an area in your feed.',
  anonymous: 'Publish without your name — your identity stays hidden from the public.',
} as const;

export type GlossaryKey = keyof typeof GLOSSARY;

/**
 * Maps raw API/transport errors to plain, reassuring messages.
 * Never leaks codes, stack fragments or system vocabulary.
 */
export function friendlyError(raw?: string | null, fallback = 'Something went wrong. Please try again.') {
  const s = (raw ?? '').toLowerCase();
  if (!s) return fallback;
  if (/network|fetch failed|econn|timeout|timed out|socket/.test(s))
    return 'Our Intel is having trouble connecting right now. Please try again shortly.';
  if (/503|502|500|unavailable|internal/.test(s))
    return 'Our Intel is having a problem on our side. Please try again shortly.';
  if (/401|unauthorized|unauthenticated|invalid token|bearer|missing token|session/.test(s))
    return 'Please sign in to continue.';
  if (/403|forbidden|permission/.test(s))
    return "You don't have access to do that.";
  if (/404|not found/.test(s))
    return "We couldn't find that — it may have been moved or removed.";
  if (/409|conflict|already|duplicate/.test(s))
    return 'That already exists — nothing more to do.';
  if (/422|400|validat|required/.test(s))
    return 'Something looks missing or incomplete — please check and try again.';
  if (/429|rate.?limit|too many/.test(s))
    return "You're doing that a bit fast — give it a moment and try again.";
  return raw && raw.length < 90 ? raw : fallback;
}
