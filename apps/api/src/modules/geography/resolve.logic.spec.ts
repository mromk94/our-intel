import { normalizeTerm, scoreCandidates } from './resolve.logic';
import type { GeoSearchHit } from './geography.service';

const hit = (over: Partial<GeoSearchHit>): GeoSearchHit => ({
  type: 'LOCALITY',
  id: 'id-1',
  name: 'Lekki',
  path: ['Nigeria', 'Lagos', 'Eti Osa', 'Lekki'],
  population: null,
  score: 0,
  ...over,
});

describe('normalizeTerm', () => {
  it('strips diacritics and lowercases', () => {
    expect(normalizeTerm('  Île-de-France ')).toBe('ile-de-france');
  });

  it('maps number words to digits', () => {
    expect(normalizeTerm('Lekki Phase One')).toBe('lekki phase 1');
  });
});

describe('scoreCandidates', () => {
  it('returns [] for empty parts', () => {
    expect(scoreCandidates([], [hit({})])).toEqual([]);
  });

  it('ranks exact name matches above partial ones', () => {
    const lekki = hit({ id: 'a', name: 'Lekki' });
    const peninsula = hit({ id: 'b', name: 'Lekki Peninsula' });
    const scored = scoreCandidates(['Lekki'], [peninsula, lekki]);
    expect(scored[0].id).toBe('a');
  });

  it('uses context parts to disambiguate by ancestor path', () => {
    const lagos = hit({ id: 'lagos-lekki', path: ['Nigeria', 'Lagos', 'Eti Osa', 'Lekki'] });
    const ondo = hit({ id: 'ondo-lekki', path: ['Nigeria', 'Ondo State', 'Ilaje', 'Lekki'] });
    const scored = scoreCandidates(['Lekki', 'Lagos'], [ondo, lagos]);
    expect(scored[0].id).toBe('lagos-lekki');
    expect(scored[0].score).toBeGreaterThan(scored[1].score);
  });

  it('gives populated places the tiebreak', () => {
    const big = hit({ id: 'big', population: 401272 });
    const small = hit({ id: 'small', population: null });
    const scored = scoreCandidates(['Lekki'], [small, big]);
    expect(scored[0].id).toBe('big');
  });

  it('handles word-number equivalence in matching', () => {
    const phase = hit({ name: 'Lekki Phase 1' });
    const scored = scoreCandidates(['Lekki Phase One'], [phase]);
    expect(scored[0].score).toBeGreaterThan(60); // type weight + exact match
  });
});
