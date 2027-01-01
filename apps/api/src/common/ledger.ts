/**
 * Civic reputation economy — the Intel Points engine.
 *
 * THE single write funnel: every point movement in the system flows through
 * this module. Controllers, frontend components and unrelated services never
 * touch intel_point_transactions / reputation_accounts directly — a grep for
 * `intelPointTransaction.create` outside this file is the audit check.
 *
 * Doctrine (docs/REPUTATION_ARCHITECTURE.md):
 *  - The ledgers are the source of truth; ReputationAccount is a derived,
 *    rebuildable projection — never authoritative.
 *  - Contributions record *confirmed server-side actions only* — points are
 *    never client-submitted values. Every write is inside the caller's
 *    transaction so the action and its reward commit or roll back together.
 *  - Rewards are priced by admin-configurable rules (reputation_rules table)
 *    with code defaults below — rule changes never rewrite history; each row
 *    stamps the ruleVersion that priced it.
 *  - Idempotency keys are deterministic per logical milestone — a milestone
 *    is rewarded once, replayed delivery can never double-post.
 *  - Nothing is ever deleted: reversals are compensating transactions.
 *  - Suspicion flags queue for review — algorithms never auto-punish.
 *  - Reputation confers NO authority — this module never touches roles,
 *    commissions, or moderation permissions.
 */
import { BadRequestException } from '@nestjs/common';
import {
  Prisma,
  type ContributionQuality,
  type ContributionType,
  type CivicContribution,
  type ReputationFlagType,
} from '@prisma/client';

type Tx = Prisma.TransactionClient;

// ---------------------------------------------------------------------------
// Reward rules — the priced rulebook (P03). Defaults = the prompt's initial
// configuration; reputation_rules rows override per type / per country.
// ---------------------------------------------------------------------------

export interface RewardRule {
  /** Event type this rule prices. */
  eventType: ContributionType;
  baseReward: number;
  /** Hard ceiling per award — base is clamped to it. */
  maxReward?: number;
  /** Max awarded contributions of this type per user per UTC day. */
  dailyLimitPerUser?: number;
  /** Max awarded contributions of this type credited against one source. */
  maxPerSource?: number;
  /** Eligibility gate — required quality classification. */
  requiredQuality?: ContributionQuality[];
  /** Rulebook version stamped on priced rows. */
  version: string;
  effectiveFrom?: string; // ISO date
  effectiveTo?: string;   // ISO date
  enabled: boolean;
}

/** Prompt's initial reward configuration — the v2 defaults. */
export const DEFAULT_REWARD_RULES: Record<ContributionType, RewardRule> = {
  REPORT_SUBMITTED: {
    eventType: 'REPORT_SUBMITTED', baseReward: 5,
    version: 'v2', enabled: true,
  },
  REPORT_VALIDATED: {
    eventType: 'REPORT_VALIDATED', baseReward: 15,
    requiredQuality: ['VALIDATED', 'HIGH_QUALITY'], version: 'v2', enabled: true,
  },
  REPORT_CORROBORATED: {
    eventType: 'REPORT_CORROBORATED', baseReward: 20,
    maxPerSource: 1, version: 'v2', enabled: true,
  },
  REPORT_CONFIRMED_USEFUL: {
    eventType: 'REPORT_CONFIRMED_USEFUL', baseReward: 8,
    version: 'v2', enabled: true,
  },
  VALIDATION_CONFIRMED: {
    eventType: 'VALIDATION_CONFIRMED', baseReward: 8,
    version: 'v2', enabled: true,
  },
  CORRECTION_ACCEPTED: {
    eventType: 'CORRECTION_ACCEPTED', baseReward: 5,
    version: 'v2', enabled: true,
  },
  COMMUNITY_CONTRIBUTION: {
    eventType: 'COMMUNITY_CONTRIBUTION', baseReward: 3,
    dailyLimitPerUser: 50, version: 'v2', enabled: true,
  },
  CIVIC_MISSION_COMPLETED: {
    eventType: 'CIVIC_MISSION_COMPLETED', baseReward: 25, maxReward: 30,
    version: 'v2', enabled: true,
  },
  COMMUNITY_MILESTONE: {
    eventType: 'COMMUNITY_MILESTONE', baseReward: 40,
    version: 'v2', enabled: true,
  },
};

