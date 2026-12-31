/**
 * Pure resolution scoring — separated from Prisma so it can be unit
 * tested without a database. Given the comma-separated parts of a query
 * and candidate entities (each with its ancestor path), score how well
 * the remaining parts match the ancestors.
 */
import type { GeoEntityType, GeoSearchHit } from './geography.service';

export interface ResolvedCandidate extends GeoSearchHit {
  type: GeoEntityType;
}

/** Number words → digits ("phase one" → "phase 1"). */
const NUMBER_WORDS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5',
  six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
};

export function normalizeTerm(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip combining diacritics
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .map((w) => NUMBER_WORDS[w] ?? w)
    .join(' ');
}

function termMatch(needle: string, haystack: string): 'exact' | 'prefix' | 'partial' | null {
  const n = normalizeTerm(needle);
  const h = normalizeTerm(haystack);
  if (!n || !h) return null;
  if (n === h) return 'exact';
  if (h.startsWith(n)) return 'prefix';
  if (h.includes(n) || n.includes(h)) return 'partial';
  return null;
}

const TYPE_WEIGHT: Record<GeoEntityType, number> = {
  LOCALITY: 40,
  LANDMARK: 35,
  ADMIN_AREA: 30,
  COUNTRY: 25,
};

/**
 * Score = entity-type weight + direct match quality on the first part
 * + ancestor-context match for the remaining parts + small population
 * tiebreak.
 */
export function scoreCandidates(parts: string[], hits: GeoSearchHit[]): ResolvedCandidate[] {
  if (!parts.length) return [];
  const [specific, ...context] = parts;
  return hits
    .map((hit) => {
      let score = TYPE_WEIGHT[hit.type];
      const direct = termMatch(specific, hit.name);
      if (!direct) score -= 20;
      else score += { exact: 40, prefix: 25, partial: 10 }[direct];

      for (const part of context) {
        const matched = hit.path.some(
          (segment) => termMatch(part, segment) !== null,
        );
        score += matched ? 20 : -10;
      }
      // Populated places win ties.
      score += Math.min((hit.population ?? 0) / 1_000_000, 10);
      return { ...hit, score: Math.round(score * 10) / 10 };
    })
    .sort((a, b) => b.score - a.score);
}
