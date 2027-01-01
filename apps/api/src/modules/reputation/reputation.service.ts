import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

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
      if (repair && a) {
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
}
