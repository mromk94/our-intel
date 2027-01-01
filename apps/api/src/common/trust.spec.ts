import {
  computeTrustScore,
  decayedWeight,
  DEFAULT_TRUST_CONFIG,
  type TrustEvidence,
} from './trust';

const ev = (over: Partial<TrustEvidence> = {}): TrustEvidence => ({
  verifiedReportsW: 0,
  falseReportsW: 0,
  disputedReportsW: 0,
  validationsConfirmedW: 0,
  validationsReversedW: 0,
  corroborationsW: 0,
  correctionsW: 0,
  confirmedFabrications: 0,
  duplicateFlags: 0,
  openReciprocalFlags: 0,
  activeWeeks: 0,
  observations: 0,
  ...over,
});

describe('trust engine (P04)', () => {
  it('unknown ≠ poor — a brand-new user has NO score, not a bad one', () => {
    const r = computeTrustScore(ev(), DEFAULT_TRUST_CONFIG);
    expect(r.score).toBeNull();
    expect(r.label).toBe('New Record');
    expect(r.provisional).toBe(true);
    expect(r.leaderboardEligible).toBe(false);
    expect(r.factors[0].direction).toBe('neutral');
  });

  it('thin history stays provisional — confidence shrinks toward neutral', () => {
    // 4 observations, perfect record → visible but provisional score.
    const r = computeTrustScore(
      ev({ verifiedReportsW: 4, observations: 4, activeWeeks: 2 }),
      DEFAULT_TRUST_CONFIG,
    );
    expect(r.provisional).toBe(true);
    expect(r.score).not.toBeNull();
    // Confidence 4/(4+8)=1/3 → score is pulled toward 50, not to 100.
    expect(r.score!).toBeLessThan(75);
    expect(r.score!).toBeGreaterThan(50);
  });

  it('sustained accurate history reaches the senior bands', () => {
    const r = computeTrustScore(
      ev({
        verifiedReportsW: 30,
        validationsConfirmedW: 15,
        corroborationsW: 12,
        correctionsW: 4,
        activeWeeks: 26,
        observations: 60,
      }),
      DEFAULT_TRUST_CONFIG,
    );
    expect(r.provisional).toBe(false);
    expect(['Reliable', 'Highly Reliable']).toContain(r.label);
    expect(r.leaderboardEligible).toBe(true);
  });

  it('rejected reports ≠ dishonesty — accuracy drops, no fabrication label', () => {
    const r = computeTrustScore(
      ev({
        verifiedReportsW: 2,
        falseReportsW: 8, // reports found inaccurate — not fabricated
        observations: 20,
        activeWeeks: 10,
      }),
      DEFAULT_TRUST_CONFIG,
    );
    // Damage is bounded by the accuracy component — no fabrication penalty.
    expect(r.factors.every((f) => f.key !== 'fabrication')).toBe(true);
    expect(r.score!).toBeGreaterThan(20);
    expect(r.score!).toBeLessThan(50);
  });

  it('one incident cannot disproportionately damage an account', () => {
    const clean = computeTrustScore(
      ev({ verifiedReportsW: 30, observations: 40, activeWeeks: 20 }),
      DEFAULT_TRUST_CONFIG,
    );
    const oneIncident = computeTrustScore(
      ev({
        verifiedReportsW: 30,
        confirmedFabrications: 1,
        observations: 41,
        activeWeeks: 20,
      }),
      DEFAULT_TRUST_CONFIG,
    );
    // A single confirmed fabrication is a real hit, capped at the incident cap.
    expect(clean.score! - oneIncident.score!).toBeLessThanOrEqual(
      DEFAULT_TRUST_CONFIG.singleIncidentPenalty + 2,
    );
    expect(oneIncident.score!).toBeGreaterThan(50); // still net-reliable
  });

  it('fabrication damage is jointly capped — many incidents cannot zero a user', () => {
    const r = computeTrustScore(
      ev({
        verifiedReportsW: 10,
        confirmedFabrications: 10, // far beyond the cap
        observations: 30,
        activeWeeks: 12,
      }),
      DEFAULT_TRUST_CONFIG,
    );
    const fabricationFactor = r.factors.find((f) => f.key === 'fabrication')!;
    expect(fabricationFactor.direction).toBe('negative');
    // Total fabrication damage is capped at fabricationCap (30).
    expect(r.score!).toBeGreaterThan(20);
  });

  it('time decay — old observations weigh less than recent ones', () => {
    const now = new Date();
    const fresh = decayedWeight(now, 180, now);
    const yearAgo = decayedWeight(new Date(now.getTime() - 365 * 86_400_000), 180, now);
    expect(fresh).toBe(1);
    expect(yearAgo).toBeLessThan(0.3);
    expect(yearAgo).toBeGreaterThan(0);
  });

  it('coordinated-validation flags dampen validation accuracy', () => {
    const clean = computeTrustScore(
      ev({ validationsConfirmedW: 20, observations: 30, verifiedReportsW: 10 }),
      DEFAULT_TRUST_CONFIG,
    );
    const flagged = computeTrustScore(
      ev({
        validationsConfirmedW: 20,
        openReciprocalFlags: 1,
        observations: 30,
        verifiedReportsW: 10,
      }),
      DEFAULT_TRUST_CONFIG,
    );
    expect(flagged.score!).toBeLessThan(clean.score!);
    // Dampened, not zeroed — a flag is suspicion, not a verdict.
    expect(flagged.score!).toBeGreaterThan(clean.score! - 15);
  });

  it('labels are configurable via the trust:model rule', () => {
    const cfg = {
      ...DEFAULT_TRUST_CONFIG,
      labels: [
        { key: 'VETERAN', label: 'Community Veteran', minScore: 60, minObservations: 5 },
        { key: 'NEW_RECORD', label: 'New Record', minScore: 0, minObservations: 0 },
      ],
    };
    const r = computeTrustScore(
      ev({ verifiedReportsW: 8, observations: 8, activeWeeks: 6 }),
      cfg,
    );
    expect(r.label).toBe('Community Veteran');
  });

  it('leaderboard eligibility needs evidence AND a minimum score', () => {
    const poor = computeTrustScore(
      ev({ falseReportsW: 20, observations: 25, activeWeeks: 8 }),
      DEFAULT_TRUST_CONFIG,
    );
    expect(poor.leaderboardEligible).toBe(false);
    const solid = computeTrustScore(
      ev({ verifiedReportsW: 15, observations: 20, activeWeeks: 8 }),
      DEFAULT_TRUST_CONFIG,
    );
    expect(solid.leaderboardEligible).toBe(true);
  });

  it('factors are explainable — positive/negative directions + summaries', () => {
    const r = computeTrustScore(
      ev({
        verifiedReportsW: 12,
        corroborationsW: 5,
        confirmedFabrications: 1,
        observations: 20,
        activeWeeks: 10,
      }),
      DEFAULT_TRUST_CONFIG,
    );
    const dirs = new Map(r.factors.map((f) => [f.key, f.direction]));
    expect(dirs.get('report_accuracy')).toBe('positive');
    expect(dirs.get('corroboration')).toBe('positive');
    expect(dirs.get('fabrication')).toBe('negative');
    for (const f of r.factors) expect(f.summary.length).toBeGreaterThan(10);
  });
});
