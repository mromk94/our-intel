/**
 * Civic integrity engine — the anti-farming layer for the points,
 * ranking and achievement economy.
 *
 * Doctrine:
 *  - Signals are advisory. A flag NEVER punishes; only a human-confirmed
 *    IntegrityViolation applies consequences, and every application is
 *    auditable and appealable.
 *  - Reversals are compensating entries: the original transaction is
 *    preserved, a signed REVERSAL undoes it, the reason is recorded,
 *    and projections are recomputed — never deleted.
 *  - Delayed confirmation, not silent confiscation: when an account is
 *    under watch its computed awards defer into RewardHold rows that
 *    auto-release — points are postponed, not stolen.
 *  - Users see their standing and may appeal significant penalties;
 *    sensitive detector internals never leave the admin surface.
 *  - Detectors read platform data only — never IP addresses, never
 *    device fingerprints.
 */
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { Prisma, type ReputationFlagType, type User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { postTransaction } from '../../common/ledger';
import { TrustService } from './trust.service';
import { RanksService } from './ranks.service';

type Tx = Prisma.TransactionClient;

const MODEL_VERSION = 'integrity-v1';
const LEVEL_ORDER = ['CLEAR', 'REVIEW', 'WATCH', 'RESTRICTED'];

export interface IntegrityConfig {
  weights: Record<string, number>;
  signalCountCap: number;
  levels: { REVIEW: number; WATCH: number; RESTRICTED: number };
  holdAt: string;
  holdReleaseDays: number;
  provisionalBelowSignals: number;
  detectors: {
    duplicate: { minIdentical: number; windowDays: number };
    relationship: { minPairValidations: number; windowDays: number };
    reversal: { minReversals: number; minRatio: number };
    campaign: { minBurstEvents: number; requireMultiplier: boolean };
    lowQuality: { minZeroAward: number; windowDays: number };
    adminPattern: { minCorrections: number };
  };
}

const DEFAULT_CONFIG: IntegrityConfig = {
  weights: {
    RATE_SPIKE: 15, RECIPROCAL_VALIDATION: 25, DUPLICATE_SUBMISSION: 20,
    SOURCE_CAP_TRIP: 10, REPEATED_RELATIONSHIP: 25, REVERSAL_PATTERN: 20,
    CAMPAIGN_ABUSE: 20, LOW_QUALITY_PATTERN: 10, ADMIN_MANIPULATION: 30,
    OTHER: 10,
  },
  signalCountCap: 3,
  levels: { REVIEW: 25, WATCH: 50, RESTRICTED: 80 },
  holdAt: 'WATCH',
  holdReleaseDays: 7,
  provisionalBelowSignals: 2,
  detectors: {
    duplicate: { minIdentical: 3, windowDays: 7 },
    relationship: { minPairValidations: 4, windowDays: 30 },
    reversal: { minReversals: 3, minRatio: 0.4 },
    campaign: { minBurstEvents: 8, requireMultiplier: true },
    lowQuality: { minZeroAward: 5, windowDays: 7 },
    adminPattern: { minCorrections: 3 },
  },
};

/** Plain-language kind labels — user-facing, no detector internals. */
const KIND_LABEL: Record<string, string> = {
  RATE_SPIKE: 'unusually rapid activity',
  RECIPROCAL_VALIDATION: 'coordinated validation',
  DUPLICATE_SUBMISSION: 'repeated identical content',
  SOURCE_CAP_TRIP: 'repeated rewards from one source',
  REPEATED_RELATIONSHIP: 'sustained mutual-validation pattern',
  REVERSAL_PATTERN: 'repeated reward reversals',
  CAMPAIGN_ABUSE: 'campaign-period activity anomaly',
  LOW_QUALITY_PATTERN: 'repeated non-qualifying contributions',
  ADMIN_MANIPULATION: 'administrative point anomaly',
  OTHER: 'integrity review',
};

const VIOLATION_KINDS = new Set<string>([
  'RATE_SPIKE', 'RECIPROCAL_VALIDATION', 'DUPLICATE_SUBMISSION', 'SOURCE_CAP_TRIP',
  'REPEATED_RELATIONSHIP', 'REVERSAL_PATTERN', 'CAMPAIGN_ABUSE',
  'LOW_QUALITY_PATTERN', 'ADMIN_MANIPULATION', 'OTHER',
]);

@Injectable()
export class IntegrityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly trust: TrustService,
    private readonly ranks: RanksService,
  ) {}

  // -------------------------------------------------------------------
  // Config — reputation_rules['integrity:scoring'], merged over defaults
  // -------------------------------------------------------------------

  async config(tx: Tx | PrismaService = this.prisma): Promise<IntegrityConfig> {
    const row = await tx.reputationRule.findUnique({ where: { key: 'integrity:scoring' } });
    const v = (row?.value ?? {}) as Partial<IntegrityConfig>;
    return {
      ...DEFAULT_CONFIG, ...v,
      weights: { ...DEFAULT_CONFIG.weights, ...(v.weights ?? {}) },
      levels: { ...DEFAULT_CONFIG.levels, ...(v.levels ?? {}) },
      detectors: {
        duplicate: { ...DEFAULT_CONFIG.detectors.duplicate, ...(v.detectors?.duplicate ?? {}) },
        relationship: { ...DEFAULT_CONFIG.detectors.relationship, ...(v.detectors?.relationship ?? {}) },
        reversal: { ...DEFAULT_CONFIG.detectors.reversal, ...(v.detectors?.reversal ?? {}) },
        campaign: { ...DEFAULT_CONFIG.detectors.campaign, ...(v.detectors?.campaign ?? {}) },
        lowQuality: { ...DEFAULT_CONFIG.detectors.lowQuality, ...(v.detectors?.lowQuality ?? {}) },
        adminPattern: { ...DEFAULT_CONFIG.detectors.adminPattern, ...(v.detectors?.adminPattern ?? {}) },
      },
    };
  }

  /** Config is reputation_rules admin surface — audited here too. */
  async updateConfig(admin: User, value: Partial<IntegrityConfig>) {
    const row = await this.prisma.reputationRule.upsert({
      where: { key: 'integrity:scoring' },
      create: { key: 'integrity:scoring', value: value as Prisma.InputJsonValue, updatedById: admin.id },
      update: { value: value as Prisma.InputJsonValue, updatedById: admin.id },
    });
    await this.audit(admin, 'integrity.config_update', 'integrity:scoring', value as Prisma.InputJsonValue);
    return row;
  }

  // -------------------------------------------------------------------
  // Detectors — platform-data signals only, deduped OPEN flags
  // -------------------------------------------------------------------

  private flag(tx: Tx, input: { userId: string; flagType: ReputationFlagType; dedupeKey: string; details: Prisma.InputJsonValue }) {
    return tx.reputationFlag.upsert({
      where: { dedupeKey: input.dedupeKey },
      create: { userId: input.userId, flagType: input.flagType, dedupeKey: input.dedupeKey, details: input.details },
      update: { details: input.details, status: 'OPEN' },
    });
  }

  /**
   * Full detector sweep — runs every configured detector over recent
   * platform data and returns the flag ids it touched. Human review is
   * still required before anything acts on a signal.
   */
  async scan(at = new Date()) {
    const cfg = await this.config();
    const flagged = new Set<string>();
    const touched: string[] = [];
    const touch = async (userId: string, flagType: ReputationFlagType, dedupeKey: string, details: Prisma.InputJsonValue) => {
      await this.flag(this.prisma as never, { userId, flagType, dedupeKey, details });
      flagged.add(userId); touched.push(dedupeKey);
    };

    // a) Identical-content farming — normalized report text hash count.
    {
      const since = new Date(at.getTime() - cfg.detectors.duplicate.windowDays * 86_400_000);
      const reports = await this.prisma.intelReport.findMany({
        where: { authorId: { not: null }, createdAt: { gte: since } },
        select: { authorId: true, title: true, description: true, id: true },
      });
      const byAuthorHash = new Map<string, { author: string; hash: string; ids: string[] }>();
      for (const r of reports) {
        const hash = createHash('sha256')
          .update(`${r.title ?? ''} ${r.description}`.toLowerCase().replace(/\s+/g, ' ').trim())
          .digest('hex').slice(0, 16);
        const k = `${r.authorId}:${hash}`;
        const e = byAuthorHash.get(k) ?? { author: r.authorId!, hash, ids: [] };
        e.ids.push(r.id); byAuthorHash.set(k, e);
      }
      for (const g of byAuthorHash.values()) {
        if (g.ids.length >= cfg.detectors.duplicate.minIdentical) {
          await touch(g.author, 'DUPLICATE_SUBMISSION', `dup:${g.author}:${g.hash}`, {
            identicalCount: g.ids.length, reportIds: g.ids.slice(0, 20), windowDays: cfg.detectors.duplicate.windowDays,
          });
        }
      }
    }

    // b) Sustained mutual-validation relationships — pair ≥ threshold.
    {
      const since = new Date(at.getTime() - cfg.detectors.relationship.windowDays * 86_400_000);
      const validations = await this.prisma.civicContribution.findMany({
        where: { contributionType: 'VALIDATION_CONFIRMED', createdAt: { gte: since }, sourceId: { not: null } },
        select: { userId: true, sourceId: true },
      });
      const reports = await this.prisma.intelReport.findMany({
        where: { id: { in: validations.map((v) => v.sourceId!) } },
        select: { id: true, authorId: true },
      });
      const authorOf = new Map(reports.map((r) => [r.id, r.authorId]));
      const pairs = new Map<string, { validator: string; author: string; n: number }>();
      for (const v of validations) {
        const author = authorOf.get(v.sourceId!);
        if (!author || author === v.userId) continue;
        const k = `${v.userId}:${author}`;
        const e = pairs.get(k) ?? { validator: v.userId, author, n: 0 };
        e.n += 1; pairs.set(k, e);
      }
      for (const p of pairs.values()) {
        if (p.n >= cfg.detectors.relationship.minPairValidations) {
          await touch(p.validator, 'REPEATED_RELATIONSHIP', `relpair:${p.validator}:${p.author}`, {
            counterparty: p.author, validationsToCounterparty: p.n, windowDays: cfg.detectors.relationship.windowDays,
          });
        }
      }
    }

    // c) Reversal pattern — a user's awards keep being undone.
    {
      const txs = await this.prisma.intelPointTransaction.groupBy({
        by: ['userId', 'transactionType'],
        where: { transactionType: { in: ['REVERSAL', 'EARNED'] } },
        _count: { _all: true }, _sum: { amount: true },
      });
      const per = new Map<string, { reversals: number; earned: number }>();
      for (const g of txs) {
        const e = per.get(g.userId) ?? { reversals: 0, earned: 0 };
        if (g.transactionType === 'REVERSAL') e.reversals += g._count._all;
        else e.earned += g._count._all;
        per.set(g.userId, e);
      }
      for (const [userId, e] of per) {
        const denom = e.reversals + e.earned;
        const ratio = denom ? e.reversals / denom : 0;
        if (e.reversals >= cfg.detectors.reversal.minReversals && ratio >= cfg.detectors.reversal.minRatio) {
          await touch(userId, 'REVERSAL_PATTERN', `revpat:${userId}`, {
            reversals: e.reversals, earnedEvents: e.earned, reversalRatio: Math.round(ratio * 100) / 100,
          });
        }
      }
    }

    // d) Campaign-window burst — qualifying events inside an ACTIVE
    //    multiplier campaign past the burst threshold.
    {
      const campaigns = await this.prisma.campaign.findMany({
        where: { status: 'ACTIVE', ...(cfg.detectors.campaign.requireMultiplier ? { pointMultiplier: { gt: 1 } } : {}) },
      });
      for (const c of campaigns) {
        const bursts = await this.prisma.civicContribution.groupBy({
          by: ['userId'],
          where: { status: 'EVALUATED', awardedPoints: { gt: 0 }, createdAt: { gte: c.startsAt, lt: c.endsAt < at ? c.endsAt : at } },
          _count: { _all: true }, _sum: { awardedPoints: true },
        });
        for (const b of bursts) {
          if ((b._count._all ?? 0) < cfg.detectors.campaign.minBurstEvents) continue;
          await touch(b.userId, 'CAMPAIGN_ABUSE', `campburst:${c.id}:${b.userId}`, {
            campaignKey: c.key, qualifyingEvents: b._count._all,
            windowPoints: b._sum.awardedPoints, pointMultiplier: c.pointMultiplier,
          });
        }
      }
    }

    // e) Repeated zero-award contributions — volume farming.
    {
      const since = new Date(at.getTime() - cfg.detectors.lowQuality.windowDays * 86_400_000);
      const zeros = await this.prisma.civicContribution.groupBy({
        by: ['userId'],
        where: { createdAt: { gte: since }, awardedPoints: 0 },
        _count: { _all: true },
      });
      for (const z of zeros) {
        if ((z._count._all ?? 0) < cfg.detectors.lowQuality.minZeroAward) continue;
        await touch(z.userId, 'LOW_QUALITY_PATTERN', `lowq:${z.userId}:${since.toISOString().slice(0, 10)}`, {
          zeroAwardContributions: z._count._all, windowDays: cfg.detectors.lowQuality.windowDays,
        });
      }
    }

    // f) Administrative point manipulation — anomalous corrections.
    {
      const corrections = await this.prisma.intelPointTransaction.groupBy({
        by: ['userId'],
        where: { transactionType: 'ADMIN_CORRECTION' },
        _count: { _all: true },
      });
      for (const a of corrections) {
        if ((a._count._all ?? 0) < cfg.detectors.adminPattern.minCorrections) continue;
        await touch(a.userId, 'ADMIN_MANIPULATION', `adminpat:${a.userId}`, {
          adminCorrections: a._count._all,
        });
      }
    }

    // Re-assess every flagged user so the rollup reflects fresh signals.
    const assessed: string[] = [];
    for (const userId of flagged) {
      await this.assess(userId, at);
      assessed.push(userId);
    }
    return { flagsTouched: touched, assessed };
  }

  // -------------------------------------------------------------------
  // Risk assessment — weighted-signal rollup, versioned snapshot
  // -------------------------------------------------------------------

  /**
   * Compute + persist the account's integrity assessment. Weighted by
   * distinct open-signal classes (count-capped) plus the reversal-ratio
   * term; the level drives delayed-confirmation holds — nothing else.
   */
  async assess(userId: string, at = new Date()) {
    const cfg = await this.config();
    const [flags, reversalGroups] = await Promise.all([
      this.prisma.reputationFlag.findMany({
        where: { userId, status: { in: ['OPEN', 'UNDER_REVIEW'] } },
        select: { flagType: true },
      }),
      this.prisma.intelPointTransaction.groupBy({
        by: ['transactionType'],
        where: { userId, transactionType: { in: ['REVERSAL', 'EARNED'] } },
        _count: { _all: true },
      }),
    ]);
    const byType = new Map<string, number>();
    for (const f of flags) byType.set(f.flagType, (byType.get(f.flagType) ?? 0) + 1);

    let reversals = 0, earned = 0;
    for (const g of reversalGroups) {
      if (g.transactionType === 'REVERSAL') reversals = g._count._all;
      else earned = g._count._all;
    }
    const reversalRatio = reversals + earned ? reversals / (reversals + earned) : 0;

    const signals = [...byType.entries()].map(([type, count]) => ({
      type, count, weight: cfg.weights[type] ?? cfg.weights.OTHER,
      capped: Math.min(count, cfg.signalCountCap),
    }));
    let score = signals.reduce((s, x) => s + x.weight * x.capped, 0);
    score += Math.round(reversalRatio * 20); // persistent reversal residue
    score = Math.min(100, score);

    const level =
      score >= cfg.levels.RESTRICTED ? 'RESTRICTED'
      : score >= cfg.levels.WATCH ? 'WATCH'
      : score >= cfg.levels.REVIEW ? 'REVIEW' : 'CLEAR';
    const provisional = flags.length < cfg.provisionalBelowSignals;

    return this.prisma.$transaction(async (tx) => {
      const assessment = await tx.integrityAssessment.create({
        data: {
          userId, modelVersion: MODEL_VERSION, riskScore: score,
          level: level as never, provisional,
          factors: {
            signals: signals.filter((s) => s.count > 0),
            reversalRatio: Math.round(reversalRatio * 100) / 100,
            openFlags: flags.length,
            factors: [
              ...(flags.length ? [{ key: 'open_signals', summary: `${flags.length} open review signal(s)` }] : []),
              ...(reversalRatio > 0 ? [{ key: 'reversal_residue', summary: `${Math.round(reversalRatio * 100)}% of award events were reversed` }] : []),
            ],
          } as Prisma.InputJsonValue,
          computedAt: at,
        },
      });
      // Deferred-award gate — points delay while watch-level risk stands.
      await tx.reputationAccount.updateMany({
        where: { userId },
        data: { integrityHold: LEVEL_ORDER.indexOf(level) >= LEVEL_ORDER.indexOf(cfg.holdAt) },
      });
      return assessment;
    });
  }

  /** Latest assessment (or a fresh CLEAR compute if none exists). */
  async latest(userId: string) {
    const row = await this.prisma.integrityAssessment.findFirst({
      where: { userId }, orderBy: { computedAt: 'desc' },
    });
    return row ?? this.assess(userId);
  }

  // -------------------------------------------------------------------
  // Member surface — standing, deferred rewards, appeal path
  // -------------------------------------------------------------------

  /**
   * The member's integrity standing — level, deferred awards and any
   * appealable violations. Detector internals never leave this method.
   */
  async myStatus(userId: string) {
    const [assessment, holds, violations, appeals] = await Promise.all([
      this.latest(userId),
      this.prisma.rewardHold.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' }, take: 50,
        select: { id: true, points: true, status: true, reason: true, releaseAt: true, createdAt: true },
      }),
      this.prisma.integrityViolation.findMany({
        where: { userId },
        orderBy: { confirmedAt: 'desc' },
        select: { id: true, kind: true, severity: true, state: true, note: true, pointsReversed: true, confirmedAt: true },
      }),
      this.prisma.appeal.findMany({
        where: { userId, integrityViolationId: { not: null } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, appealRef: true, status: true, decisionNote: true, decidedAt: true, integrityViolationId: true, createdAt: true },
      }),
    ]);
    const appealOf = new Map(appeals.map((a) => [a.integrityViolationId, a]));
    return {
      level: assessment.level,
      provisional: assessment.provisional,
      assessedAt: assessment.computedAt,
      rewardsUnderReview: holds.filter((h) => h.status === 'HELD').length,
      deferredPoints: holds.filter((h) => h.status === 'HELD').reduce((s, h) => s + h.points, 0),
      holds: holds.map((h) => ({
        id: h.id, points: h.points, status: h.status,
        releaseAt: h.releaseAt, createdAt: h.createdAt,
      })),
      violations: violations.map((v) => ({
        id: v.id,
        label: KIND_LABEL[v.kind] ?? KIND_LABEL.OTHER,
        severity: v.severity,
        state: v.state,
        note: v.note,
        pointsReversed: v.pointsReversed,
        confirmedAt: v.confirmedAt,
        appealable: (v.state === 'CONFIRMED' || v.state === 'UPHELD') && !appealOf.has(v.id),
        appeal: appealOf.get(v.id)
          ? { ref: appealOf.get(v.id)!.appealRef, status: appealOf.get(v.id)!.status }
          : null,
      })),
      appeals: appeals.map((a) => ({
        ref: a.appealRef, status: a.status,
        decisionNote: a.decisionNote, decidedAt: a.decidedAt, createdAt: a.createdAt,
      })),
    };
  }

  /**
   * File an appeal against a confirmed/upheld violation — the fairness
   * loop. One appeal per violation (enforced by the @@unique column).
   */
  async appeal(userId: string, violationId: string, body: string) {
    if (!body?.trim() || body.trim().length < 10) {
      throw new BadRequestException('Explain your appeal in at least a sentence');
    }
    const v = await this.prisma.integrityViolation.findUnique({ where: { id: violationId } });
    if (!v || v.userId !== userId) throw new NotFoundException('Violation not found');
    if (v.state !== 'CONFIRMED' && v.state !== 'UPHELD') {
      throw new BadRequestException(`A ${v.state.toLowerCase()} violation cannot be appealed`);
    }
    return this.prisma.$transaction(async (tx) => {
      const appeal = await tx.appeal.create({
        data: {
          appealRef: `OI-A-${randomBytes(4).toString('hex').toUpperCase()}`,
          userId, body: body.trim(), integrityViolationId: violationId,
        },
      });
      await tx.integrityViolation.update({ where: { id: violationId }, data: { state: 'APPEALED' } });
      await tx.auditLog.create({
        data: {
          actorId: userId, action: 'integrity.appeal_filed',
          targetType: 'integrity_violation', targetId: violationId,
          metadata: { appealRef: appeal.appealRef, kind: v.kind },
        },
      });
      return appeal;
    });
  }

  /**
   * Decide an integrity appeal. OVERTURNED restores the reversed points
   * via a compensating ADJUSTMENT (never an edit) and re-runs the
   * assessment — the violation record itself is permanent history.
   */
  async decideAppeal(admin: User, appealId: string, outcome: 'UPHELD' | 'OVERTURNED' | 'MODIFIED', note: string) {
    if (!note?.trim()) throw new BadRequestException('A decision note is required');
    const appeal = await this.prisma.appeal.findUnique({
      where: { id: appealId }, include: { integrityViolation: true },
    });
    if (!appeal || !appeal.integrityViolation) throw new NotFoundException('Appeal not found');
    if (appeal.status !== 'OPEN') throw new BadRequestException(`Appeal is already ${appeal.status.toLowerCase()}`);
    const v = appeal.integrityViolation;

    return this.prisma.$transaction(async (tx) => {
      await tx.appeal.update({
        where: { id: appealId },
        data: { status: outcome, decisionById: admin.id, decisionNote: note.trim(), decidedAt: new Date() },
      });
      const vState = outcome === 'OVERTURNED' ? 'OVERTURNED' : 'UPHELD';
      await tx.integrityViolation.update({ where: { id: v.id }, data: { state: vState } });
      if (outcome === 'OVERTURNED' && v.pointsReversed > 0) {
        // Compensating restore — the reversal rows stay on the ledger.
        await postTransaction(tx as never, {
          userId: v.userId, amount: v.pointsReversed,
          transactionType: 'ADJUSTMENT',
          description: `Restored after appeal ${appeal.appealRef} (violation ${v.id})`,
          idempotencyKey: `appeal-restore:${v.id}`,
          actorRef: admin.id,
        });
      }
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'REPUTATION', aggregateId: v.userId,
          eventType: 'integrity.appeal_decision',
          payload: {
            key: `appeal-decision:${appeal.id}`,
            audience: 'users', userIds: [v.userId],
            title: outcome === 'OVERTURNED' ? 'Appeal upheld in your favour' : 'Appeal decided',
            body: outcome === 'OVERTURNED'
              ? `Your appeal ${appeal.appealRef} succeeded — ${v.pointsReversed} Intel Points were restored.`
              : `Your appeal ${appeal.appealRef} was reviewed — the original decision stands.`,
            targetType: 'USER', targetId: v.userId,
          },
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: admin.id, action: 'integrity.appeal_decided',
          targetType: 'appeal', targetId: appealId,
          metadata: { outcome, violationId: v.id, appealRef: appeal.appealRef },
        },
      });
      return { appealId, outcome, restored: outcome === 'OVERTURNED' ? v.pointsReversed : 0 };
    }).then(async (res) => {
      // Standing changes downstream — reassess so holds reflect reality.
      await this.assess(v.userId).catch(() => undefined);
      return res;
    });
  }

  // -------------------------------------------------------------------
  // Reward holds — delayed confirmation
  // -------------------------------------------------------------------

  /** Release a deferred award — posts the held EARNED idempotently. */
  async releaseHold(actor: User | null, holdId: string) {
    return this.prisma.$transaction(async (tx) => {
      const h = await tx.rewardHold.findUnique({ where: { id: holdId } });
      if (!h) throw new NotFoundException('Hold not found');
      if (h.status !== 'HELD') throw new BadRequestException(`Hold is already ${h.status.toLowerCase()}`);
      const posted = await postTransaction(tx as never, {
        userId: h.userId, contributionId: h.contributionId,
        amount: h.points, transactionType: 'EARNED',
        description: `Released hold — deferred award`,
        idempotencyKey: `hold:${h.id}`,
        actorRef: actor?.id ?? 'system',
      });
      if (posted.created) {
        await tx.civicContribution.update({
          where: { id: h.contributionId },
          data: { awardedPoints: h.points },
        });
        const c = await tx.civicContribution.findUnique({ where: { id: h.contributionId } })!;
        if (c) await this.bumpCounter(tx, c.userId, c.contributionType, 1);
        await tx.outboxEvent.create({
          data: {
            aggregateType: 'REPUTATION', aggregateId: h.userId,
            eventType: 'reputation.points_earned',
            payload: {
              key: `hold-released:${h.id}`,
              audience: 'users', userIds: [h.userId],
              title: 'Intel Points earned',
              body: `A reviewed reward posted — +${h.points} Intel Points.`,
              targetType: 'USER', targetId: h.userId,
            },
          },
        });
      }
      await tx.rewardHold.update({
        where: { id: h.id },
        data: { status: 'RELEASED', decidedById: actor?.id ?? null, decidedAt: new Date() },
      });
      if (actor) await this.auditIn(tx, actor, 'integrity.hold_release', h.id, { points: h.points });
      return { holdId, released: posted.created, points: h.points };
    });
  }

  /** Deny a hold — the deferred points never post. Audited. */
  async denyHold(admin: User, holdId: string, note: string) {
    if (!note?.trim()) throw new BadRequestException('A denial note is required');
    return this.prisma.$transaction(async (tx) => {
      const h = await tx.rewardHold.findUnique({ where: { id: holdId } });
      if (!h) throw new NotFoundException('Hold not found');
      if (h.status !== 'HELD') throw new BadRequestException(`Hold is already ${h.status.toLowerCase()}`);
      await tx.rewardHold.update({
        where: { id: h.id },
        data: { status: 'DENIED', reason: `${h.reason} · denied: ${note.trim()}`, decidedById: admin.id, decidedAt: new Date() },
      });
      await this.auditIn(tx, admin, 'integrity.hold_deny', h.id, { note: note.trim(), points: h.points });
      return { holdId, denied: true };
    });
  }

  /** Clock sweep — HELD rows past releaseAt release automatically. */
  async sweepHolds(at = new Date()) {
    const due = await this.prisma.rewardHold.findMany({
      where: { status: 'HELD', releaseAt: { lte: at } },
      select: { id: true },
    });
    const released: string[] = [];
    for (const h of due) {
      try {
        await this.releaseHold(null, h.id);
        released.push(h.id);
      } catch { /* a concurrent decision already closed it */ }
    }
    return released;
  }

  listHolds(status?: string) {
    return this.prisma.rewardHold.findMany({
      where: status ? { status: status.toUpperCase() as never } : undefined,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      include: {
        user: { select: { handle: true } },
        contribution: { select: { contributionType: true, createdAt: true } },
        decidedBy: { select: { handle: true } },
      },
      take: 200,
    });
  }

  // -------------------------------------------------------------------
  // Confirmed violations — the human-decision layer
  // -------------------------------------------------------------------

  /**
   * Confirm a violation — the ONLY path from signal to consequence.
   * Applies compensating reversals for the listed contributions,
   * resolves matching open flags, notifies the member in plain
   * language, and triggers trust/rank recalculation.
   */
  async confirmViolation(admin: User, dto: {
    userId: string; kind: string; note: string; severity?: string;
    contributionIds?: string[]; flagIds?: string[];
  }) {
    if (!VIOLATION_KINDS.has(dto.kind)) throw new BadRequestException(`Unknown violation kind ${dto.kind}`);
    if (!dto.note?.trim()) throw new BadRequestException('A public-safe note is required');
    const user = await this.prisma.user.findUnique({ where: { id: dto.userId } });
    if (!user) throw new NotFoundException('User not found');

    const result = await this.prisma.$transaction(async (tx) => {
      let reversed = 0;
      const ids = dto.contributionIds ?? [];
      for (const cid of ids) {
        const c = await tx.civicContribution.findFirst({
          where: { id: cid, userId: dto.userId, status: 'EVALUATED' },
        });
        if (!c) continue; // already voided/absent — never double-reverse
        await tx.civicContribution.update({
          where: { id: c.id }, data: { status: 'VOIDED', quality: 'REVERSED' },
        });
        await this.bumpCounter(tx, c.userId, c.contributionType, -1);
        if (c.awardedPoints !== 0) {
          const earned = await tx.intelPointTransaction.findFirst({
            where: { contributionId: c.id, transactionType: 'EARNED' }, select: { id: true },
          });
          const posted = await postTransaction(tx as never, {
            userId: c.userId, contributionId: c.id, amount: -c.awardedPoints,
            transactionType: 'REVERSAL',
            description: `REVERSAL of ${c.contributionType}: ${dto.note.trim()}`,
            reversalOfId: earned?.id ?? null,
            idempotencyKey: `violation-reverse:${c.id}`,
            actorRef: admin.id,
          });
          if (posted.created) reversed += c.awardedPoints;
        }
      }
      const violation = await tx.integrityViolation.create({
        data: {
          userId: dto.userId, kind: dto.kind as ReputationFlagType,
          severity: (dto.severity ?? 'MEDIUM').toUpperCase(),
          note: dto.note.trim(),
          evidence: {
            flagIds: dto.flagIds ?? [],
            note: dto.note.trim(),
          } as Prisma.InputJsonValue,
          contributionIds: ids as Prisma.InputJsonValue,
          pointsReversed: reversed,
          confirmedById: admin.id,
        },
      });
      // Matching open flags graduate to RESOLVED — the signal did its job.
      if (dto.flagIds?.length) {
        await tx.reputationFlag.updateMany({
          where: { id: { in: dto.flagIds }, status: { in: ['OPEN', 'UNDER_REVIEW'] } },
          data: { status: 'RESOLVED', resolvedById: admin.id, resolvedAt: new Date(), resolution: `Confirmed as violation ${violation.id}` },
        });
      }
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'REPUTATION', aggregateId: dto.userId,
          eventType: 'integrity.violation',
          payload: {
            key: `violation:${violation.id}`,
            audience: 'users', userIds: [dto.userId],
            title: 'A review adjusted your rewards',
            body: reversed > 0
              ? `A review found ${KIND_LABEL[dto.kind]} — ${reversed} Intel Points were returned. You may appeal this decision.`
              : `A review noted ${KIND_LABEL[dto.kind]} on your account. You may appeal this decision.`,
            targetType: 'USER', targetId: dto.userId,
          },
        },
      });
      await this.auditIn(tx, admin, 'integrity.violation_confirm', violation.id, {
        userId: dto.userId, kind: dto.kind, severity: dto.severity ?? 'MEDIUM',
        pointsReversed: reversed, contributions: ids,
      });
      return violation;
    });

    // Downstream eligibility is recomputed after reversal — rank and
    // board membership follow the corrected ledger, not stale standing.
    await this.trust.recompute(dto.userId).catch(() => undefined);
    await this.ranks.evaluate(dto.userId).catch(() => undefined);
    await this.assess(dto.userId).catch(() => undefined);
    return result;
  }

  // -------------------------------------------------------------------
  // Admin review surface — signals vs violations vs decisions
  // -------------------------------------------------------------------

  /** The signal queue, enriched with each user's current risk level. */
  async listSignals(status?: string) {
    const flags = await this.prisma.reputationFlag.findMany({
      where: status ? { status: status.toUpperCase() as never } : { status: { in: ['OPEN', 'UNDER_REVIEW'] } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      include: { user: { select: { handle: true } }, resolvedBy: { select: { handle: true } } },
      take: 200,
    });
    const userIds = [...new Set(flags.map((f) => f.userId))];
    const assessments = await this.prisma.integrityAssessment.findMany({
      where: { userId: { in: userIds } },
      orderBy: { computedAt: 'desc' },
      distinct: ['userId'],
      select: { userId: true, level: true, riskScore: true },
    });
    const levelOf = new Map(assessments.map((a) => [a.userId, a]));
    return flags.map((f) => ({
      id: f.id, userId: f.userId, handle: f.user.handle,
      flagType: f.flagType, status: f.status, details: f.details,
      createdAt: f.createdAt, resolvedAt: f.resolvedAt,
      resolvedBy: f.resolvedBy?.handle ?? null,
      riskLevel: levelOf.get(f.userId)?.level ?? 'CLEAR',
      riskScore: levelOf.get(f.userId)?.riskScore ?? 0,
    }));
  }

  listViolations(state?: string) {
    return this.prisma.integrityViolation.findMany({
      where: state ? { state: state.toUpperCase() as never } : undefined,
      orderBy: { confirmedAt: 'desc' },
      include: {
        user: { select: { handle: true } },
        confirmedBy: { select: { handle: true } },
        appeal: { select: { appealRef: true, status: true } },
      },
      take: 200,
    });
  }

  listAppeals(status?: string) {
    return this.prisma.appeal.findMany({
      where: { integrityViolationId: { not: null }, ...(status ? { status: status.toUpperCase() as never } : {}) },
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { handle: true } },
        integrityViolation: { select: { kind: true, severity: true, pointsReversed: true, state: true } },
      },
      take: 200,
    });
  }

  assessmentHistory(userId: string) {
    return this.prisma.integrityAssessment.findMany({
      where: { userId }, orderBy: { computedAt: 'desc' }, take: 25,
    });
  }

  // -------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------

  private async bumpCounter(tx: Tx, userId: string, type: string, delta: 1 | -1) {
    const field = ({
      REPORT_SUBMITTED: 'qualifyingReports',
      REPORT_VALIDATED: 'validatedReports',
      VALIDATION_CONFIRMED: 'confirmedValidations',
      CORRECTION_ACCEPTED: 'acceptedCorrections',
    } as Record<string, string>)[type];
    if (!field) return;
    await tx.reputationAccount.updateMany({
      where: { userId }, data: { [field]: { increment: delta } },
    });
  }

  private auditIn(tx: Tx, admin: User, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    return tx.auditLog.create({
      data: { actorId: admin.id, action, targetType: 'integrity', targetId, metadata },
    });
  }

  private audit(admin: User, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    return this.prisma.auditLog.create({
      data: { actorId: admin.id, action, targetType: 'integrity', targetId, metadata },
    });
  }
}
