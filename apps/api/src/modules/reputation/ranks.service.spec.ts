import { RanksService } from './ranks.service';

const ranks = [
  { id: 'rk-1', key: 'witness', position: 1, active: true, version: 1, name: 'Witness',
    criteria: { minPoints: 10, minQualifyingReports: 1 } },
  { id: 'rk-2', key: 'observer', position: 2, active: true, version: 1, name: 'Observer',
    criteria: { minPoints: 30, minQualifyingReports: 3, minAccountDays: 5 } },
  { id: 'rk-3', key: 'vanguard', position: 4, active: true, version: 1, name: 'Vanguard',
    criteria: { minPoints: 200, minQualifyingReports: 15, minValidated: 8, minTrust: 'ESTABLISHED', minAccountDays: 30, minDistinctTypes: 3, minCorroborations: 3 } },
  { id: 'rk-4', key: 'legacy', position: 6, active: false, version: 1, name: 'Legacy',
    criteria: { minPoints: 1 } }, // disabled — must never be evaluated
];

function makePrisma(over: {
  account?: any; userDays?: number; types?: string[];
  corroborations?: number; trustLabel?: string | null; holdings?: any[];
} = {}) {
  const holdings = [...(over.holdings ?? [])];
  const outbox: any[] = [];
  const audits: any[] = [];
  const account = {
    lifetimeEarned: 0, qualifyingReports: 0, validatedReports: 0,
    acceptedCorrections: 0, trustLabel: 'New Record', ...(over.account ?? {}),
  };
  const tx: any = {
    reputationAccount: {
      findUnique: jest.fn(async () => account),
      upsert: jest.fn(async ({ create, update }: any) => update ?? create),
      updateMany: jest.fn(),
    },
    user: {
      findUnique: jest.fn(async () => ({
        createdAt: new Date(Date.now() - (over.userDays ?? 0) * 86_400_000),
      })),
    },
    civicContribution: {
      findMany: jest.fn(async () =>
        (over.types ?? []).map((t) => ({ contributionType: t }))),
      count: jest.fn(async () => over.corroborations ?? 0),
    },
    civicRank: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        ranks
          .filter((r) => !where?.active || r.active)
          .sort((a, b) => b.position - a.position)),
      findUnique: jest.fn(async ({ where }: any) =>
        ranks.find((r) => r.key === where.key) ?? null),
      create: jest.fn(async ({ data }: any) => ({ id: 'rk-new', ...data })),
      update: jest.fn(async ({ where, data }: any) => ({
        ...ranks.find((r) => r.key === where.key), ...data,
        version: data.version?.increment ? 2 : 1,
      })),
    },
    trustAssessment: {
      findFirst: jest.fn(async () =>
        over.trustLabel === null ? null : { label: over.trustLabel ?? 'New Record' }),
    },
    rankHolding: {
      findUnique: jest.fn(async ({ where }: any) =>
        holdings.find((h) => h.id === where.id) ?? null),
      findFirst: jest.fn(async ({ where, orderBy }: any = {}) => {
        const rows = holdings.filter((h) => !where?.status || h.status === where.status);
        return rows[0] ?? null;
      }),
      create: jest.fn(async ({ data }: any) => {
        const row = { ...data, id: `hold-${holdings.length}`, earnedAt: new Date(), status: 'ACTIVE' };
        holdings.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const h = holdings.find((x) => x.id === where.id)!;
        Object.assign(h, data);
        return h;
      }),
      groupBy: jest.fn(async () => [{ status: 'ACTIVE', _count: { _all: 2 } }]),
    },
    outboxEvent: { create: jest.fn(async ({ data }: any) => outbox.push(data)) },
    auditLog: { create: jest.fn(async ({ data }: any) => audits.push(data)) },
  };
  return {
    tx, holdings, outbox, audits,
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    reputationAccount: tx.reputationAccount,
    user: tx.user,
    civicContribution: tx.civicContribution,
    civicRank: tx.civicRank,
    trustAssessment: tx.trustAssessment,
    rankHolding: tx.rankHolding,
    outboxEvent: tx.outboxEvent,
    auditLog: tx.auditLog,
  };
}