/** Back-compat export — the priced base values by type. */
export const POINTS_RULES = Object.fromEntries(
  Object.entries(DEFAULT_REWARD_RULES).map(([k, r]) => [k, r.baseReward]),
) as Record<ContributionType, number>;

/** Stamped on rows this code prices when no DB rule overrides. */
export const POINTS_RULE_VERSION = 'v2';

/**
 * Quality is an ELIGIBILITY gate, not a price multiplier — rewards are flat
 * per rule. These classifications may award; PENDING/REJECTED/REVERSED/
 * DISPUTED may not.
 */
const REWARDED_QUALITY: ReadonlySet<ContributionQuality> = new Set([
  'QUALIFIED',
  'VALIDATED',
  'CORROBORATED',
  'CONFIRMED_USEFUL',
  'STANDARD',
  'HIGH_QUALITY',
]);

/** reputation_rules key layout: reward:{type} or reward:{type}:{countryId}. */
export function ruleKeyFor(type: ContributionType, countryId?: string | null): string {
  return `reward:${type}${countryId ? `:${countryId}` : ''}`;
}

/**
 * Resolve the effective rule: country-scoped override → global override →
 * code default. Expired/not-yet-effective/disabled rules fall through to the
 * next layer rather than silently mutating history.
 */
export async function resolveRewardRule(
  tx: Tx,
  type: ContributionType,
  countryId?: string | null,
): Promise<RewardRule> {
  const keys = [ruleKeyFor(type, countryId), ruleKeyFor(type)];
  const rows = await tx.reputationRule.findMany({ where: { key: { in: keys } } });
  const now = new Date();
  // Effectivity windows select WHICH rule applies; `enabled` then gates the
  // award — a disabled rule is "off", not "fall back to the default".
  const within = (r: RewardRule | undefined) =>
    r &&
    (!r.effectiveFrom || new Date(r.effectiveFrom) <= now) &&
    (!r.effectiveTo || new Date(r.effectiveTo) > now);
  const parsed = rows.map((row) => ({ key: row.key, rule: row.value as unknown as RewardRule }));
  const scoped = parsed.find((p) => p.key === keys[0]);
  const global = parsed.find((p) => p.key === keys[1]);
  const base = DEFAULT_REWARD_RULES[type];
  if (scoped && within(scoped.rule)) return { ...base, ...scoped.rule, eventType: type };
  if (global && within(global.rule)) return { ...base, ...global.rule, eventType: type };
  return base;
}

// ---------------------------------------------------------------------------
// Anti-farming signals — flags queue for review, never auto-punish.
// ---------------------------------------------------------------------------

/** Contributions per rolling hour that trip the velocity flag. */
const RATE_SPIKE_THRESHOLD = 60;

/**
 * Upsert an OPEN flag — re-trips refresh details rather than stacking rows.
 * Flagging NEVER blocks or claws back; a human reviews.
 */
export async function flagSuspicious(
  tx: Tx,
  input: {
    userId: string;
    flagType: ReputationFlagType;
    dedupeKey: string;
    details?: Prisma.InputJsonValue;
  },
) {
  return tx.reputationFlag.upsert({
    where: { dedupeKey: input.dedupeKey },
    create: {
      userId: input.userId,
      flagType: input.flagType,
      dedupeKey: input.dedupeKey,
      details: input.details,
    },
    update: { details: input.details, status: 'OPEN' },
  });
}

/**
 * Reciprocal-validation ring signal — fired when a validator confirms a
 * report by an author who has previously confirmed the validator's own
 * reports. Flags the validator for review; neither party is penalized.
 */
export async function signalReciprocalValidation(
  tx: Tx,
  opts: { validatorId: string; authorId: string; reportId: string },
) {
  if (opts.validatorId === opts.authorId) return;
  const validations = await tx.civicContribution.findMany({
    where: { userId: opts.authorId, contributionType: 'VALIDATION_CONFIRMED' },
    select: { sourceId: true },
    take: 200,
  });
  const sourceIds = validations.map((v) => v.sourceId).filter((s): s is string => !!s);
  if (!sourceIds.length) return;
  const reciprocal = await tx.intelReport.findFirst({
    where: { id: { in: sourceIds }, authorId: opts.validatorId },
    select: { id: true },
  });
  if (!reciprocal) return;
  await flagSuspicious(tx, {
    userId: opts.validatorId,
    flagType: 'RECIPROCAL_VALIDATION',
    dedupeKey: `recip:${opts.validatorId}:${opts.authorId}`,
    details: {
      counterparty: opts.authorId,
      authorValidatedReport: reciprocal.id,
      validatorConfirmedReport: opts.reportId,
    },
  });
}

