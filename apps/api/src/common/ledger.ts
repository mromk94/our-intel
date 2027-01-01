/**
 * Civic reputation economy — the evaluated contribution ledger + the
 * append-only point ledger.
 *
 * Doctrine (docs/REPUTATION_ARCHITECTURE.md):
 *  - The ledgers are the source of truth; ReputationAccount is a derived,
 *    rebuildable projection — never authoritative.
 *  - Contributions record *confirmed server-side actions only* — no client
 *    events. Every write is inside the caller's transaction so the action
 *    and its reputation effect commit or roll back together.
 *  - Idempotency keys are deterministic per logical action — replayed
 *    delivery or double-submit can never post twice.
 *  - Nothing is ever deleted: reversals are compensating transactions that
 *    preserve the original award, the reason, the actor and the rule
 *    version.
 *  - Reputation confers NO authority — this module must never touch roles,
 *    commissions, or moderation permissions.
 */
import {
  Prisma,
  type ContributionQuality,
  type ContributionType,
  type CivicContribution,
} from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** The priced rulebook version stamped on every row it produces. */
export const POINTS_RULE_VERSION = 'v1';

/**
 * v1 base-point schedule. Admin-editable later via the reputation_rules
 * table; the version stamps pin historical rows to the rules that priced
 * them so the ledger stays auditable when the schedule changes.
 */
export const POINTS_RULES: Record<ContributionType, number> = {
  REPORT_SUBMITTED: 10,
  REPORT_VALIDATED: 15,
  REPORT_CORROBORATED: 5,
  REPORT_CONFIRMED_USEFUL: 8,
  VALIDATION_CONFIRMED: 4,
  CORRECTION_ACCEPTED: 6,
  COMMUNITY_CONTRIBUTION: 3,
  CIVIC_MISSION_COMPLETED: 25,
  COMMUNITY_MILESTONE: 40,
};

/**
 * Quality evaluation multiplier — PENDING/REJECTED award nothing.
 * Terminal-state aware: a disputed report keeps half its corroboration
 * value; a rejected one earns nothing.
 */
const QUALITY_MULTIPLIER: Record<ContributionQuality, number> = {
  PENDING: 0,
  STANDARD: 1,
  HIGH_QUALITY: 1.5,
  DISPUTED: 0.5,
  REJECTED: 0,
};

/** Account counters updated per contribution type. */
const COUNTER_FOR: Partial<Record<ContributionType, string>> = {
  REPORT_SUBMITTED: 'qualifyingReports',
  REPORT_VALIDATED: 'validatedReports',
  VALIDATION_CONFIRMED: 'confirmedValidations',
  CORRECTION_ACCEPTED: 'acceptedCorrections',
};

/** Deterministic delivery guard — the same logical action can never post twice. */
export function contributionKey(
  type: ContributionType,
  sourceType: string,
  sourceId: string | null | undefined,
  discriminator?: string,
): string {
  return `contrib:${type}:${sourceType}:${sourceId ?? 'none'}${discriminator ? `:${discriminator}` : ''}`;
}

export interface RecordContributionInput {
  userId: string;
  contributionType: ContributionType;
  sourceType: string;
  sourceId?: string | null;
  /** Jurisdiction snapshot — copied at write time, never re-resolved. */
  countryId?: string | null;
  adminAreaId?: string | null;
  localityId?: string | null;
  /** Defaults to STANDARD; evaluation prompts classify upward/downward. */
  quality?: ContributionQuality;
  idempotencyKey: string;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Record + price a confirmed contribution inside the caller's transaction.
 * Idempotent: a replayed idempotencyKey returns the existing row without
 * awarding again — the unique constraint is the delivery guard.
 */
export async function recordContribution(
  tx: Tx,
  input: RecordContributionInput,
): Promise<{ contribution: CivicContribution; awarded: boolean }> {
  const quality = input.quality ?? 'STANDARD';
  const basePoints = POINTS_RULES[input.contributionType];
  const awardedPoints = Math.round(basePoints * QUALITY_MULTIPLIER[quality]);
  try {
    const contribution = await tx.civicContribution.create({
      data: {
        userId: input.userId,
        contributionType: input.contributionType,
        sourceType: input.sourceType,
        sourceId: input.sourceId ?? null,
        countryId: input.countryId ?? null,
        adminAreaId: input.adminAreaId ?? null,
        localityId: input.localityId ?? null,
        status: 'EVALUATED',
        quality,
        basePoints,
        awardedPoints,
        ruleVersion: POINTS_RULE_VERSION,
        idempotencyKey: input.idempotencyKey,
        metadata: input.metadata,
        evaluatedAt: new Date(),
      },
    });
    if (awardedPoints !== 0) {
      await postTransaction(tx, {
        userId: input.userId,
        contributionId: contribution.id,
        amount: awardedPoints,
        transactionType: 'EARNED',
        description: `${input.contributionType} · ${quality.toLowerCase()}`,
        idempotencyKey: `earn:${contribution.id}`,
      });
    }
    await ensureAccount(tx, input.userId);
    await bumpCounter(tx, input.userId, input.contributionType, 1);
    await touchStreak(tx, input.userId, contribution.createdAt);
    return { contribution, awarded: true };
  } catch (e) {
    if ((e as Prisma.PrismaClientKnownRequestError).code === 'P2002') {
      const existing = await tx.civicContribution.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) return { contribution: existing, awarded: false };
    }
    throw e;
  }
}

