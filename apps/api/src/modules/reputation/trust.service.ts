/**
 * TrustService — gathers decayed evidence from the ledgers and produces
 * versioned TrustAssessment snapshots. Independent of the points engine:
 * it reads contributions as evidence and never moves a point. Writes only
 * trust_assessments + the account's trust mirror — never authority fields.
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  computeTrustScore,
  decayedWeight,
  DEFAULT_TRUST_CONFIG,
  TRUST_MODEL_VERSION,
  type TrustConfig,
  type TrustEvidence,
} from '../../common/trust';
import { PrismaService } from '../../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

/** Recompute cadence — an assessment fresher than this is served as-is. */
const FRESH_MS = 3_600_000;

@Injectable()
export class TrustService {
  constructor(private readonly prisma: PrismaService) {}

  /** Config resolution: 'trust:model' rule row merged over the defaults. */
  async config(tx: Tx | PrismaService = this.prisma): Promise<TrustConfig> {
    const row = await tx.reputationRule.findUnique({ where: { key: 'trust:model' } });
    const over = (row?.value ?? {}) as Partial<TrustConfig>;
    return {
      ...DEFAULT_TRUST_CONFIG,
      ...over,
      labels: over.labels?.length ? over.labels : DEFAULT_TRUST_CONFIG.labels,
    };
  }

  /** Latest assessment — recomputes when stale. */
  async assess(userId: string) {
    const latest = await this.prisma.trustAssessment.findFirst({
      where: { userId },
      orderBy: { computedAt: 'desc' },
    });
    if (latest && Date.now() - latest.computedAt.getTime() < FRESH_MS) return latest;
    return this.recompute(userId);
  }

  /**
   * Gather decayed evidence → score → persist assessment + mirror the
   * account's trust fields. Atomic: snapshot and mirror commit together.
   */
  async recompute(userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const cfg = await this.config(tx);
      const ev = await this.gatherEvidence(tx, userId, cfg);
      const result = computeTrustScore(ev, cfg);
      const assessment = await tx.trustAssessment.create({
        data: {
          userId,
          modelVersion: cfg.version ?? TRUST_MODEL_VERSION,
          score: result.score,
          label: result.label,
          provisional: result.provisional,
          leaderboardEligible: result.leaderboardEligible,
          factors: {
            observations: ev.observations,
            halfLifeDays: cfg.halfLifeDays,
            factors: result.factors,
          } as unknown as Prisma.InputJsonValue,
        },
      });
      await tx.reputationAccount.upsert({
        where: { userId },
        create: {
          userId,
          trustScore: result.score ?? 0,
          trustLabel: result.label,
          trustProvisional: result.provisional,
        },
        update: {
          trustScore: result.score ?? 0,
          trustLabel: result.label,
          trustProvisional: result.provisional,
        },
      });
      return assessment;
    });
  }

  /** Gather + decay the evidence dimensions from the ledgers. */
  private async gatherEvidence(tx: Tx, userId: string, cfg: TrustConfig): Promise<TrustEvidence> {
    const now = new Date();
    const w = (d: Date) => decayedWeight(d, cfg.halfLifeDays, now);

    const [reports, contributions, flags] = await Promise.all([
      tx.intelReport.findMany({
        where: { authorId: userId, verificationStatus: { in: ['VERIFIED', 'FALSE_OR_RETRACTED', 'DISPUTED'] } },
        select: { verificationStatus: true, createdAt: true },
      }),
      tx.civicContribution.findMany({
        where: { userId },
        select: { contributionType: true, status: true, sourceType: true, sourceId: true, createdAt: true },
      }),
      tx.reputationFlag.findMany({
        where: {
          userId,
          OR: [
            { flagType: 'DUPLICATE_SUBMISSION', status: { not: 'DISMISSED' } },
            { flagType: 'RECIPROCAL_VALIDATION', status: 'OPEN' },
          ],
        },
        select: { flagType: true },
      }),
    ]);

    const ev: TrustEvidence = {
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
      observations: contributions.length,
    };
    for (const r of reports) {
      const dw = w(r.createdAt);
      if (r.verificationStatus === 'VERIFIED') ev.verifiedReportsW += dw;
      else if (r.verificationStatus === 'FALSE_OR_RETRACTED') ev.falseReportsW += dw;
      else ev.disputedReportsW += dw;
    }
    const fabricatedSources = new Set<string>();
    const weeks = new Set<number>();
    for (const c of contributions) {
      const dw = w(c.createdAt);
      weeks.add(Math.floor(c.createdAt.getTime() / (7 * 86_400_000)));
      if (c.contributionType === 'VALIDATION_CONFIRMED') {
        if (c.status === 'EVALUATED') ev.validationsConfirmedW += dw;
        else if (c.status === 'VOIDED') ev.validationsReversedW += dw;
      } else if (c.contributionType === 'REPORT_CORROBORATED' && c.status === 'EVALUATED') {
        ev.corroborationsW += dw;
      } else if (c.contributionType === 'CORRECTION_ACCEPTED' && c.status === 'EVALUATED') {
        ev.correctionsW += dw;
      }
      // Confirmed fabrication: a VOIDED contribution on the user's own
      // report — reversed for FALSE_OR_RETRACTED or content removal.
      if (
        c.status === 'VOIDED' &&
        c.sourceType === 'intel_report' &&
        c.sourceId &&
        ['REPORT_SUBMITTED', 'REPORT_VALIDATED', 'REPORT_CORROBORATED'].includes(c.contributionType)
      ) {
        fabricatedSources.add(c.sourceId);
      }
    }
    ev.confirmedFabrications = fabricatedSources.size;
    ev.activeWeeks = weeks.size;
    for (const f of flags) {
      if (f.flagType === 'DUPLICATE_SUBMISSION') ev.duplicateFlags += 1;
      if (f.flagType === 'RECIPROCAL_VALIDATION') ev.openReciprocalFlags += 1;
    }
    return ev;
  }

  /**
   * Owner-facing explainability — what helped, what hurt, whether the
   * classification is provisional, and where to request a human review.
   * Sensitive thresholds stay server-side; factors carry plain summaries.
   */
  async explain(userId: string) {
    const assessment = await this.assess(userId);
    const f = assessment.factors as { factors?: { key: string; direction: string; summary: string }[] };
    return {
      score: assessment.score,
      label: assessment.label,
      provisional: assessment.provisional,
      modelVersion: assessment.modelVersion,
      computedAt: assessment.computedAt,
      factors: f.factors ?? [],
      // A human review path — never an automatic reclassification.
      reviewPath: {
        kind: 'APPEAL',
        hint: 'File an appeal referencing this assessment — a human reviews trust classifications; they are never overturned automatically.',
      },
    };
  }
}
