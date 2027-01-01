/**
 * Contribution dashboard — progress math, positions, history mapping,
 * empty-user onboarding honesty.
 */
import { DashboardService } from './dashboard.service';
import { BadgesService } from './badges.service';
import { ChampionsService } from './champions.service';
import { RanksService } from './ranks.service';

const D = (s: string) => new Date(s);

const RANKS = [
  { id: 'r1', key: 'witness', name: 'Witness', position: 1, active: true, accent: '#8e9aaf', icon: 'i', description: 'd',
    criteria: { minPoints: 10, minQualifyingReports: 1 } },
  { id: 'r2', key: 'observer', name: 'Observer', position: 2, active: true, accent: '#2a6', icon: 'i', description: 'd',
    criteria: { minPoints: 40, minQualifyingReports: 5, minValidated: 2 } },
  { id: 'r3', key: 'pathfinder', name: 'Pathfinder', position: 3, active: true, accent: '#fa0', icon: 'i', description: 'd',
    criteria: { minPoints: 150, minQualifyingReports: 15, minValidated: 6, minDistinctTypes: 3 } },
];

function makePrisma(over: {
  account?: Record<string, unknown>;
  contributions?: Array<Record<string, unknown>>;
  entries?: Array<Record<string, unknown>>;
  badgeAwards?: Array<Record<string, unknown>>;
  badges?: Array<Record<string, unknown>>;
  terms?: Array<Record<string, unknown>>;
  validationsMade?: number;
  assessment?: Record<string, unknown> | null;
}) {
  const account = {
    userId: 'u-1', lifetimeEarned: 25, availablePoints: 25, trustScore: 30,
    trustLabel: 'Developing', trustProvisional: true,
    rankId: 'r1', rankSince: D('2026-12-01'),
    qualifyingReports: 3, validatedReports: 1, confirmedValidations: 2,
    acceptedCorrections: 0, currentStreak: 2,
    leaderboardOptOut: false,
    rank: { ...RANKS[0], since: undefined },
    ...over.account,
  };
  const contributions = over.contributions ?? [];
  const prisma: Record<string, Record<string, jest.Mock>> = {
    reputationAccount: {
      upsert: jest.fn(async () => account),
      findUnique: jest.fn(async () => account),
    },
    user: { findUnique: jest.fn(async () => ({ createdAt: D('2026-01-01') })) },
    civicContribution: {
      findMany: jest.fn(async ({ orderBy, select }: any = {}) => {
        // distinct queries (standing) vs full history queries
        if (select?.distinct || select?.contributionType) {
          const types = [...new Set(contributions.map((c) => c.contributionType))];
          return types.map((t) => ({ contributionType: t, countryId: 'c-1' }));
        }
        const sorted = [...contributions].sort(
          (a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        );
        return sorted;
      }),
      count: jest.fn(async () => 0),
    },
    trustAssessment: {
      findFirst: jest.fn(async () => over.assessment === undefined ? { label: 'Developing' } : over.assessment),
    },
    civicRank: {
      findMany: jest.fn(async ({ orderBy }: any = {}) =>
        [...RANKS].sort((a, b) =>
          orderBy?.position === 'desc' ? b.position - a.position : a.position - b.position)),
      findFirst: jest.fn(async ({ where }: any = {}) => RANKS.find((r) => r.key === where?.key) ?? null),
    },
    badgeAward: {
      findMany: jest.fn(async () => over.badgeAwards ?? []),
    },
    badge: {
      findMany: jest.fn(async () => over.badges ?? []),
      findUnique: jest.fn(async ({ where }: any = {}) => (over.badges ?? []).find((b: any) => b.key === where.key) ?? null),
    },
    championTerm: {
      findMany: jest.fn(async () => over.terms ?? []),
    },
    leaderboardEntry: {
      findMany: jest.fn(async () => over.entries ?? []),
    },
    intelConfirmation: { count: jest.fn(async () => over.validationsMade ?? 0) },
  };
  return prisma;
}

const svc = (prisma: ReturnType<typeof makePrisma>) =>
  new DashboardService(
    prisma as never,
    new RanksService(prisma as never),
    new BadgesService(prisma as never),
    new ChampionsService(prisma as never),
  );

const contrib = (over: Record<string, unknown> = {}) => ({
  id: 'c-1', userId: 'u-1', contributionType: 'REPORT_SUBMITTED',
  sourceType: 'intel_report', sourceId: 'r-1',
  status: 'EVALUATED', quality: 'QUALIFIED',
  basePoints: 5, awardedPoints: 5, ruleVersion: 'v2',
  createdAt: D('2027-01-01T10:00:00Z'), evaluatedAt: D('2027-01-01T10:00:01Z'),
  metadata: null,
  country: { iso2: 'NG', name: 'Nigeria' },
  adminArea: { name: 'Lagos' }, locality: { name: 'Lekki' },
  ...over,
});

const badge = (key: string, over: Record<string, unknown> = {}) => ({
  key, name: key, description: 'd', category: 'CONTRIBUTION', artwork: {},
  issuingAuthority: 'platform', uniqueTitle: false, publicVisible: true,
  version: 1, criteria: null, active: true, activeFrom: null, activeTo: null,
  countryId: null, ...over,
});

describe('DashboardService', () => {
  it('composes standing + progress to the next rank with per-criterion steps', async () => {
    const prisma = makePrisma({
      contributions: [contrib(), contrib({ id: 'c-2', contributionType: 'REPORT_VALIDATED', basePoints: 15, awardedPoints: 15, quality: 'VALIDATED', createdAt: D('2027-01-01T11:00:00Z') })],
      entries: [
        { scope: 'LOCALITY', scopeId: 'l-1', rank: 2, period: 'MONTHLY', windowStart: D('2027-01-01'), category: 'OVERALL' },
        { scope: 'COUNTRY', scopeId: 'c-1', rank: 4, period: 'MONTHLY', windowStart: D('2027-01-01'), category: 'OVERALL' },
        { scope: 'GLOBAL', scopeId: null, rank: 9, period: 'MONTHLY', windowStart: D('2027-01-01'), category: 'OVERALL' },
      ],
      validationsMade: 7,
      terms: [{ id: 't-1', status: 'ACTIVE', title: { name: 'Community Champion' }, period: {}, jurisdiction: {} }],
    });
    const out = await svc(prisma).dashboard('u-1');

    expect(out.rank!.name).toBe('Witness');
    expect(out.points).toEqual({ available: 25, lifetime: 25 });
    expect(out.trust.label).toBe('Developing');
    expect(out.positions.local!.rank).toBe(2);
    expect(out.positions.national!.rank).toBe(4);
    expect(out.positions.global!.rank).toBe(9);
    expect(out.validation).toEqual({ made: 7, confirmedAccurate: 2 });
    expect(out.distinctions.active).toHaveLength(1);
    expect(out.member.isNew).toBe(false);

    // Next rank = Observer; minPoints 25<40 and qualifying 3<5 unmet, validated met?
    // validatedReports=1 < 2 → all three unmet honestly.
    expect(out.progress.nextRank!.key).toBe('observer');
    expect(out.progress.total).toBe(3);
    const steps = out.progress.nextSteps.map((s) => s.criterion).sort();
    expect(steps).toEqual(['minPoints', 'minQualifyingReports', 'minValidated']);
    // Guidance is informative, not a quota.
    expect(out.progress.nextSteps[0].guidance).toBeTruthy();
  });

  it('history rows carry activity, points, outcome, jurisdiction, explanation, reversal', async () => {
    const prisma = makePrisma({
      contributions: [
        contrib(),
        contrib({ id: 'c-2', awardedPoints: 0, status: 'VOIDED', quality: 'REVERSED', createdAt: D('2027-01-01T12:00:00Z') }),
        contrib({ id: 'c-3', awardedPoints: 0, metadata: { capNote: 'daily_cap' }, createdAt: D('2027-01-01T13:00:00Z') }),
        contrib({ id: 'c-4', contributionType: 'VALIDATION_CONFIRMED', basePoints: 8, awardedPoints: 8, createdAt: D('2027-01-01T14:00:00Z'), country: null, adminArea: null, locality: null }),
      ],
    });
    const rows = await svc(prisma).history('u-1');
    expect(rows).toHaveLength(4);
    // Newest first
    expect(rows[0].activity).toBe('Validation confirmed accurate');
    expect(rows[0].points).toBe(8);
    expect(rows[0].outcome).toBe('Awarded');
    expect(rows[0].jurisdiction).toBeNull();
    expect(rows[0].explanation).toContain('ruleset v2');
    expect(rows[1].outcome).toBe('No points — daily limit');
    expect(rows[2].reversed).toBe(true);
    expect(rows[2].outcome).toBe('Reversed');
    expect(rows[3].jurisdiction).toBe('Lekki, Nigeria');
    // No internal machinery leaks — no flag/cap internals beyond the honest note
    expect(JSON.stringify(rows)).not.toContain('SOURCE_CAP_TRIP');
  });

  it('available badges carry their own progress; held badges stay on the shelf', async () => {
    const prisma = makePrisma({
      badgeAwards: [{
        id: 'ba-1', userId: 'u-1', badgeId: 'b-held', status: 'ACTIVE', reason: 'r',
        issuedAt: D('2026-11-01'), expiresAt: null, endedAt: null, revokeReason: null, countryId: null,
        badge: badge('first-verified'),
      }],
      badges: [
        badge('first-verified'),
        badge('steady-hand', { criteria: { minStreak: 30 } }),
        badge('community-champion', { uniqueTitle: true }),
      ],
    });
    const out = await svc(prisma).dashboard('u-1');
    expect(out.badges.held).toHaveLength(1);
    const keys = out.badges.available.map((b) => b.key).sort();
    expect(keys).toEqual(['community-champion', 'steady-hand']);
    const steady = out.badges.available.find((b) => b.key === 'steady-hand')!;
    expect(steady.checks[0]).toMatchObject({ criterion: 'minStreak', met: false });
    // Title badges carry no criteria checks — they are award-only.
    const champ = out.badges.available.find((b) => b.key === 'community-champion')!;
    expect(champ.checks).toHaveLength(0);
  });

  it('new members get an honest onboarding state — no fabricated metrics', async () => {
    const prisma = makePrisma({
      account: {
        lifetimeEarned: 0, availablePoints: 0, trustLabel: 'New Record',
        trustProvisional: true, rankId: null, rankSince: null, rank: null,
      },
      contributions: [],
    });
    const out = await svc(prisma).dashboard('u-1');
    expect(out.member.isNew).toBe(true);
    expect(out.rank).toBeNull();
    expect(out.points.lifetime).toBe(0);
    // Next rank is witness — lowest unearned; steps explain what unlocks it.
    expect(out.progress.nextRank!.key).toBe('witness');
    expect(out.history).toHaveLength(0);
    expect(out.positions.local).toBeNull();
    expect(out.positions.national).toBeNull();
  });
});
