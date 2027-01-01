/**
 * Trust & quality engine — the reliability measurement component.
 * Independent of Intel Points by construction: it reads the contribution
 * ledger as *evidence* and writes nothing but TrustAssessment snapshots +
 * the account's trust label mirror. A high-volume contributor is not
 * automatically trustworthy; a low-volume contributor is not untrustworthy.
 *
 * Model doctrine:
 *  - Versioned + configurable: TRUST_MODEL_VERSION pins the formula;
 *    reputation_rules 'trust:model' overrides thresholds — never history.
 *  - Evidence-shrunk score: observations shrink a 50-prior toward the
 *    measured rate, so thin history regresses to neutral rather than
 *    manufacturing confidence. score=null means UNKNOWN, not poor.
 *  - Time decay: observations decay at a half-life — old reliability
 *    matters less than recent behavior.
 *  - Incident caps: one incident can never disproportionately damage an
 *    account — negative components are individually and jointly capped.
 *  - Anti-manipulation: open reciprocal-validation flags dampen the
 *    validation-accuracy component (reviewed signal, not a verdict).
 *  - Rejected reports ≠ dishonesty — only *confirmed fabrication*
 *    (moderation/false-verdict reversals) damages trust. Incomplete,
 *    outdated or unverified reports are neutral evidence.
 *  - Report severity is never a signal.
 */
import type { ContributionQuality } from '@prisma/client';

export const TRUST_MODEL_VERSION = 'v1';

export interface TrustLabelBand {
  key: string;
  label: string;
  minScore: number;
  minObservations: number;
}

export interface TrustConfig {
  version: string;
  /** Observations below this → provisional classification. */
  minObservations: number;
  /** Observations below this → score is null (unknown, not poor). */
  unknownBelow: number;
  /** Observation half-life in days. */
  halfLifeDays: number;
  /** Shrinkage prior (neutral point). */
  prior: number;
  /** Evidence shrink constant: confidence = obs/(obs+k). */
  shrinkK: number;
  /** Display bands, evaluated top-down; first satisfied band wins. */
  labels: TrustLabelBand[];
  /** Minimum score for leaderboard eligibility. */
  leaderboardMinScore: number;
  /** Max damage a single fabrication incident can cause. */
  singleIncidentPenalty: number;
  /** Joint cap on all fabrication damage. */
  fabricationCap: number;
  /** Per-flag duplicate/abuse penalty (capped). */
  duplicatePenalty: number;
  duplicateCap: number;
}

export const DEFAULT_TRUST_CONFIG: TrustConfig = {
  version: TRUST_MODEL_VERSION,
  minObservations: 10,
  unknownBelow: 3,
  halfLifeDays: 180,
  prior: 50,
  shrinkK: 8,
  labels: [
    { key: 'HIGHLY_RELIABLE', label: 'Highly Reliable', minScore: 88, minObservations: 40 },
    { key: 'RELIABLE', label: 'Reliable', minScore: 70, minObservations: 20 },
    { key: 'ESTABLISHED', label: 'Established', minScore: 55, minObservations: 10 },
    { key: 'DEVELOPING', label: 'Developing', minScore: 0, minObservations: 3 },
    { key: 'NEW_RECORD', label: 'New Record', minScore: 0, minObservations: 0 },
  ],
  leaderboardMinScore: 40,
  singleIncidentPenalty: 15,
  fabricationCap: 30,
  duplicatePenalty: 3,
  duplicateCap: 9,
};

/** Time-decayed evidence bundle — gathered from the ledgers, not points. */
export interface TrustEvidence {
  /** Decayed observation weights per signal. */
  verifiedReportsW: number;
  falseReportsW: number;
  disputedReportsW: number;
  validationsConfirmedW: number;
  validationsReversedW: number;
  corroborationsW: number;
  correctionsW: number;
  /** Count of distinct reports whose contributions reversed for fabrication. */
  confirmedFabrications: number;
  /** Non-dismissed duplicate/abuse flags (review-queue derived). */
  duplicateFlags: number;
  /** Open reciprocal-validation flags → dampens validation accuracy. */
  openReciprocalFlags: number;
  /** Distinct UTC weeks containing at least one contribution. */
  activeWeeks: number;
  /** Total (undecayed) contribution rows — the observation count. */
  observations: number;
}

export interface TrustFactor {
  key: string;
  direction: 'positive' | 'negative' | 'neutral';
  /** Human-readable, threshold-free explanation. */
  summary: string;
}

export interface TrustResult {
  score: number | null;
  label: string;
  labelKey: string;
  provisional: boolean;
  leaderboardEligible: boolean;
  factors: TrustFactor[];
}

const decay = (createdAt: Date, halfLifeDays: number, now = new Date()) => {
  const days = Math.max(0, (now.getTime() - createdAt.getTime()) / 86_400_000);
  return Math.pow(0.5, days / halfLifeDays);
};

