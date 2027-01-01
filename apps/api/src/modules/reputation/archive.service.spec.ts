import { ArchiveService } from './archive.service';

function makePrisma(over: Record<string, unknown> = {}) {
  return {
    championTerm: { findMany: jest.fn(async () => (over.championScopes as []) ?? []) },
    campaign: { findMany: jest.fn(async () => (over.campaignCountries as []) ?? []) },
    country: { findMany: jest.fn(async () => (over.countries as []) ?? []) },
    civicRank: {
      findMany: jest.fn(async ({ select }: any) =>
        ((over.ranks as any[]) ?? []).map((r) =>
          select
            ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k]]))
            : r)),
    },
    rankHolding: {
      groupBy: jest.fn(async ({ where }: any) =>
        (over.holdingGroups as any[]).filter((g) =>
          !where ? g.allTime : g.current)),
    },
    communityMilestone: {
      findMany: jest.fn(async () => (over.milestones as []) ?? []),
    },
    contributorSpotlight: { findMany: jest.fn(async () => []) },
    missionCompletion: { groupBy: jest.fn(async () => (over.completions as []) ?? []) },
    programmeMission: { findMany: jest.fn(async () => (over.missions as []) ?? []) },
    badge: { findMany: jest.fn(async () => (over.badges as []) ?? []) },
    reputationRule: { findUnique: jest.fn(async () => null) },
  };
}

const svc = (p: any, deps: Record<string, unknown> = {}) =>
  new ArchiveService(
    p,
    (deps.leaderboards ?? { board: jest.fn(async () => ({ entries: [] })) }) as never,
    (deps.champions ?? { board: jest.fn(async () => []) }) as never,
    (deps.campaigns ?? { archive: jest.fn(async () => []) }) as never,
    (deps.badges ?? { holders: jest.fn(async () => ({ holders: [] })) }) as never,
    (deps.heritage ?? { spotlights: jest.fn(async () => []) }) as never,
    (deps.rewards ?? {
      listRules: jest.fn(async () => ({
        rules: [{
          eventType: 'REPORT_SUBMITTED', baseReward: 5,
          dailyLimitPerUser: 3, maxPerSource: 2,
          // internal fields the public surface must not leak
          __detectorThresholds: { x: 1 },
        }],
        scopedOverrides: [],
      })),
    }) as never,
  );

describe('ArchiveService — jurisdictions', () => {
  it('unions champion + completed-campaign countries (deduped)', async () => {
    const prisma = makePrisma({
      championScopes: [{ scopeId: 'c-1' }, { scopeId: 'c-2' }],
      campaignCountries: [{ countryId: 'c-2' }, { countryId: 'c-3' }],
      countries: [{ id: 'c-1' }, { id: 'c-2' }, { id: 'c-3' }],
    });
    const res = await svc(prisma).jurisdictions();
    const where = (prisma.country.findMany as jest.Mock).mock.calls[0][0].where;
    expect(where.id.in.sort()).toEqual(['c-1', 'c-2', 'c-3']);
    expect(res).toHaveLength(3);
  });
});

describe('ArchiveService — rank distribution', () => {
  it('derives current + all-time counts from rank holdings (authoritative store)', async () => {
    const prisma = makePrisma({
      ranks: [
        { id: 'r1', key: 'witness', name: 'Witness', position: 1 },
        { id: 'r2', key: 'observer', name: 'Observer', position: 2 },
      ],
      holdingGroups: [
        { rankId: 'r1', _count: { _all: 3 }, current: true, allTime: false },
        { rankId: 'r1', _count: { _all: 7 }, current: false, allTime: true },
        { rankId: 'r2', _count: { _all: 1 }, current: true, allTime: false },
      ],
    });
    const res = await svc(prisma).rankDistribution();
    const witness = res.find((r: { key: string }) => r.key === 'witness')!;
    expect(witness.currentMembers).toBe(3);
    expect(witness.allTimeAwards).toBe(7);
    const observer = res.find((r: { key: string }) => r.key === 'observer')!;
    expect(observer.currentMembers).toBe(1);
    expect(observer.allTimeAwards).toBe(0); // count query returns no row → zeroed, never null
  });
});

describe('ArchiveService — milestones', () => {
  it('preserves achievedAt + progress verbatim — the archive is the record, not a copy', async () => {
    const achieved = new Date('2027-01-15T00:00:00Z');
    const prisma = makePrisma({
      milestones: [{
        key: 'm-100', name: '100 useful reports', description: 'd',
        scope: 'GLOBAL', threshold: 100, progress: 104, achievedAt: achieved,
        programme: { key: 'roots', name: 'Roots Collection' },
      }],
    });
    const res = await svc(prisma).milestones();
    expect(res[0].achievedAt).toBe(achieved);
    expect(res[0].progress).toBe(104);
    expect(res[0].programme?.name).toBe('Roots Collection');
  });
});

