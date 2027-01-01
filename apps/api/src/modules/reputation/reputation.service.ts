import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/** Public-surface visibility gates — stored on the reputation:visibility rule. */
export interface VisibilityRule {
  boards: boolean;
  champions: boolean;
  campaigns: boolean;
}

const DEFAULT_VISIBILITY: VisibilityRule = { boards: true, champions: true, campaigns: true };

/** Per-period enable flags — stored on the leaderboard:periods rule. */
export interface LeaderboardPeriods {
  DAILY: boolean; WEEKLY: boolean; MONTHLY: boolean;
  QUARTERLY: boolean; SEASON: boolean; ANNUAL: boolean; ALL_TIME: boolean;
}

const DEFAULT_PERIODS: LeaderboardPeriods = {
  DAILY: true, WEEKLY: true, MONTHLY: true,
  QUARTERLY: true, SEASON: true, ANNUAL: true, ALL_TIME: true,
};

/** Audit-action prefixes that belong to the reputation domain. */
const REPUTATION_AUDIT_PREFIXES = ['reputation.', 'integrity.', 'campaign.', 'heritage.'];

/** Resolve the stored reputation:visibility rule, merged over defaults. */
export async function visibilityRule(
  prisma: Pick<PrismaService, 'reputationRule'>,
): Promise<VisibilityRule> {
  const row = await prisma.reputationRule.findUnique({ where: { key: 'reputation:visibility' } });
  return { ...DEFAULT_VISIBILITY, ...((row?.value ?? {}) as Partial<VisibilityRule>) };
}

/** Resolve leaderboard:periods enable flags, merged over defaults. */
export async function leaderboardPeriodsRule(
  prisma: Pick<PrismaService, 'reputationRule'>,
): Promise<LeaderboardPeriods> {
  const row = await prisma.reputationRule.findUnique({ where: { key: 'leaderboard:periods' } });
  return { ...DEFAULT_PERIODS, ...((row?.value ?? {}) as Partial<LeaderboardPeriods>) };
}

/**
 * Reputation read API — returns raw per-category event counts only.
 * Deliberately NOT collapsed into a single public score.
 */
@Injectable()
export class ReputationService {
  constructor(private readonly prisma: PrismaService) {}

  async breakdown(userId: string) {
    const rows = await this.prisma.reputationEvent.groupBy({
      by: ['kind'],
      where: { userId },
      _count: { _all: true },
      _sum: { weight: true },
    });
    return {
      userId,
      categories: rows.map((r) => ({
        kind: r.kind,
        events: r._count._all,
        weightSum: r._sum.weight ?? 0,
      })),
    };
  }

