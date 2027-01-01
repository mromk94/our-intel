/**
 * Standing — the shared multi-criteria reputation fact set.
 *
 * Ranks and badges both evaluate "what has this user demonstrated" —
 * never points alone. This helper gathers the observable facts once and
 * checks configurable criteria against them so both engines speak the
 * same vocabulary: identical field names, identical semantics.
 */
import type { Prisma } from '@prisma/client';
import { DEFAULT_TRUST_CONFIG, type TrustLabelBand } from './trust';

type Tx = Prisma.TransactionClient;

/** Trust classification seniority — index = strength. */
const TRUST_ORDER = ['NEW_RECORD', 'DEVELOPING', 'ESTABLISHED', 'RELIABLE', 'HIGHLY_RELIABLE'];

/** Criteria vocabulary shared by ranks and badges — all fields optional. */
export interface StandingCriteria {
  minPoints?: number;
  minQualifyingReports?: number;
  minValidated?: number;
  minTrust?: string;
  minAccountDays?: number;
  minDistinctTypes?: number;
  minCorroborations?: number;
  minCorrections?: number;
  minStreak?: number;
}

export interface CriterionCheck {
  criterion: string;
  required: unknown;
  actual: unknown;
  met: boolean;
}

export interface Standing {
  minPoints: number;
  minQualifyingReports: number;
  minValidated: number;
  minTrust: string;
  minAccountDays: number;
  minDistinctTypes: number;
  minCorroborations: number;
  minCorrections: number;
  minStreak: number;
}

function trustKeyOf(label?: string | null): string {
  if (!label) return 'NEW_RECORD';
  const band = DEFAULT_TRUST_CONFIG.labels.find(
    (b: TrustLabelBand) => b.label === label || b.key === label,
  );
  return band?.key ?? 'NEW_RECORD';
}

/** Gather the standing facts for a user inside the caller's transaction. */
export async function buildStanding(userId: string, tx: Tx): Promise<Standing> {
  const [account, user, types, corroborations, assessment] = await Promise.all([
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
    tx.trustAssessment.findFirst({
      where: { userId },
      orderBy: { computedAt: 'desc' },
      select: { label: true },
    }),
  ]);
  return {
    minPoints: account?.lifetimeEarned ?? 0,
    minQualifyingReports: account?.qualifyingReports ?? 0,
    minValidated: account?.validatedReports ?? 0,
    minTrust: trustKeyOf(assessment?.label),
    minAccountDays: user
      ? Math.floor((Date.now() - user.createdAt.getTime()) / 86_400_000)
      : 0,
    minDistinctTypes: types.length,
    minCorroborations: corroborations,
    minCorrections: account?.acceptedCorrections ?? 0,
    minStreak: account?.currentStreak ?? 0,
  };
}

/**
 * Check a criteria object against standing — every configured field must
 * be satisfied (conjunction). `minTrust` compares seniority, the rest
 * compare numeric floors. Empty criteria = never satisfied (a definition
 * with no requirements must be awarded deliberately, not by accident).
 */
export function checkStanding(standing: Standing, criteria: StandingCriteria): CriterionCheck[] {
  return Object.entries(criteria).map(([criterion, required]) => {
    const actual = standing[criterion as keyof Standing];
    const met =
      criterion === 'minTrust'
        ? TRUST_ORDER.indexOf(String(actual)) >= TRUST_ORDER.indexOf(String(required))
        : (actual as number) >= (required as number);
    return { criterion, required, actual, met };
  });
}