describe('RanksService', () => {
  it('points alone never qualifies — senior ranks need quality + trust + tenure', async () => {
    const prisma = makePrisma({
      account: { lifetimeEarned: 9999, qualifyingReports: 500, validatedReports: 0 },
      userDays: 300,
      trustLabel: 'New Record',
    });
    const svc = new RanksService(prisma as never);
    const { breakdown } = await svc.evaluate('u-1');
    const vanguard = breakdown.find((b) => b.rankKey === 'vanguard')!;
    expect(vanguard.eligible).toBe(false);
    const failed = vanguard.checks.filter((c) => !c.met).map((c) => c.criterion);
    expect(failed).toContain('minValidated');
    expect(failed).toContain('minTrust');
    expect(failed).toContain('minCorroborations');
  });

  it('promotes when eligible — holding + mirror + outbox award event', async () => {
    const prisma = makePrisma({
      account: { lifetimeEarned: 40, qualifyingReports: 5 },
      userDays: 10,
    });
    const svc = new RanksService(prisma as never);
    const out = await svc.promoteIfEligible('u-1');
    expect(out.promoted).toBe(true);
    expect(out.rank!.key).toBe('observer');
    const holding = prisma.tx.rankHolding.create.mock.calls[0][0].data;
    expect(holding.rankVersion).toBe(1);
    expect(holding.satisfied.checks.every((c: any) => c.met)).toBe(true);
    expect(prisma.outbox[0].eventType).toBe('reputation.rank_awarded');
    expect(prisma.outbox[0].aggregateType).toBe('REPUTATION');
  });

  it('disabled ranks are never awarded', async () => {
    // 'legacy' needs only 1 point but is inactive — a fresh user earns nothing.
    const prisma = makePrisma({ account: { lifetimeEarned: 999 } });
    const svc = new RanksService(prisma as never);
    const { eligible } = await svc.evaluate('u-1');
    expect(eligible?.key).not.toBe('legacy');
  });

  it('promotion supersedes — history preserved, never demoted', async () => {
    const prisma = makePrisma({
      account: { lifetimeEarned: 40, qualifyingReports: 5 },
      userDays: 10,
      holdings: [{ id: 'h-old', status: 'ACTIVE', rankId: 'rk-1', rank: ranks[0] }],
    });
    const svc = new RanksService(prisma as never);
    const out = await svc.promoteIfEligible('u-1');
    expect(out.promoted).toBe(true);
    const old = prisma.holdings.find((h: any) => h.id === 'h-old');
    expect(old.status).toBe('SUPERSEDED');
    expect(old.supersededAt).toBeTruthy();
    // Never demotes: a user already at observer with thin current stats stays.
    const prisma2 = makePrisma({
      account: { lifetimeEarned: 0, qualifyingReports: 0 },
      holdings: [{ id: 'h-2', status: 'ACTIVE', rankId: 'rk-2', rank: ranks[1] }],
    });
    const svc2 = new RanksService(prisma2 as never);
    const out2 = await svc2.promoteIfEligible('u-1');
    expect(out2.promoted).toBe(false);
    expect(out2.current!.key).toBe('observer');
    expect(prisma2.holdings[0].status).toBe('ACTIVE');
  });

  it('revocation is documented + falls back to the next ACTIVE holding', async () => {
    const prisma = makePrisma({
      holdings: [
        { id: 'h-now', status: 'ACTIVE', rankId: 'rk-2', rank: ranks[1] },
        { id: 'h-prev', status: 'ACTIVE', rankId: 'rk-1', rank: ranks[0], earnedAt: new Date('2027-01-01') },
      ],
    });
    const admin = { id: 'admin-1' } as never;
    const svc = new RanksService(prisma as never);
    const out = await svc.revoke(admin, 'h-now', 'proven fabrication ring');
    expect(out.revoked).toBe(true);
    expect(out.fallbackRankId).toBe('rk-1');
    const revoked = prisma.holdings.find((h: any) => h.id === 'h-now');
    expect(revoked.status).toBe('REVOKED');
    expect(revoked.revokeReason).toContain('fabrication');
    expect(prisma.audits[0].action).toBe('reputation.rank_revoke');
  });

  it('criteria edits bump the version — holdings keep what they earned', async () => {
    const prisma = makePrisma();
    const svc = new RanksService(prisma as never);
    const updated = await svc.updateRank({ id: 'a' } as never, 'observer', {
      criteria: { minPoints: 50 },
    });
    expect(updated.version).toBe(2);
    expect(prisma.audits[0].action).toBe('reputation.rank_update');
  });

  it('preview explains qualification per criterion', async () => {
    const prisma = makePrisma({
      account: { lifetimeEarned: 100, qualifyingReports: 10, validatedReports: 2 },
      userDays: 20,
    });
    const svc = new RanksService(prisma as never);
    const out = await svc.preview('u-1', 'vanguard');
    expect(out.eligible).toBe(false);
    const missing = out.checks!.filter((c: any) => !c.met).map((c: any) => c.criterion);
    expect(missing).toContain('minValidated');
  });
});