  recent(userId: string, limit = 50) {
    return this.prisma.reputationEvent.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
      select: {
        kind: true, subjectType: true, subjectId: true,
        weight: true, note: true, createdAt: true,
      },
    });
  }

  /**
   * The materialized account projection — derived from the ledgers,
   * rebuildable, never authoritative. Absent account = zeroed defaults.
   */
  async account(userId: string) {
    const acc = await this.prisma.reputationAccount.findUnique({
      where: { userId },
      include: { rank: { select: { key: true, name: true, position: true, icon: true } } },
    });
    return {
      userId,
      lifetimeEarned: acc?.lifetimeEarned ?? 0,
      availablePoints: acc?.availablePoints ?? 0,
      trustScore: acc?.trustScore ?? 0,
      trustLabel: acc?.trustLabel ?? 'New Record',
      trustProvisional: acc?.trustProvisional ?? true,
      rank: acc?.rank ?? null,
      rankSince: acc?.rankSince ?? null,
      qualifyingReports: acc?.qualifyingReports ?? 0,
      validatedReports: acc?.validatedReports ?? 0,
      confirmedValidations: acc?.confirmedValidations ?? 0,
      acceptedCorrections: acc?.acceptedCorrections ?? 0,
      currentStreak: acc?.currentStreak ?? 0,
      lastContributionAt: acc?.lastContributionAt ?? null,
      version: acc?.version ?? 0,
      updatedAt: acc?.updatedAt ?? null,
    };
  }

  /** The caller's own evaluated contribution history — append-only ledger. */
  contributions(userId: string, limit = 50) {
    return this.prisma.civicContribution.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
      select: {
        id: true, contributionType: true, sourceType: true, sourceId: true,
        status: true, quality: true, basePoints: true, awardedPoints: true,
        ruleVersion: true, createdAt: true, evaluatedAt: true,
        country: { select: { iso2: true, name: true } },
        adminArea: { select: { name: true } },
        locality: { select: { name: true } },
      },
    });
  }

  /** Signed point-ledger history — every movement the balance is built from. */
  transactions(userId: string, limit = 50) {
    return this.prisma.intelPointTransaction.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
      select: {
        id: true, amount: true, transactionType: true, description: true,
        ruleVersion: true, reversalOfId: true, createdAt: true,
      },
    });
  }

  /**
   * Reconciliation — rebuild the projection from the ledger and report any
   * drift. `repair: false` is a read-only integrity check; the caller
   * decides whether to heal.
   */
  async reconcile(userId: string, repair = false) {
    const [sum, acc] = await this.prisma.$transaction(async (tx) => {
      const s = await tx.intelPointTransaction.aggregate({
        where: { userId },
        _sum: { amount: true },
      });
      const a = await tx.reputationAccount.findUnique({ where: { userId } });
      if (repair && a && a.availablePoints !== (s._sum.amount ?? 0)) {
        await tx.reputationAccount.updateMany({
          where: { userId, version: a.version },
          data: {
            availablePoints: s._sum.amount ?? 0,
            lifetimeEarned: s._sum.amount ?? 0,
            version: { increment: 1 },
          },
        });
      }
      return [s._sum.amount ?? 0, a];
    });
    const ledger = sum;
    const projected = acc?.availablePoints ?? 0;
    return { userId, ledger, projected, drift: projected - ledger, repaired: repair && projected !== ledger };
  }

  // ---- administration console ---------------------------------------------
  // Aggregate, real-data surfaces for the admin app. Read paths are broad
  // (moderation + analyst staff); configuration writes live behind narrower
  // role sets on the controller.

  /** Headline metrics for the console overview. */
  async overview() {
    const day30 = new Date(Date.now() - 30 * 86_400_000);
    const [
      accounts, pointsAgg, onHold, contributions30d,
      openFlagsByType, heldHolds, violationsByState,
      openAppeals, activeCampaigns, assessments,
      recentRuns,
    ] = await Promise.all([
      this.prisma.reputationAccount.count(),
      this.prisma.reputationAccount.aggregate({
        _sum: { lifetimeEarned: true, availablePoints: true },
      }),
      this.prisma.reputationAccount.count({ where: { integrityHold: true } }),
      this.prisma.civicContribution.groupBy({
        by: ['status'], where: { createdAt: { gte: day30 } }, _count: { _all: true },
      }),
      this.prisma.reputationFlag.groupBy({
        by: ['flagType'], where: { status: 'OPEN' }, _count: { _all: true },
      }),
      this.prisma.rewardHold.aggregate({
        where: { status: 'HELD' }, _count: { _all: true }, _sum: { points: true },
      }),
      this.prisma.integrityViolation.groupBy({ by: ['state'], _count: { _all: true } }),
      this.prisma.appeal.count({ where: { status: 'OPEN', integrityViolationId: { not: null } } }),
      this.prisma.campaign.count({ where: { status: 'ACTIVE' } }),
      // Latest assessment per user — level distribution over the newest row each.
      this.prisma.$queryRaw<{ level: string; n: bigint }[]>`
        SELECT level, COUNT(*)::bigint AS n FROM (
          SELECT DISTINCT ON (user_id) level
          FROM integrity_assessments ORDER BY user_id, computed_at DESC
        ) latest GROUP BY level`,
      this.prisma.leaderboardRun.findMany({
        orderBy: { computedAt: 'desc' }, take: 8,
        select: {
          category: true, period: true, scope: true,
          entriesWritten: true, computedAt: true, durationMs: true,
        },
      }),
    ]);
    return {
      accounts: {
        total: accounts,
        onIntegrityHold: onHold,
        lifetimeEarned: pointsAgg._sum.lifetimeEarned ?? 0,
        availablePoints: pointsAgg._sum.availablePoints ?? 0,
      },
      contributions30d: contributions30d.map((r) => ({ status: r.status, count: r._count._all })),
      openFlags: openFlagsByType.map((r) => ({ type: r.flagType, count: r._count._all })),
      holds: { held: heldHolds._count._all, pointsHeld: heldHolds._sum.points ?? 0 },
      violations: violationsByState.map((r) => ({ state: r.state, count: r._count._all })),
      openIntegrityAppeals: openAppeals,
      activeCampaigns,
      integrityLevels: assessments.map((a) => ({ level: a.level, count: Number(a.n) })),
      recentRuns,
    };
  }

  /** Paged point-ledger browser across all members. */
  async adminTransactions(q: { userId?: string; type?: string; page?: number; take?: number }) {
    const take = Math.min(q.take ?? 50, 200);
    const page = Math.max(q.page ?? 1, 1);
    const where: Prisma.IntelPointTransactionWhereInput = {
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.type ? { transactionType: q.type.toUpperCase() as never } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.intelPointTransaction.count({ where }),
      this.prisma.intelPointTransaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * take, take,
        select: {
          id: true, amount: true, transactionType: true, description: true,
          ruleVersion: true, reversalOfId: true, createdAt: true,
          user: { select: { handle: true } },
        },
      }),
    ]);
    return { page, take, total, rows };
  }

  /** The reputation-domain slice of the shared audit log — paged + filterable. */
  async audit(q: { action?: string; actorId?: string; page?: number; take?: number }) {
    const take = Math.min(q.take ?? 50, 200);
    const page = Math.max(q.page ?? 1, 1);
    const where: Prisma.AuditLogWhereInput = {
      OR: REPUTATION_AUDIT_PREFIXES.map((p) => ({ action: { startsWith: p } })),
      ...(q.action ? { AND: { action: { contains: q.action } } } : {}),
      ...(q.actorId ? { actorId: q.actorId } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * take, take,
        include: { actor: { select: { handle: true } } },
      }),
    ]);
    return { page, take, total, rows };
  }

  /** Aggregate performance trends — real data only, no fabricated metrics. */
  async analytics() {
    const day30 = new Date(Date.now() - 30 * 86_400_000);
    const [pointsByType, contributionsByType, rankDistribution, flags30d, violationsByKind] =
      await Promise.all([
        this.prisma.intelPointTransaction.groupBy({
          by: ['transactionType'],
          where: { createdAt: { gte: day30 } },
          _count: { _all: true }, _sum: { amount: true },
        }),
        this.prisma.civicContribution.groupBy({
          by: ['contributionType'],
          where: { createdAt: { gte: day30 } },
          _count: { _all: true }, _sum: { awardedPoints: true },
        }),
        this.prisma.rankHolding.groupBy({
          by: ['rankId'], where: { supersededAt: null, revokedAt: null },
          _count: { _all: true },
        }),
        this.prisma.reputationFlag.groupBy({
          by: ['flagType'], where: { createdAt: { gte: day30 } }, _count: { _all: true },
        }),
        this.prisma.integrityViolation.groupBy({ by: ['kind'], _count: { _all: true } }),
      ]);
    const ranks = await this.prisma.civicRank.findMany({
      select: { id: true, key: true, name: true }, orderBy: { position: 'asc' },
    });
    const dist = new Map(rankDistribution.map((r) => [r.rankId, r._count._all]));
    return {
      window: { days: 30, from: day30 },
      pointsByType: pointsByType.map((r) => ({
        type: r.transactionType, count: r._count._all, amount: r._sum.amount ?? 0,
      })),
      contributionsByType: contributionsByType.map((r) => ({
        type: r.contributionType, count: r._count._all, awarded: r._sum.awardedPoints ?? 0,
      })),
      rankDistribution: ranks.map((r) => ({ key: r.key, name: r.name, members: dist.get(r.id) ?? 0 })),
      flags30d: flags30d.map((r) => ({ type: r.flagType, count: r._count._all })),
      violationsByKind: violationsByKind.map((r) => ({ kind: r.kind, count: r._count._all })),
    };
  }

  // ---- configuration surfaces ---------------------------------------------

  visibility() {
    return visibilityRule(this.prisma);
  }

  /** System-wide visibility gates — PLATFORM-tier only; audited with prev/next. */
  async updateVisibility(admin: User, patch: Record<string, unknown>) {
    const next = { ...(await this.visibility()) };
    for (const k of ['boards', 'champions', 'campaigns'] as const) {
      if (k in patch) {
        if (typeof patch[k] !== 'boolean') throw new BadRequestException(`${k} must be a boolean`);
        next[k] = patch[k];
      }
    }
    const previous = await this.visibility();
    const row = await this.prisma.reputationRule.upsert({
      where: { key: 'reputation:visibility' },
      create: { key: 'reputation:visibility', value: next as never, updatedById: admin.id },
      update: { value: next as never, updatedById: admin.id },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: admin.id, action: 'reputation.visibility_update',
        targetType: 'reputation_rule',
        metadata: { previous, next } as never,
      },
    });
    return row.value;
  }

  async leaderboardPeriods(): Promise<LeaderboardPeriods> {
    return leaderboardPeriodsRule(this.prisma);
  }

  /** Which periods compute() will run — audited, prev/next recorded. */
  async updateLeaderboardPeriods(admin: User, patch: Record<string, unknown>) {
    const previous = await this.leaderboardPeriods();
    const next = { ...previous };
    for (const p of Object.keys(previous) as (keyof LeaderboardPeriods)[]) {
      if (p in patch) {
        if (typeof patch[p] !== 'boolean') throw new BadRequestException(`${p} must be a boolean`);
        next[p] = patch[p];
      }
    }
    const row = await this.prisma.reputationRule.upsert({
      where: { key: 'leaderboard:periods' },
      create: { key: 'leaderboard:periods', value: next as never, updatedById: admin.id },
      update: { value: next as never, updatedById: admin.id },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: admin.id, action: 'reputation.leaderboard_periods_update',
        targetType: 'reputation_rule',
        metadata: { previous, next } as never,
      },
    });
    return row.value;
  }

  /** Whether compute() is permitted to run a period (leaderboard:periods rule). */
  async periodEnabled(period: string): Promise<boolean> {
    const periods = await this.leaderboardPeriods();
    return periods[period as keyof LeaderboardPeriods] ?? true;
  }
}
