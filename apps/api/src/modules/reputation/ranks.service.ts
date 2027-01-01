/**
 * Civic rank engine — sustained-achievement classifications.
 *
 * Doctrine:
 *  - Never points alone: every rank is a conjunction of configurable
 *    criteria (points, reports, validated work, trust classification,
 *    tenure, participation diversity, corroborations, corrections).
 *  - Achievements are PERMANENT: a holding is never demoted and inactivity
 *    never erases it — promotion SUPERSEDES, documented review REVOKES.
 *  - Criteria edits bump the rank version and apply to future awards;
 *    holdings stamp the version they earned under — no silent rewrites.
 *  - Ranks confer NO authority — this module never touches roles,
 *    commissions or permissions.
 */
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type CivicRank,
  type User,
} from '@prisma/client';
import { DEFAULT_TRUST_CONFIG, type TrustLabelBand } from '../../common/trust';
import { PrismaService } from '../../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

/** Trust classification seniority — index = strength. */
const TRUST_ORDER = ['NEW_RECORD', 'DEVELOPING', 'ESTABLISHED', 'RELIABLE', 'HIGHLY_RELIABLE'];

export interface RankCriteria {
  minPoints?: number;
  minQualifyingReports?: number;
  minValidated?: number;
  minTrust?: string;
  minAccountDays?: number;
  minDistinctTypes?: number;
  minCorroborations?: number;
  minCorrections?: number;
}

export interface CriterionResult {
  criterion: keyof RankCriteria;
  required: unknown;
  actual: unknown;
  met: boolean;
}

@Injectable()
export class RanksService {
  constructor(private readonly prisma: PrismaService) {}

  /** The full catalogue, seniority-ordered. */
  catalogue(activeOnly = false) {
    return this.prisma.civicRank.findMany({
      where: activeOnly ? { active: true } : undefined,
      orderBy: { position: 'asc' },
    });
  }

  /**
   * Evaluate a user against every rank — the explainable qualification
   * breakdown. Returns the highest satisfied rank plus per-criterion
   * results so a user sees exactly what stands between them and the tier.
   */
  async evaluate(userId: string, tx: Tx | PrismaService = this.prisma) {
    const [account, user, types, corroborations, ranks, assessment] = await Promise.all([
      tx.reputationAccount.findUnique({ where: { userId } }),
      tx.user.findUnique({ where: { id: userId }, select: { createdAt: true } }),
      tx.civicContribution.findMany({
        where: { userId, status: 'EVALUATED' },
        select: { contributionType: true },
        distinct: ['contributionType'],
      }),
      tx.civicContribution.count({
        where: { userId, contributionType: 'REPORT_CORROBORATED', status: 'EVALUATED' },
      }),
      tx.civicRank.findMany({ where: { active: true }, orderBy: { position: 'desc' } }),
      tx.trustAssessment.findFirst({
        where: { userId },
        orderBy: { computedAt: 'desc' },
        select: { label: true },
      }),
    ]);
    const accountDays = user
      ? Math.floor((Date.now() - user.createdAt.getTime()) / 86_400_000)
      : 0;
    const trustKey = this.trustKeyOf(assessment?.label);

    const actual = {
      minPoints: account?.lifetimeEarned ?? 0,
      minQualifyingReports: account?.qualifyingReports ?? 0,
      minValidated: account?.validatedReports ?? 0,
      minTrust: trustKey,
      minAccountDays: accountDays,
      minDistinctTypes: types.length,
      minCorroborations: corroborations,
      minCorrections: account?.acceptedCorrections ?? 0,
    };

    const results = ranks.map((rank) => {
      const criteria = (rank.criteria ?? {}) as RankCriteria;
      const checks = Object.entries(criteria).map(([criterion, required]) => {
        const a = actual[criterion as keyof RankCriteria];
        const met =
          criterion === 'minTrust'
            ? TRUST_ORDER.indexOf(trustKey) >= TRUST_ORDER.indexOf(String(required))
            : (a as number) >= (required as number);
        return { criterion, required, actual: a, met } as CriterionResult;
      });
      return { rank, checks, eligible: checks.length > 0 && checks.every((c) => c.met) };
    });

    const eligible = results.find((r) => r.eligible) ?? null; // highest first
    return {
      eligible: eligible?.rank ?? null,
      breakdown: results.map((r) => ({
        rankKey: r.rank.key,
        position: r.rank.position,
        version: r.rank.version,
        eligible: r.eligible,
        checks: r.checks,
      })),
    };
  }

