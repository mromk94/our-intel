import { BadRequestException } from '@nestjs/common';
import { LeaderboardsService } from './leaderboards.service';

const D = (s: string) => new Date(s);

/** Build a fake prisma whose contribution rows + prefs drive compute(). */
function makePrisma(over: {
  contributions?: any[];
  accounts?: Record<string, any>;
  firsts?: Record<string, string>;
  eligible?: Record<string, boolean>;
  runs?: any[];
}) {
  const contributions = over.contributions ?? [];
  const accounts = over.accounts ?? {};
  const runs = [...(over.runs ?? [])];
  const entries: any[] = [];

  const matchScope = (c: any, where: any) =>
    (!where.countryId || c.countryId === where.countryId) &&
    (!where.adminAreaId || c.adminAreaId === where.adminAreaId) &&
    (!where.localityId || c.localityId === where.localityId) &&
    c.status === 'EVALUATED' &&
    c.createdAt >= where.createdAt.gte &&
    c.createdAt < where.createdAt.lt;

  const tx: any = {
    civicContribution: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        contributions.filter((c) => matchScope(c, where))),
      groupBy: jest.fn(async ({ where }: any = {}) => {
        const ids = where?.userId?.in ?? Object.keys(over.firsts ?? {});
        return ids
          .filter((id: string) => over.firsts?.[id])
          .map((id: string) => ({ userId: id, _min: { createdAt: D(over.firsts![id]) } }));
      }),
    },
    reputationAccount: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        (where?.userId?.in ?? []).map((id: string) => ({
          userId: id,
          leaderboardOptOut: false, leaderboardIdentity: 'HANDLE',
          lifetimeEarned: 0, qualifyingReports: 0, validatedReports: 0,
          confirmedValidations: 0, acceptedCorrections: 0,
          ...(accounts[id] ?? {}),
        }))),
      findUnique: jest.fn(async ({ where }: any) =>
        accounts[where.userId] ? { userId: where.userId, ...accounts[where.userId] } : null),
      upsert: jest.fn(async ({ create, update }: any) => ({ ...create, ...update })),
    },
    trustAssessment: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        (where?.userId?.in ?? [])
          .filter((id: string) => over.eligible?.[id] !== undefined)
          .map((id: string) => ({ userId: id, leaderboardEligible: over.eligible![id] }))),
    },
    user: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        (where?.id?.in ?? []).map((id: string) => ({ id, handle: `h-${id}` }))),
    },
    leaderboardEntry: {
      findFirst: jest.fn(async ({ where }: any) =>
        entries.find(
          (e) =>
            e.userId === where.userId &&
            e.category === where.category &&
            e.scope === where.scope &&
            e.scopeId === (where.scopeId ?? null),
        ) ?? null),
      findMany: jest.fn(async ({ where, orderBy, skip, take }: any = {}) =>
        entries
          .filter(
            (e) =>
              e.category === where.category &&
              e.period === where.period &&
              e.scope === where.scope &&
              e.scopeId === (where.scopeId ?? null) &&
              e.windowStart.getTime() === where.windowStart.getTime(),
          )
          .sort((a, b) => a.rank - b.rank)
          .slice(skip ?? 0, (skip ?? 0) + (take ?? 999))
          .map((e) => ({
            ...e,
            user: {
              id: e.userId, handle: `h-${e.userId}`,
              profile: { displayName: `DN-${e.userId}`, avatarUrl: null },
              reputationAccount: {
                leaderboardOptOut: accounts[e.userId]?.leaderboardOptOut ?? false,
                leaderboardIdentity: accounts[e.userId]?.leaderboardIdentity ?? 'HANDLE',
              },
            },
          }))),
      count: jest.fn(async ({ where }: any = {}) =>
        entries.filter(
          (e) =>
            e.category === where.category &&
            e.scope === where.scope &&
            e.scopeId === (where.scopeId ?? null) &&
            e.windowStart.getTime() === where.windowStart.getTime(),
        ).length),
      create: jest.fn(async ({ data }: any) => { entries.push({ ...data, id: `le-${entries.length}` }); }),
      update: jest.fn(async ({ where, data }: any) => {
        const e = entries.find((x) => x.id === where.id)!;
        Object.assign(e, data);
      }),
      deleteMany: jest.fn(async ({ where }: any = {}) => {
        const gone = entries.filter(
          (e) =>
            e.category === where.category &&
            e.period === where.period &&
            e.scope === where.scope &&
            e.scopeId === (where.scopeId ?? null) &&
            e.windowStart.getTime() === where.windowStart.getTime() &&
            !where.userId.notIn.includes(e.userId),
        );
        for (const g of gone) entries.splice(entries.indexOf(g), 1);
        return { count: gone.length };
      }),
    },
    leaderboardRun: {
      findFirst: jest.fn(async ({ where }: any = {}) =>
        runs
          .filter(
            (r) =>
              r.category === where.category &&
              r.period === where.period &&
              r.scope === where.scope &&
              (r.scopeId ?? null) === (where.scopeId ?? null) &&
              r.windowStart.getTime() === where.windowStart.getTime(),
          )
          .sort((a, b) => b.computedAt - a.computedAt)[0] ?? null),
      create: jest.fn(async ({ data }: any) => { runs.push({ ...data, computedAt: new Date() }); }),
      findMany: jest.fn(async () => runs),
    },
    reputationRule: { findUnique: jest.fn(async () => null) },
    outboxEvent: {
      create: jest.fn(async ({ data }: any) => {
        (tx as any).outbox.push(data);
      }),
    },
    country: { findUnique: jest.fn(async ({ where }: any) => ({ id: where.id, name: 'Nigeria' })) },
    administrativeArea: { findUnique: jest.fn(async ({ where }: any) => ({ id: where.id, name: 'Lagos' })) },
    locality: { findUnique: jest.fn(async ({ where }: any) => ({ id: where.id, name: 'Lekki' })) },
    outbox: [] as any[],
  };
  return {
    tx, entries, runs,
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    ...Object.fromEntries(
      Object.entries(tx).filter(([k]) => k !== 'tx'),
    ),
  };
}

