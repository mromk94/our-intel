/**
 * RewardsService — the central service boundary for the Intel Points engine.
 *
 * All point changes flow through common/ledger.ts primitives; this service is
 * the administrative + programmatic facade around them: reward-event entry
 * for engine callers that already hold a transaction, rule configuration,
 * review-queue operations and audited admin corrections. No controller or
 * unrelated service manipulates balances directly.
 */
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type ContributionType,
  type ReputationFlagStatus,
  type User,
} from '@prisma/client';
import {
  DEFAULT_REWARD_RULES,
  postTransaction,
  recordContribution,
  resolveRewardRule,
  ruleKeyFor,
  type RecordContributionInput,
  type RewardRule,
} from '../../common/ledger';
import { PrismaService } from '../../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

const RULE_KEYS = Object.keys(DEFAULT_REWARD_RULES) as ContributionType[];

@Injectable()
export class RewardsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Engine entry point for callers already inside a transaction — records +
   * prices a confirmed contribution through the resolved reward rules.
   */
  recordEvent(tx: Tx, input: RecordContributionInput) {
    return recordContribution(tx, input);
  }

  /**
   * Effective rule view — DB overrides merged over the code defaults so an
   * admin sees exactly what each event type currently prices at.
   */
  async listRules() {
    const rows = await this.prisma.reputationRule.findMany();
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const out: Array<RewardRule & { key: string; overridden: boolean; updatedAt: Date | null }> = [];
    for (const type of RULE_KEYS) {
      const override = byKey.get(ruleKeyFor(type));
      const rule = override
        ? { ...DEFAULT_REWARD_RULES[type], ...(override.value as unknown as RewardRule) }
        : DEFAULT_REWARD_RULES[type];
      out.push({
        ...rule,
        eventType: type,
        key: ruleKeyFor(type),
        overridden: !!override,
        updatedAt: override?.updatedAt ?? null,
      });
    }
    // Jurisdiction-scoped overrides ride along separately.
    const scoped = rows
      .filter((r) => r.key.split(':').length === 3)
      .map((r) => ({ key: r.key, rule: r.value, updatedAt: r.updatedAt }));
    return { rules: out, scopedOverrides: scoped };
  }

  /**
   * Upsert a reward rule — audited. Only the fields the rule schema defines
   * are written; unknown keys are dropped rather than persisted.
   */
  async upsertRule(admin: User, key: string, value: Partial<RewardRule>) {
    const parts = key.split(':');
    const type = parts[1] as ContributionType;
    if (parts[0] !== 'reward' || !RULE_KEYS.includes(type)) {
      throw new BadRequestException(`Unknown reward rule key: ${key}`);
    }
    const clean: Partial<RewardRule> = {};
    for (const f of [
      'baseReward', 'maxReward', 'dailyLimitPerUser', 'maxPerSource',
      'requiredQuality', 'version', 'effectiveFrom', 'effectiveTo', 'enabled',
    ] as const) {
      if (value[f] !== undefined) (clean as Record<string, unknown>)[f] = value[f];
    }
    if (clean.baseReward !== undefined && (clean.baseReward < 0 || !Number.isFinite(clean.baseReward))) {
      throw new BadRequestException('baseReward must be a non-negative number');
    }
    const row = await this.prisma.reputationRule.upsert({
      where: { key },
      create: { key, value: clean as Prisma.InputJsonValue, updatedById: admin.id },
      update: { value: clean as Prisma.InputJsonValue, updatedById: admin.id },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: admin.id,
        action: 'reputation.rule_upsert',
        targetType: 'reputation_rule',
        // targetId is UUID-typed — the rule key rides in metadata instead.
        targetId: null,
        metadata: { key, value: clean } as Prisma.InputJsonValue,
      },
    });
    return row;
  }

  /** Review queue — suspicious-activity flags, OPEN first. */
  listFlags(status?: ReputationFlagStatus) {
    return this.prisma.reputationFlag.findMany({
      where: status ? { status } : undefined,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 200,
      include: {
        user: { select: { handle: true } },
        resolvedBy: { select: { handle: true } },
      },
    });
  }

  /** Human review outcome — a flag closes; nothing is auto-punished. */
  async resolveFlag(admin: User, flagId: string, resolution: string, status: 'RESOLVED' | 'DISMISSED') {
    const flag = await this.prisma.reputationFlag.findUnique({ where: { id: flagId } });
    if (!flag) throw new NotFoundException('Flag not found');
    if (flag.status === 'RESOLVED' || flag.status === 'DISMISSED') {
      throw new BadRequestException(`Flag is already ${flag.status.toLowerCase()}`);
    }
    const updated = await this.prisma.reputationFlag.update({
      where: { id: flagId },
      data: {
        status,
        resolution,
        resolvedById: admin.id,
        resolvedAt: new Date(),
      },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: admin.id,
        action: 'reputation.flag_resolve',
        targetType: 'reputation_flag',
        targetId: flagId,
        metadata: { flagType: flag.flagType, flagUser: flag.userId, status, resolution },
      },
    });
    return updated;
  }

  /**
   * Manual balance correction — an ADMIN_CORRECTION ledger entry (never a
   * balance write). Signed amount; reason is mandatory for the audit trail.
   */
  async adminCorrection(admin: User, input: { userId: string; amount: number; reason: string }) {
    if (!input.reason?.trim()) throw new BadRequestException('A correction reason is required');
    if (!Number.isInteger(input.amount) || input.amount === 0) {
      throw new BadRequestException('amount must be a non-zero integer');
    }
    const target = await this.prisma.user.findUnique({
      where: { id: input.userId },
      select: { id: true },
    });
    if (!target) throw new NotFoundException('User not found');
    return this.prisma.$transaction(async (tx) => {
      const posted = await postTransaction(tx, {
        userId: input.userId,
        amount: input.amount,
        transactionType: 'ADMIN_CORRECTION',
        description: `admin correction: ${input.reason}`,
        idempotencyKey: `admincorr:${crypto.randomUUID()}`,
        actorRef: admin.id,
      });
      await tx.auditLog.create({
        data: {
          actorId: admin.id,
          action: 'reputation.admin_correction',
          targetType: 'user',
          targetId: input.userId,
          metadata: { amount: input.amount, reason: input.reason },
        },
      });
      return { posted: posted.created, transactionId: posted.transactionId };
    });
  }

  /** Defense-in-depth — admin surfaces also assert a non-USER staff role. */
  assertStaff(user: User) {
    if (user.role === 'USER') throw new ForbiddenException('Staff access required');
  }
}