// ---------------------------------------------------------------------------
// Contribution write path
// ---------------------------------------------------------------------------

/** Account counters updated per contribution type. */
const COUNTER_FOR: Partial<Record<ContributionType, string>> = {
  REPORT_SUBMITTED: 'qualifyingReports',
  REPORT_VALIDATED: 'validatedReports',
  VALIDATION_CONFIRMED: 'confirmedValidations',
  CORRECTION_ACCEPTED: 'acceptedCorrections',
};

/** Deterministic milestone guard — the same logical reward posts once. */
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
  /** Defaults to QUALIFIED; downstream evaluation classifies further. */
  quality?: ContributionQuality;
  idempotencyKey: string;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Record + price a confirmed contribution inside the caller's transaction.
 *
 * Evaluation order: resolve rule → quality gate → effectivity →
 * per-source cap → per-user daily cap → award = min(base, maxReward).
 * A capped/unqualified action still lands a ledger row with awarded 0 —
 * the ledger records what happened; the rule decides what it earns.
 * Idempotent: a replayed idempotencyKey returns the existing row.
 */
export async function recordContribution(
  tx: Tx,
  input: RecordContributionInput,
): Promise<{ contribution: CivicContribution; awarded: boolean }> {
  if (!DEFAULT_REWARD_RULES[input.contributionType]) {
    throw new BadRequestException(`Unknown contribution type: ${input.contributionType}`);
  }
  const quality = input.quality ?? 'QUALIFIED';
  const rule = await resolveRewardRule(tx, input.contributionType, input.countryId);
  let awardedPoints = 0;
  let capNote: string | undefined;

  const qualityOk =
    REWARDED_QUALITY.has(quality) &&
    (!rule.requiredQuality || rule.requiredQuality.includes(quality));
  if (rule.enabled !== false && qualityOk) {
    awardedPoints = Math.min(rule.baseReward, rule.maxReward ?? rule.baseReward);
    if (input.sourceId && rule.maxPerSource) {
      const onSource = await tx.civicContribution.count({
        where: {
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          contributionType: input.contributionType,
          status: 'EVALUATED',
          awardedPoints: { gt: 0 },
        },
      });
      if (onSource >= rule.maxPerSource) {
        awardedPoints = 0;
        capNote = 'source_cap';
        await flagSuspicious(tx, {
          userId: input.userId,
          flagType: 'SOURCE_CAP_TRIP',
          dedupeKey: `srccap:${input.userId}:${input.sourceType}:${input.sourceId}`,
          details: { contributionType: input.contributionType, sourceType: input.sourceType, sourceId: input.sourceId },
        });
      }
    }
    if (awardedPoints > 0 && rule.dailyLimitPerUser) {
      const dayStart = new Date();
      dayStart.setUTCHours(0, 0, 0, 0);
      const today = await tx.civicContribution.count({
        where: {
          userId: input.userId,
          contributionType: input.contributionType,
          awardedPoints: { gt: 0 },
          createdAt: { gte: dayStart },
        },
      });
      if (today >= rule.dailyLimitPerUser) {
        awardedPoints = 0;
        capNote = 'daily_cap';
      }
    }
  }

  // Delayed confirmation — while the account sits under integrity watch,
  // the computed award defers into a RewardHold instead of posting.
  // Points are postponed pending review, never silently confiscated.
  let holdDeferred = 0;
  if (awardedPoints > 0) {
    const account = await tx.reputationAccount.findUnique({ where: { userId: input.userId } });
    if (account?.integrityHold) {
      holdDeferred = awardedPoints;
      awardedPoints = 0;
      capNote = 'integrity_hold';
    }
  }

  const metaObj: Record<string, unknown> = {
    ...(typeof input.metadata === 'object' && input.metadata !== null ? input.metadata : {}),
    ...(capNote ? { capNote } : {}),
  };
  const metadata = Object.keys(metaObj).length
    ? (metaObj as Prisma.InputJsonValue)
    : undefined;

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
        basePoints: rule.baseReward,
        awardedPoints,
        ruleVersion: rule.version,
        idempotencyKey: input.idempotencyKey,
        metadata,
        evaluatedAt: new Date(),
      },
    });
    if (holdDeferred > 0) {
      // releaseAt from integrity:scoring (default 7 days) — holds are
      // never indefinite; the sweep auto-releases.
      const holdRule = await tx.reputationRule.findUnique({ where: { key: 'integrity:scoring' } });
      const days = (holdRule?.value as { holdReleaseDays?: number } | null)?.holdReleaseDays ?? 7;
      await tx.rewardHold.create({
        data: {
          contributionId: contribution.id,
          userId: input.userId,
          points: holdDeferred,
          reason: 'integrity watch — deferred confirmation',
          releaseAt: new Date(Date.now() + days * 86_400_000),
        },
      });
    }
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
    await checkRateSpike(tx, input.userId);
    if (awardedPoints > 0) {
      await emitPointsEarned(tx, input.userId, contribution);
    }
    return { contribution, awarded: awardedPoints !== 0 };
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