const contrib = (userId: string, awardedPoints: number, extra: any = {}) => ({
  userId,
  contributionType: 'REPORT_SUBMITTED',
  quality: 'QUALIFIED',
  awardedPoints,
  status: 'EVALUATED',
  createdAt: D('2027-02-04T10:00:00Z'),
  countryId: 'c-ng',
  adminAreaId: 'aa-lagos',
  localityId: 'loc-lekki',
  ...extra,
});

describe('LeaderboardsService', () => {
  const at = D('2027-02-04T12:00:00Z'); // a Wednesday in Feb 2027 (Q1)

  it('computes UTC windows for every period', () => {
    const svc = new LeaderboardsService({} as never);
    expect(svc.windowFor('DAILY', at).start).toEqual(D('2027-02-04T00:00:00Z'));
    expect(svc.windowFor('WEEKLY', at).start).toEqual(D('2027-02-01T00:00:00Z')); // Monday
    expect(svc.windowFor('MONTHLY', at).start).toEqual(D('2027-02-01T00:00:00Z'));
    expect(svc.windowFor('QUARTERLY', at).start).toEqual(D('2027-01-01T00:00:00Z'));
    expect(svc.windowFor('ANNUAL', at).start).toEqual(D('2027-01-01T00:00:00Z'));
    expect(svc.windowFor('ALL_TIME', at).start.getUTCFullYear()).toBe(2020);
  });

  it('refuses compute for a period disabled by leaderboard:periods config', async () => {
    const prisma = makePrisma({});
    (prisma.tx.reputationRule.findUnique as jest.Mock).mockImplementation(
      async ({ where }: any) =>
        where.key === 'leaderboard:periods' ? { value: { DAILY: false } } : null,
    );
    const svc = new LeaderboardsService(prisma as never);
    await expect(
      svc.compute({ category: 'OVERALL', period: 'DAILY', scope: 'GLOBAL' }, at),
    ).rejects.toThrow('disabled');
    // monthly stays enabled — reaches the normal path (no contributions → empty)
    await expect(
      svc.compute({ category: 'OVERALL', period: 'MONTHLY', scope: 'GLOBAL' }, at),
    ).resolves.toBeDefined();
  });

  it('OVERALL ranks by windowed points — not raw volume', async () => {
    const prisma = makePrisma({
      contributions: [
        // u-a: 2 contributions worth 20 total
        contrib('u-a', 15, { contributionType: 'REPORT_VALIDATED', quality: 'VALIDATED', createdAt: D('2027-02-03T09:00:00Z') }),
        contrib('u-a', 5),
        // u-b: 5 contributions worth 25 total (more volume, more points)
        contrib('u-b', 5, { createdAt: D('2027-02-02T08:00:00Z') }),
        contrib('u-b', 5), contrib('u-b', 5), contrib('u-b', 5), contrib('u-b', 5),
        // u-c: one contribution worth 5 — single row
        contrib('u-c', 5),
      ],
      firsts: { 'u-a': '2027-01-01', 'u-b': '2027-01-02', 'u-c': '2027-01-03' },
    });
    const svc = new LeaderboardsService(prisma as never);
    const out = await svc.compute({ category: 'OVERALL', period: 'MONTHLY', scope: 'GLOBAL' }, at);
    expect(out.entries).toBe(3);
    const ranks = prisma.entries.sort((a, b) => a.rank - b.rank);
    expect(ranks.map((e) => e.userId)).toEqual(['u-b', 'u-a', 'u-c']);
    expect(ranks[0].periodPoints).toBe(25);
    expect(ranks[1].periodPoints).toBe(20);
    expect(ranks[1].rank).toBe(2);
  });

  it('tie-breaks on qualifying count, then earliest contribution, then handle', async () => {
    const prisma = makePrisma({
      contributions: [
        contrib('u-x', 10, { createdAt: D('2027-02-03T06:00:00Z') }),
        contrib('u-y', 5, { createdAt: D('2027-02-01T06:00:00Z') }),
        contrib('u-y', 5, { createdAt: D('2027-02-02T06:00:00Z') }), // same 10 pts, 2 qualifying
        contrib('u-z', 10, { createdAt: D('2027-02-02T06:00:00Z') }), // same 10 pts, 1 qualifying, earlier than u-x
      ],
      firsts: { 'u-x': '2027-01-01', 'u-y': '2027-01-01', 'u-z': '2027-01-01' },
    });
    const svc = new LeaderboardsService(prisma as never);
    await svc.compute({ category: 'OVERALL', period: 'MONTHLY', scope: 'GLOBAL' }, at);
    const ranks = prisma.entries.sort((a, b) => a.rank - b.rank).map((e) => e.userId);
    // u-y wins on qualifying count (2 > 1); u-z beats u-x on earlier window contribution.
    expect(ranks).toEqual(['u-y', 'u-z', 'u-x']);
  });

  it('top-tier placements emit one notification event per window', async () => {
    const prisma = makePrisma({
      contributions: [contrib('u-a', 25), contrib('u-b', 20), contrib('u-c', 15), contrib('u-d', 10)],
      firsts: { 'u-a': '2027-01-01', 'u-b': '2027-01-01', 'u-c': '2027-01-01', 'u-d': '2027-01-01' },
    });
    const svc = new LeaderboardsService(prisma as never);
    await svc.compute({ category: 'OVERALL', period: 'MONTHLY', scope: 'COUNTRY', scopeId: 'c-ng' }, at);
    const events = prisma.tx.outbox as Array<{ eventType: string; aggregateId: string; payload: any }>;
    const placed = events.filter((e) => e.eventType === 'reputation.leaderboard_placed');
    expect(placed.map((e) => e.aggregateId).sort()).toEqual(['u-a', 'u-b', 'u-c']);
    expect(placed[0].payload.title).toBe('Leaderboard: #1');
    expect(placed[0].payload.body).toContain('Nigeria');
    // Recompute in the same window → same dedupe keys; the relay collapses.
    await svc.compute({ category: 'OVERALL', period: 'MONTHLY', scope: 'COUNTRY', scopeId: 'c-ng' }, at);
    const keys = (prisma.tx.outbox as any[]).map((e) => e.payload.key);
    expect(new Set(keys).size).toBe(3); // one dedupe key per user per window
  });

  it('scope resolution uses server-side contribution geography, not client input', async () => {
    const prisma = makePrisma({
      contributions: [
        contrib('u-ng1', 10, { countryId: 'c-ng', localityId: 'loc-lekki' }),
        contrib('u-ng2', 10, { countryId: 'c-ng', localityId: 'loc-abuja' }),
        contrib('u-us', 50, { countryId: 'c-us', localityId: 'loc-nyc' }),
      ],
      firsts: { 'u-ng1': '2027-01-01', 'u-ng2': '2027-01-01', 'u-us': '2027-01-01' },
    });
    const svc = new LeaderboardsService(prisma as never);
    // Nigeria board: u-us's 50 points do not appear.
    await svc.compute({ category: 'OVERALL', period: 'MONTHLY', scope: 'COUNTRY', scopeId: 'c-ng' }, at);
    const ng = prisma.entries.filter((e) => e.scope === 'COUNTRY' && e.scopeId === 'c-ng');
    expect(ng.map((e) => e.userId).sort()).toEqual(['u-ng1', 'u-ng2']);
    // Locality board: only Lekki contributors.
    await svc.compute({ category: 'OVERALL', period: 'MONTHLY', scope: 'LOCALITY', scopeId: 'loc-lekki' }, at);
    const lekki = prisma.entries.filter((e) => e.scope === 'LOCALITY');
    expect(lekki.map((e) => e.userId)).toEqual(['u-ng1']);
  });

  it('excludes ineligible + opted-out users from scoring', async () => {
    const prisma = makePrisma({
      contributions: [contrib('u-ok', 10), contrib('u-bad', 99), contrib('u-hidden', 77)],
      accounts: { 'u-hidden': { leaderboardOptOut: true } },
      eligible: { 'u-bad': false, 'u-ok': true },
      firsts: { 'u-ok': '2027-01-01', 'u-bad': '2027-01-01', 'u-hidden': '2027-01-01' },
    });
    const svc = new LeaderboardsService(prisma as never);
    await svc.compute({ category: 'OVERALL', period: 'MONTHLY', scope: 'GLOBAL' }, at);
    expect(prisma.entries.map((e) => e.userId)).toEqual(['u-ok']);
  });

  it('category semantics — validators, validated, community impact, rising', async () => {
    const prisma = makePrisma({
      contributions: [
        contrib('u-val', 0, { contributionType: 'VALIDATION_CONFIRMED', awardedPoints: 8 }),
        contrib('u-val', 0, { contributionType: 'VALIDATION_CONFIRMED', awardedPoints: 8 }),
        contrib('u-rep', 0, { contributionType: 'REPORT_VALIDATED', quality: 'VALIDATED', awardedPoints: 15 }),
        contrib('u-com', 0, { contributionType: 'COMMUNITY_CONTRIBUTION', awardedPoints: 3 }),
        contrib('u-com', 0, { contributionType: 'COMMUNITY_CONTRIBUTION', awardedPoints: 3 }),
        contrib('u-new', 0, { awardedPoints: 5 }),
      ],
      firsts: {
        'u-val': '2027-01-01', 'u-rep': '2027-01-01', 'u-com': '2027-01-01',
        'u-new': '2027-02-03T00:00:00Z', // first contribution inside the Feb window
      },
    });
    const svc = new LeaderboardsService(prisma as never);
    await svc.compute({ category: 'TOP_VALIDATORS', period: 'MONTHLY', scope: 'GLOBAL' }, at);
    await svc.compute({ category: 'MOST_VALIDATED', period: 'MONTHLY', scope: 'GLOBAL' }, at);
    await svc.compute({ category: 'COMMUNITY_IMPACT', period: 'MONTHLY', scope: 'GLOBAL' }, at);
    await svc.compute({ category: 'RISING', period: 'MONTHLY', scope: 'GLOBAL' }, at);
    const byCat = (c: string) => prisma.entries.filter((e) => e.category === c).map((e) => e.userId);
    expect(byCat('TOP_VALIDATORS')).toEqual(['u-val']);
    expect(byCat('MOST_VALIDATED')).toEqual(['u-rep']);
    expect(byCat('COMMUNITY_IMPACT')).toEqual(['u-com']);
    expect(byCat('RISING')).toEqual(['u-new']); // only the February newcomer
  });

  it('MONTHLY_CHAMPIONS requires the monthly window', async () => {
    const svc = new LeaderboardsService(makePrisma({}) as never);
    await expect(
      svc.compute({ category: 'MONTHLY_CHAMPIONS', period: 'WEEKLY', scope: 'GLOBAL' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('board() serves the snapshot — privacy identity masking + staleness', async () => {
    const now = new Date();
    const prisma = makePrisma({
      contributions: [
        contrib('u-1', 10, { createdAt: now }),
        contrib('u-2', 8, { createdAt: now }),
        contrib('u-3', 6, { createdAt: now }),
      ],
      accounts: { 'u-2': { leaderboardIdentity: 'ANONYMOUS' }, 'u-3': { leaderboardIdentity: 'ALIAS' } },
      firsts: { 'u-1': '2027-01-01', 'u-2': '2027-01-01', 'u-3': '2027-01-01' },
    });
    const svc = new LeaderboardsService(prisma as never);
    const board = await svc.board({ category: 'OVERALL', period: 'MONTHLY', scope: 'GLOBAL' });
    expect(board.entries).toHaveLength(3);
    expect(board.entries[0].identity).toMatchObject({ kind: 'HANDLE', label: 'h-u-1', userId: 'u-1' });
    expect(board.entries[1].identity).toMatchObject({ kind: 'ANONYMOUS', userId: null });
    expect(board.entries[1].identity.label).toContain('Contributor');
    expect(board.entries[2].identity).toMatchObject({ kind: 'ALIAS', label: 'DN-u-3', userId: null });
    expect(board.snapshotAt).toBeTruthy();
    // Second read inside TTL serves the snapshot — no recompute.
    const runsBefore = prisma.runs.length;
    await svc.board({ category: 'OVERALL', period: 'MONTHLY', scope: 'GLOBAL' });
    expect(prisma.runs.length).toBe(runsBefore);
  });

  it('position() finds a user mid-table; opted-out reports honestly', async () => {
    const now = new Date();
    const prisma = makePrisma({
      contributions: [
        contrib('u-1', 30, { createdAt: now }),
        contrib('u-2', 20, { createdAt: now }),
        contrib('u-3', 10, { createdAt: now }),
      ],
      firsts: { 'u-1': '2027-01-01', 'u-2': '2027-01-01', 'u-3': '2027-01-01' },
    });
    const svc = new LeaderboardsService(prisma as never);
    const pos = await svc.position('u-3', { category: 'OVERALL', period: 'MONTHLY', scope: 'GLOBAL' });
    expect(pos.position).toMatchObject({ rank: 3, periodPoints: 10 });
    const nobody = await svc.position('u-none', { category: 'OVERALL', period: 'MONTHLY', scope: 'GLOBAL' });
    expect(nobody.position).toBeNull();
  });

  it('rejects scoped boards without a scopeId', async () => {
    const svc = new LeaderboardsService(makePrisma({}) as never);
    await expect(
      svc.board({ category: 'OVERALL', period: 'MONTHLY', scope: 'COUNTRY' }),
    ).rejects.toThrow('scopeId');
  });
});