  private trustKeyOf(label?: string | null): string {
    if (!label) return 'NEW_RECORD';
    const band = DEFAULT_TRUST_CONFIG.labels.find(
      (b: TrustLabelBand) => b.label === label || b.key === label,
    );
    return band?.key ?? 'NEW_RECORD';
  }

  /**
   * Evaluate + promote inside a transaction when a higher rank is now
   * satisfied. Promotion supersedes the current holding — history is
   * preserved; nothing ever demotes. Emits reputation.rank_awarded.
   */
  async promoteIfEligible(userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { eligible, breakdown } = await this.evaluate(userId, tx);
      const current = await tx.rankHolding.findFirst({
        where: { userId, status: 'ACTIVE' },
        include: { rank: true },
      });
      if (!eligible || (current && eligible.position <= current.rank.position)) {
        return { promoted: false, current: current?.rank ?? null };
      }
      if (current) {
        await tx.rankHolding.update({
          where: { id: current.id },
          data: { status: 'SUPERSEDED', supersededAt: new Date() },
        });
      }
      const satisfied = breakdown.find((b) => b.rankKey === eligible.key)?.checks ?? [];
      const holding = await tx.rankHolding.create({
        data: {
          userId,
          rankId: eligible.id,
          status: 'ACTIVE',
          rankVersion: eligible.version,
          satisfied: { checks: satisfied } as unknown as Prisma.InputJsonValue,
        },
      });
      await tx.reputationAccount.upsert({
        where: { userId },
        create: { userId, rankId: eligible.id, rankSince: new Date() },
        update: { rankId: eligible.id, rankSince: new Date() },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'REPUTATION',
          aggregateId: userId,
          eventType: 'reputation.rank_awarded',
          payload: {
            key: `rank:${holding.id}`,
            audience: 'users',
            userIds: [userId],
            title: `Rank achieved: ${eligible.name}`,
            body: eligible.description ?? `You've been recognized as ${eligible.name}.`,
            targetType: 'USER',
            targetId: userId,
          },
        },
      });
      return { promoted: true, holding, rank: eligible };
    });
  }

  /** Immutable achievement history — newest first. */
  history(userId: string) {
    return this.prisma.rankHolding.findMany({
      where: { userId },
      orderBy: { earnedAt: 'desc' },
      include: {
        rank: { select: { key: true, name: true, position: true, icon: true, artwork: true, accent: true, publicVisible: true } },
      },
    });
  }

  // ---- administration ------------------------------------------------------

  async createRank(admin: User, input: {
    key: string; name: string; description?: string; position: number;
    criteria: RankCriteria; icon?: string; artwork?: string; accent?: string;
    publicVisible?: boolean;
  }) {
    if (!input.key?.trim() || !input.name?.trim()) {
      throw new BadRequestException('key and name are required');
    }
    const row = await this.prisma.civicRank.create({
      data: {
        key: input.key.trim(),
        name: input.name.trim(),
        description: input.description,
        position: input.position,
        criteria: (input.criteria ?? {}) as Prisma.InputJsonValue,
        icon: input.icon, artwork: input.artwork, accent: input.accent,
        publicVisible: input.publicVisible ?? true,
        updatedById: admin.id,
      },
    });
    await this.audit(admin, 'reputation.rank_create', row.id, { key: row.key });
    return row;
  }

  /**
   * Edit eligibility + presentation — bumps the version. Existing holdings
   * keep the version they earned under: edits never rewrite history.
   */
  async updateRank(admin: User, key: string, patch: {
    name?: string; description?: string; criteria?: RankCriteria;
    icon?: string; artwork?: string; accent?: string;
    publicVisible?: boolean; active?: boolean;
  }) {
    const rank = await this.prisma.civicRank.findUnique({ where: { key } });
    if (!rank) throw new NotFoundException('Rank not found');
    const criteriaChanged = patch.criteria !== undefined;
    const row = await this.prisma.civicRank.update({
      where: { key },
      data: {
        name: patch.name,
        description: patch.description,
        criteria: patch.criteria !== undefined ? (patch.criteria as Prisma.InputJsonValue) : undefined,
        icon: patch.icon, artwork: patch.artwork, accent: patch.accent,
        publicVisible: patch.publicVisible, active: patch.active,
        version: criteriaChanged ? { increment: 1 } : undefined,
        updatedById: admin.id,
      },
    });
    await this.audit(admin, 'reputation.rank_update', row.id, {
      key, criteriaChanged, version: row.version,
    });
    return row;
  }

  /**
   * Preview a specific user's qualification against a rank — the admin's
   * "would they qualify" tool.
   */
  async preview(userId: string, rankKey: string) {
    const rank = await this.prisma.civicRank.findUnique({ where: { key: rankKey } });
    if (!rank) throw new NotFoundException('Rank not found');
    const { breakdown } = await this.evaluate(userId);
    const b = breakdown.find((x) => x.rankKey === rankKey);
    return { rank: { key: rank.key, name: rank.name, version: rank.version }, userId, ...b };
  }

  /**
   * Historical impact of a rank — current holders + all holdings. Admins
   * review this before changing or disabling a tier.
   */
  async impact(rankKey: string) {
    const rank = await this.prisma.civicRank.findUnique({ where: { key: rankKey } });
    if (!rank) throw new NotFoundException('Rank not found');
    const holdings = await this.prisma.rankHolding.groupBy({
      by: ['status'],
      where: { rankId: rank.id },
      _count: { _all: true },
    });
    return { rank, holdings };
  }

  /**
   * Documented-review revocation — the ONLY path that removes a rank.
   * The holding stays in history with actor + reason; the account mirror
   * falls back to the next ACTIVE holding if any.
   */
  async revoke(admin: User, holdingId: string, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('A revocation reason is required');
    return this.prisma.$transaction(async (tx) => {
      const holding = await tx.rankHolding.findUnique({
        where: { id: holdingId },
        include: { rank: true },
      });
      if (!holding) throw new NotFoundException('Holding not found');
      if (holding.status !== 'ACTIVE') {
        throw new BadRequestException(`Holding is ${holding.status.toLowerCase()} — only ACTIVE holdings revoke`);
      }
      await tx.rankHolding.update({
        where: { id: holdingId },
        data: { status: 'REVOKED', revokedAt: new Date(), revokedById: admin.id, revokeReason: reason },
      });
      const next = await tx.rankHolding.findFirst({
        where: { userId: holding.userId, status: 'ACTIVE' },
        orderBy: { earnedAt: 'desc' },
      });
      await tx.reputationAccount.updateMany({
        where: { userId: holding.userId },
        data: { rankId: next?.rankId ?? null, rankSince: next?.earnedAt ?? null },
      });
      await this.auditIn(tx, admin, 'reputation.rank_revoke', holding.rankId, {
        holdingId, userId: holding.userId, reason,
      });
      return { revoked: true, fallbackRankId: next?.rankId ?? null };
    });
  }

  private audit(admin: User, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    return this.prisma.auditLog.create({
      data: {
        actorId: admin.id, action,
        targetType: 'civic_rank', targetId,
        metadata,
      },
    });
  }

  private auditIn(tx: Tx, admin: User, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    return tx.auditLog.create({
      data: {
        actorId: admin.id, action,
        targetType: 'civic_rank', targetId,
        metadata,
      },
    });
  }
}
