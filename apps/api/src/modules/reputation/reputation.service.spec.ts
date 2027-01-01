import { BadRequestException } from '@nestjs/common';
import { ReputationService } from './reputation.service';

const admin = { id: 'admin-1' } as never;

function makePrisma(over: Record<string, unknown> = {}) {
  const audits: { action: string }[] = [];
  const rules = new Map<string, unknown>(Object.entries((over.rules as object) ?? {}));
  const prisma: Record<string, unknown> = {
    reputationAccount: {
      count: jest.fn(async () => 12),
      aggregate: jest.fn(async () => ({ _sum: { lifetimeEarned: 500, availablePoints: 310 } })),
    },
    civicContribution: { groupBy: jest.fn(async () => (over.contributionGroups as []) ?? []) },
    reputationFlag: { groupBy: jest.fn(async () => (over.flagGroups as []) ?? []) },
    rewardHold: { aggregate: jest.fn(async () => ({ _count: { _all: 2 }, _sum: { points: 10 } })) },
    integrityViolation: { groupBy: jest.fn(async () => []) },
    appeal: { count: jest.fn(async () => 1) },
    campaign: { count: jest.fn(async () => 2) },
    leaderboardRun: { findMany: jest.fn(async () => (over.runs as []) ?? []) },
    rankHolding: { groupBy: jest.fn(async () => []) },
    civicRank: { findMany: jest.fn(async () => (over.ranks as []) ?? []) },
    intelPointTransaction: {
      count: jest.fn(async () => 3),
      groupBy: jest.fn(async () => []),
      findMany: jest.fn(async ({ where, skip, take }: any) =>
        ((over.txns as any[]) ?? [])
          .filter((t) => (!where?.userId || t.userId === where.userId) &&
            (!where?.transactionType || t.transactionType === where.transactionType))
          .slice(skip, skip + take)),
    },
    auditLog: {
      count: jest.fn(async () => 2),
      findMany: jest.fn(async () => (over.auditRows as []) ?? []),
      create: jest.fn(async ({ data }: any) => audits.push(data)),
    },
    reputationRule: {
      findUnique: jest.fn(async ({ where }: any) => {
        const v = rules.get(where.key);
        return v === undefined ? null : { key: where.key, value: v };
      }),
      upsert: jest.fn(async ({ where, create }: any) => {
        rules.set(where.key, create.value);
        return { value: create.value };
      }),
    },
    $queryRaw: jest.fn(async () => []),
    _audits: audits, _rules: rules,
  };
  return prisma;
}

const svc = (p: Record<string, unknown>) => new ReputationService(p as never);

describe('admin console — overview', () => {
  it('aggregates real counts and sums — no fabricated metrics', async () => {
    const prisma = makePrisma({
      contributionGroups: [{ status: 'EVALUATED', _count: { _all: 7 } }],
      flagGroups: [{ flagType: 'RATE_SPIKE', _count: { _all: 3 } }],
      runs: [{ category: 'OVERALL', period: 'MONTHLY', entriesWritten: 5 }],
    });
    const res = await svc(prisma).overview();
    expect(res.accounts.total).toBe(12);
    expect(res.accounts.lifetimeEarned).toBe(500);
    expect(res.holds.pointsHeld).toBe(10);
    expect(res.contributions30d).toEqual([{ status: 'EVALUATED', count: 7 }]);
    expect(res.openFlags).toEqual([{ type: 'RATE_SPIKE', count: 3 }]);
    expect(res.activeCampaigns).toBe(2);
    expect(res.recentRuns).toHaveLength(1);
  });
});

describe('admin console — transactions', () => {
  const txns = [
    { id: 't1', userId: 'u1', transactionType: 'EARNED', amount: 5, user: { handle: 'a' } },
    { id: 't2', userId: 'u1', transactionType: 'REVERSAL', amount: -5, user: { handle: 'a' } },
    { id: 't3', userId: 'u2', transactionType: 'EARNED', amount: 5, user: { handle: 'b' } },
  ];

  it('filters by userId and transactionType, pages deterministically', async () => {
    const prisma = makePrisma({ txns });
    const earned = await svc(prisma).adminTransactions({ userId: 'u1', type: 'earned' });
    expect(earned.rows.map((r: { id: string }) => r.id)).toEqual(['t1']);
    const page2 = await svc(prisma).adminTransactions({ page: 2, take: 2 });
    expect(page2.rows.map((r: { id: string }) => r.id)).toEqual(['t3']);
  });
});

describe('admin console — audit', () => {
  it('scopes queries to reputation-domain action prefixes', async () => {
    const prisma = makePrisma({
      auditRows: [{ id: 'a1', action: 'reputation.badge_grant', actor: { handle: 'super' } }],
    });
    const res = await svc(prisma).audit({ action: 'badge' });
    expect(res.rows).toHaveLength(1);
    const where = (prisma.auditLog as { count: jest.Mock }).count.mock.calls[0][0].where;
    expect(where.OR).toHaveLength(4);
    expect(where.AND.action.contains).toBe('badge');
  });
});

describe('admin console — visibility', () => {
  it('defaults to all-public when no rule exists', async () => {
    const res = await svc(makePrisma()).visibility();
    expect(res).toEqual({ boards: true, champions: true, campaigns: true });
  });

  it('merges stored values over defaults; rejects non-boolean patches', async () => {
    const prisma = makePrisma({ rules: { 'reputation:visibility': { boards: false } } });
    expect((await svc(prisma).visibility()).boards).toBe(false);
    expect((await svc(prisma).visibility()).campaigns).toBe(true);
    await expect(svc(prisma).updateVisibility(admin, { boards: 'yes' }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('writes the rule and audits previous → next', async () => {
    const prisma = makePrisma();
    const res = await svc(prisma).updateVisibility(admin, { champions: false });
    expect(res).toEqual({ boards: true, champions: false, campaigns: true });
    const audit = (prisma._audits as { action: string; metadata: any }[])[0];
    expect(audit.action).toBe('reputation.visibility_update');
    expect(audit.metadata.previous.champions).toBe(true);
    expect(audit.metadata.next.champions).toBe(false);
  });
});

describe('admin console — leaderboard periods', () => {
  it('defaults all periods enabled; disables via audited upsert', async () => {
    const prisma = makePrisma();
    const s = svc(prisma);
    expect(await s.periodEnabled('DAILY')).toBe(true);
    await s.updateLeaderboardPeriods(admin, { DAILY: false });
    expect(await s.periodEnabled('DAILY')).toBe(false);
    expect(await s.periodEnabled('MONTHLY')).toBe(true);
    const audit = (prisma._audits as { action: string }[])[0];
    expect(audit.action).toBe('reputation.leaderboard_periods_update');
  });
});