/**
 * Milestone rewards notify per event; routine earnings group into one
 * notification per UTC day — `points:daily:{date}` dedupes at the relay so
 * a productive day never floods the inbox. Copy stays factual: the event
 * carries the award amount; the dashboard carries the totals.
 */
const MILESTONE_COPY: Partial<Record<ContributionType, (pts: number) => { title: string; body: string }>> = {
  REPORT_VALIDATED: (p) => ({
    title: 'Report validated',
    body: `Your report was independently validated — +${p} Intel Points.`,
  }),
  REPORT_CORROBORATED: (p) => ({
    title: 'Report corroborated',
    body: `Another member independently corroborated your report — +${p} Intel Points.`,
  }),
  REPORT_CONFIRMED_USEFUL: (p) => ({
    title: 'Report marked useful',
    body: `Your report was confirmed useful — +${p} Intel Points.`,
  }),
  VALIDATION_CONFIRMED: (p) => ({
    title: 'Validation confirmed accurate',
    body: `Your validation of a report was confirmed accurate — +${p} Intel Points.`,
  }),
  CORRECTION_ACCEPTED: (p) => ({
    title: 'Correction accepted',
    body: `Your correction was accepted — +${p} Intel Points.`,
  }),
  CIVIC_MISSION_COMPLETED: (p) => ({
    title: 'Mission approved',
    body: `Your civic mission contribution was approved — +${p} Intel Points.`,
  }),
  COMMUNITY_MILESTONE: (p) => ({
    title: 'Community milestone',
    body: `You reached a community milestone — +${p} Intel Points.`,
  }),
};

async function emitPointsEarned(tx: Tx, userId: string, c: CivicContribution) {
  const milestone = MILESTONE_COPY[c.contributionType];
  const day = c.createdAt.toISOString().slice(0, 10);
  const copy = milestone
    ? milestone(c.awardedPoints)
    : {
        title: 'Intel Points earned',
        body: `Your contribution earned +${c.awardedPoints} Intel Points. Rewards are grouped — see your dashboard for the full record.`,
      };
  await tx.outboxEvent.create({
    data: {
      aggregateType: 'REPUTATION',
      aggregateId: userId,
      eventType: 'reputation.points_earned',
      payload: {
        key: milestone
          ? `milestone:${c.id}`
          : `points:daily:${day}`,
        audience: 'users',
        userIds: [userId],
        title: copy.title,
        body: copy.body,
        targetType: 'USER',
        targetId: userId,
      },
    },
  });
}

/** Velocity signal — contributions in the last hour over threshold → flag. */
async function checkRateSpike(tx: Tx, userId: string) {
  const since = new Date(Date.now() - 3_600_000);
  const recent = await tx.civicContribution.count({
    where: { userId, createdAt: { gte: since } },
  });
  if (recent >= RATE_SPIKE_THRESHOLD) {
    await flagSuspicious(tx, {
      userId,
      flagType: 'RATE_SPIKE',
      dedupeKey: `ratespike:${userId}:${since.toISOString().slice(0, 13)}`,
      details: { contributionsLastHour: recent, threshold: RATE_SPIKE_THRESHOLD },
    });
  }
}

// ---------------------------------------------------------------------------
// Point ledger
// ---------------------------------------------------------------------------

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
      data: { status: 'VOIDED', quality: 'REVERSED' },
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

// ---------------------------------------------------------------------------
// Account projection internals
// ---------------------------------------------------------------------------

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