describe('ArchiveService — delegation = consistency', () => {
  it('board/champions/campaigns/holders delegate to the same services the live surfaces use', async () => {
    const board = jest.fn(async () => ({ entries: [{ rank: 1 }] }));
    const champBoard = jest.fn(async () => [{ current: {} }]);
    const archive = jest.fn(async () => [{ key: 'c', winners: [] }]);
    const holders = jest.fn(async () => ({ holders: [{ rank: 1 }] }));
    const s = svc(makePrisma(), {
      leaderboards: { board },
      champions: { board: champBoard },
      campaigns: { archive },
      badges: { holders },
    });
    await s.board({ category: 'OVERALL', period: 'ALL_TIME', scope: 'GLOBAL' });
    expect(board).toHaveBeenCalledWith(expect.objectContaining({ category: 'OVERALL' }));
    await s.championsFor('COUNTRY', 'c-1');
    expect(champBoard).toHaveBeenCalledWith('COUNTRY', 'c-1');
    await s.seasonalWinners();
    expect(archive).toHaveBeenCalled();
    await s.badgeHolders('community-champion');
    expect(holders).toHaveBeenCalledWith('community-champion');
  });
});

describe('ArchiveService — community (jurisdiction summary)', () => {
  it('resolves the enclosing country for nested scopes + returns aggregates only', async () => {
    const board = jest.fn(async () => ({ entries: [{ rank: 1 }], snapshotAt: new Date() }));
    const prisma = makePrisma({
      milestones: [{
        key: 'm', name: 'M', scope: 'COUNTRY', threshold: 10, progress: 12,
        achievedAt: new Date('2027-01-01'),
      }],
    }) as any;
    prisma.administrativeArea = { findUnique: jest.fn(async () => ({ countryId: 'c-ng' })) };
    prisma.civicContribution = {
      groupBy: jest.fn(async () => [{ status: 'EVALUATED', _count: { _all: 9 } }]),
      count: jest.fn(async () => 4),
    };
    const res = await svc(prisma, { leaderboards: { board } })
      .community('ADMIN_AREA', 'aa-1');
    expect(res.countryId).toBe('c-ng');
    // milestones filtered GLOBAL-or-this-country via the resolved id
    const mWhere = prisma.communityMilestone.findMany.mock.calls[0][0].where as any;
    expect(mWhere.OR[1]).toEqual({ scope: 'COUNTRY', countryId: 'c-ng' });
    // contribution summary is pure aggregate — no individual rows exist
    expect(res.contributionSummary.qualifyingLast30d).toBe(4);
    expect(res.contributionSummary.byStatus).toEqual([{ status: 'EVALUATED', count: 9 }]);
    expect(JSON.stringify(res.contributionSummary)).not.toContain('userId');
    // board delegated with the jurisdiction scope, 5-row preview
    expect(board).toHaveBeenCalledWith(expect.objectContaining({
      scope: 'ADMIN_AREA', scopeId: 'aa-1', pageSize: 5,
    }));
    expect(res.topContributors).toEqual([{ rank: 1 }]);
  });

  it('degrades gracefully when boards/champions are private or absent', async () => {
    const prisma = makePrisma() as any;
    prisma.country = { findUnique: jest.fn(async () => null) };
    prisma.civicContribution = {
      groupBy: jest.fn(async () => []), count: jest.fn(async () => 0),
    };
    const res = await svc(prisma, {
      champions: { board: jest.fn(async () => { throw new Error('private'); }) },
      leaderboards: { board: jest.fn(async () => { throw new Error('private'); }) },
    }).community('COUNTRY', 'c-1');
    expect(res.champions).toBeNull();
    expect(res.topContributors).toBeNull();
    expect(res.contributionSummary.byStatus).toEqual([]);
  });
});

describe('ArchiveService — explained (transparency without internals)', () => {
  it('exposes public rule fields and curated copy — never detector internals', async () => {
    const res = await svc(makePrisma()).explained();
    expect(res.points.rates[0]).toEqual({
      event: 'REPORT_SUBMITTED', basePoints: 5, dailyCap: 3, perSourceCap: 2,
    });
    // the payload shape is fixed — no path for internal config to leak
    expect(Object.keys(res.points.rates[0]).sort())
      .toEqual(['basePoints', 'dailyCap', 'event', 'perSourceCap']);
    expect(JSON.stringify(res)).not.toContain('detector');
    expect(JSON.stringify(res)).not.toContain('integrity:scoring');
    expect(res.neverPublished.length).toBeGreaterThanOrEqual(5);
    expect(res.review.summary).toContain('appeal');
  });
});