export interface PostTransactionInput {
  userId: string;
  contributionId?: string | null;
  amount: number;
  transactionType: 'EARNED' | 'BONUS' | 'ADJUSTMENT' | 'REVERSAL' | 'ADMIN_CORRECTION';
  description?: string | null;
  reversalOfId?: string | null;
  idempotencyKey: string;
  actorRef?: string | null;
}

/**
 * Append one signed entry to the point ledger and move the projected
 * balance. Append-only: balances are never overwritten — every movement
 * is a row, so the account can always be recomputed from the ledger.
 */
export async function postTransaction(
  tx: Tx,
  input: PostTransactionInput,
): Promise<{ transactionId: string | null; created: boolean }> {
  await ensureAccount(tx, input.userId);
  try {
    const entry = await tx.intelPointTransaction.create({
      data: {
        userId: input.userId,
        contributionId: input.contributionId ?? null,
        amount: input.amount,
        transactionType: input.transactionType,
        description: input.description ?? null,
        ruleVersion: POINTS_RULE_VERSION,
        reversalOfId: input.reversalOfId ?? null,
        idempotencyKey: input.idempotencyKey,
        actorRef: input.actorRef ?? null,
      },
    });
    await tx.reputationAccount.update({
      where: { userId: input.userId },
      data: {
        availablePoints: { increment: input.amount },
        lifetimeEarned: { increment: input.amount },
        version: { increment: 1 },
      },
    });
    return { transactionId: entry.id, created: true };
  } catch (e) {
    if ((e as Prisma.PrismaClientKnownRequestError).code === 'P2002') {
      return { transactionId: null, created: false };
    }
    throw e;
  }
}

/**
 * Reverse every evaluated contribution on a source via compensating
 * REVERSAL transactions. The contribution rows are VOIDED — never deleted —
 * preserving the original award, the reversal reason and the actor.
 * Idempotent: VOIDED rows are skipped, so a second call is a no-op.
 */
export async function reverseForSource(
  tx: Tx,
  opts: { sourceType: string; sourceId: string; reason: string; actorRef?: string },
): Promise<number> {
  const evaluated = await tx.civicContribution.findMany({
    where: { sourceType: opts.sourceType, sourceId: opts.sourceId, status: 'EVALUATED' },
  });
  let reversed = 0;
  for (const c of evaluated) {
    const earned = await tx.intelPointTransaction.findFirst({
      where: { contributionId: c.id, transactionType: 'EARNED' },
      select: { id: true },
    });
    await tx.civicContribution.update({
      where: { id: c.id },
      data: { status: 'VOIDED' },
    });
    await bumpCounter(tx, c.userId, c.contributionType, -1);
    if (c.awardedPoints !== 0) {
      const posted = await postTransaction(tx, {
        userId: c.userId,
        contributionId: c.id,
        amount: -c.awardedPoints,
        transactionType: 'REVERSAL',
        description: `REVERSAL of ${c.contributionType}: ${opts.reason}`,
        reversalOfId: earned?.id ?? null,
        idempotencyKey: `reverse:${c.id}`,
        actorRef: opts.actorRef ?? 'system',
      });
      if (posted.created) reversed += 1;
    }
  }
  return reversed;
}

/** Materialized projection upsert — exists before any movement lands. */
async function ensureAccount(tx: Tx, userId: string) {
  return tx.reputationAccount.upsert({
    where: { userId },
    create: { userId },
    update: {},
  });
}

const DAY_MS = 86_400_000;

/** Consecutive-UTC-day contribution streak — updates on qualifying actions. */
async function touchStreak(tx: Tx, userId: string, at: Date) {
  const acc = await ensureAccount(tx, userId);
  const last = acc.lastContributionAt;
  const dayOf = (d: Date) => Math.floor(d.getTime() / DAY_MS);
  const streak =
    last && dayOf(last) === dayOf(at)
      ? acc.currentStreak
      : last && dayOf(last) === dayOf(at) - 1
        ? acc.currentStreak + 1
        : 1;
  await tx.reputationAccount.update({
    where: { userId },
    data: { lastContributionAt: at, currentStreak: streak },
  });
}

/** Signed counter movement — reversal decrements what the award added. */
async function bumpCounter(
  tx: Tx,
  userId: string,
  type: ContributionType,
  delta: 1 | -1,
) {
  const field = COUNTER_FOR[type];
  if (!field) return;
  await ensureAccount(tx, userId);
  await tx.reputationAccount.update({
    where: { userId },
    data: { [field]: { increment: delta } },
  });
}