/** Weight helper for callers gathering raw rows — pure + testable. */
export function decayedWeight(createdAt: Date, halfLifeDays: number, now?: Date) {
  return decay(createdAt, halfLifeDays, now);
}

export function qualityCountsAsAccuracy(q: ContributionQuality): 'positive' | 'negative' | 'neutral' {
  if (q === 'VALIDATED' || q === 'HIGH_QUALITY') return 'positive';
  if (q === 'REJECTED' || q === 'REVERSED') return 'negative';
  return 'neutral';
}

export function computeTrustScore(ev: TrustEvidence, cfg: TrustConfig): TrustResult {
  const observations = ev.observations;
  const confidence = observations / (observations + cfg.shrinkK);
  const factors: TrustFactor[] = [];

  // ---- accuracy components -------------------------------------------------
  const decidedW = ev.verifiedReportsW + ev.falseReportsW + ev.disputedReportsW * 0.5;
  let score = cfg.prior;
  if (decidedW > 0) {
    const acc = (ev.verifiedReportsW + ev.disputedReportsW * 0.5) / decidedW;
    const delta = (acc - 0.5) * 40 * Math.min(1, decidedW / 10);
    score += delta;
    factors.push({
      key: 'report_accuracy',
      direction: delta >= 0 ? 'positive' : 'negative',
      summary:
        delta >= 0
          ? 'Your reports have held up under independent verification.'
          : 'Several of your reports were later found inaccurate.',
    });
  }

  const valTotal = ev.validationsConfirmedW + ev.validationsReversedW;
  if (valTotal > 0) {
    let valAcc = ev.validationsConfirmedW / valTotal;
    // Coordinated-validation protection: open ring flags halve the
    // influence of the validation-accuracy component.
    if (ev.openReciprocalFlags > 0) valAcc *= 0.5;
    const delta = (valAcc - 0.5) * 20 * Math.min(1, valTotal / 10);
    score += delta;
    factors.push({
      key: 'validation_accuracy',
      direction: delta >= 0 ? 'positive' : 'negative',
      summary:
        delta >= 0
          ? 'Your independent validations have been confirmed accurate.'
          : 'Some of your validations did not hold up on review.',
    });
  }

  // ---- volume-independent reliability positives ----------------------------
  if (ev.corroborationsW > 0) {
    const delta = Math.min(ev.corroborationsW * 1.5, 12);
    score += delta;
    factors.push({
      key: 'corroboration',
      direction: 'positive',
      summary: 'Independent contributors have corroborated your reports.',
    });
  }
  if (ev.correctionsW > 0) {
    const delta = Math.min(ev.correctionsW * 1, 6);
    score += delta;
    factors.push({
      key: 'corrections',
      direction: 'positive',
      summary: 'You have issued accepted corrections — owning errors counts.',
    });
  }
  if (ev.activeWeeks > 1) {
    const delta = Math.min(ev.activeWeeks * 0.5, 6);
    score += delta;
    factors.push({
      key: 'consistency',
      direction: 'positive',
      summary: 'Sustained, spread-out contribution history.',
    });
  }

  // ---- negatives — capped, fabrication-only --------------------------------
  if (ev.confirmedFabrications > 0) {
    const delta = -Math.min(
      ev.confirmedFabrications * cfg.singleIncidentPenalty,
      cfg.fabricationCap,
    );
    score += delta;
    factors.push({
      key: 'fabrication',
      direction: 'negative',
      summary:
        'Confirmed fabrication or manipulation was found in your history — ' +
        'this is the only rejection-adjacent signal that lowers trust.',
    });
  }
  if (ev.duplicateFlags > 0) {
    const delta = -Math.min(ev.duplicateFlags * cfg.duplicatePenalty, cfg.duplicateCap);
    score += delta;
    factors.push({
      key: 'duplicates',
      direction: 'negative',
      summary: 'Repeated duplicate or abusive submissions were flagged for review.',
    });
  }

  // ---- shrinkage: thin evidence regresses toward neutral --------------------
  score = cfg.prior + (score - cfg.prior) * confidence;
  score = Math.max(0, Math.min(100, Math.round(score)));

  const provisional = observations < cfg.minObservations;
  const unknown = observations < cfg.unknownBelow;
  const effectiveScore = unknown ? null : score;

  const band = cfg.labels.find(
    (b) => (effectiveScore ?? 0) >= b.minScore && observations >= b.minObservations,
  ) ?? cfg.labels[cfg.labels.length - 1];

  if (factors.length === 0) {
    factors.push({
      key: 'history',
      direction: 'neutral',
      summary: 'Not enough contribution history yet to assess reliability.',
    });
  }

  return {
    score: effectiveScore,
    label: band.label,
    labelKey: band.key,
    provisional,
    leaderboardEligible: !unknown && score >= cfg.leaderboardMinScore,
    factors,
  };
}
