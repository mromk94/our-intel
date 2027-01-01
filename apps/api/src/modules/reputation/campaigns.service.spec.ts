/**
 * Civic campaigns — scheduling, eligibility gates, duplicate-reward
 * prevention, closure/award archive, fairness (qualifying events only).
 */
import { BadRequestException } from '@nestjs/common';
import { CampaignsService } from './campaigns.service';

const NOW = new Date('2027-01-15T00:00:00Z');

const campaign = (over: Record<string, unknown> = {}) => ({
  id: 'cmp-1', key: 'season-2027-01', type: 'MONTHLY_SEASON',
  name: 'January Season', description: 'A month of care.',
  scope: 'GLOBAL', countryId: null, adminAreaId: null, localityId: null,
  startsAt: new Date('2027-01-01T00:00:00Z'),
  endsAt: new Date('2027-01-31T00:00:00Z'),
  eligibility: null, scoring: null,
  pointMultiplier: 1, rankBy: 'points', winnerCount: 2,
  winnerBadgeKey: 'campaign-winner', participantBadgeKey: 'campaign-participant',
  visibility: 'PUBLIC', status: 'ACTIVE', version: 1,
  awards: [],
  ...over,
});

const contribution = (userId: string, over: Record<string, unknown> = {}) => ({
  userId, contributionType: 'REPORT_SUBMITTED', awardedPoints: 5,
  createdAt: new Date('2027-01-10T00:00:00Z'),
  ...over,
});

function makePrisma(over: {
  campaigns?: Array<Record<string, unknown>>;
  contributions?: Array<Record<string, unknown>>;
  accounts?: Array<Record<string, unknown>>;
  assessments?: Array<Record<string, unknown>>;
  users?: Array<Record<string, unknown>>;
}) {
  const campaigns = over.campaigns ?? [campaign()];
  const entries: Array<Record<string, unknown>> = [];
  const awards: Array<Record<string, unknown>> = [];
  const outbox: Array<Record<string, unknown>> = [];
  const prisma: any = {
    campaign: {
      findMany: async ({ where }: any) => campaigns.filter((c: any) => {
        if (where?.status?.in) return where.status.in.includes(c.status);
        if (where?.status) return c.status === where.status && (!where?.startsAt?.lte || c.startsAt <= where.startsAt.lte) && (!where?.endsAt?.lte || c.endsAt <= where.endsAt.lte);
        return true;
      }),
      findUnique: async ({ where }: any) => {
        const c = campaigns.find((x: any) => x.key === where.key || x.id === where.id);
        return c ? { ...c, awards: awards.filter((a) => a.campaignId === c.id) } : null;
      },
      create: async ({ data }: any) => { campaigns.push({ id: `cmp-${campaigns.length}`, ...data }); return data; },
      update: async ({ where, data }: any) => {
        const c = campaigns.find((x: any) => x.key === where.key || x.id === where.id) as any;
        if (data.version?.increment) c.version += data.version.increment;
        for (const [k, v] of Object.entries(data)) if (k !== 'version') c[k] = v;
        return c;
      },
    },
    campaignEntry: {
      findMany: async ({ where, orderBy }: any) => {
        let rows = entries.filter((e: any) => e.campaignId === where.campaignId);
        if (orderBy?.rank) rows = rows.sort((a: any, b: any) => a.rank - b.rank);
        return rows.map((e: any) => ({ ...e, user: (over.users ?? []).find((u) => u.id === e.userId) ?? { handle: 'h', profile: null } }));
      },
      findFirst: async ({ where }: any) => entries.find((e: any) => e.campaignId === where.campaignId && e.userId === where.userId) ?? null,
      create: async ({ data }: any) => { entries.push(data); return data; },
      deleteMany: async ({ where }: any) => {
        for (let i = entries.length - 1; i >= 0; i--) if (entries[i].campaignId === where.campaignId) entries.splice(i, 1);
      },
    },
    campaignAward: {
      create: async ({ data }: any) => {
        if (awards.some((a: any) => a.campaignId === data.campaignId && a.userId === data.userId)) {
          const e = new Error('dup') as Error & { code: string }; e.code = 'P2002'; throw e;
        }
        awards.push(data); return data;
      },
    },
    civicContribution: {
      findMany: async ({ where }: any) => {
        let rows = (over.contributions ?? []).filter((c: any) => c.awardedPoints > (where?.awardedPoints?.gt ?? -1));
        if (where?.createdAt?.gte) rows = rows.filter((c: any) => c.createdAt >= where.createdAt.gte);
        if (where?.createdAt?.lt) rows = rows.filter((c: any) => c.createdAt < where.createdAt.lt);
        return rows;
      },
    },
    reputationAccount: {
      findMany: async ({ where }: any) =>
        (over.accounts ?? []).filter((a: any) => !where?.userId?.in || where.userId.in.includes(a.userId)),
    },
    trustAssessment: {
      findMany: async () => over.assessments ?? [],
    },
    user: {
      findMany: async ({ where }: any) =>
        (over.users ?? []).filter((u: any) => !where?.id?.in || where.id.in.includes(u.id)),
    },
    badge: { findUnique: async ({ where }: any) => ({ id: `b-${where.key}`, key: where.key, allowMultiple: true }) },
    country: { findUnique: async () => ({ id: 'c-1', iso2: 'AI' }) },
    administrativeArea: { findUnique: async () => null },
    locality: { findUnique: async () => null },
    outboxEvent: { create: async ({ data }: any) => { outbox.push(data); } },
    auditLog: { create: async ({ data }: any) => data },
    reputationRule: { findUnique: async () => null },
    $transaction: async (fn: any) => fn(prisma),
    _entries: entries, _awards: awards, _outbox: outbox,
  };
  return prisma;
}

const badges = { awardSystem: jest.fn(async () => ({ id: 'aw-1' })) };
const svc = (p: ReturnType<typeof makePrisma>) => new CampaignsService(p as never, badges as never);
const admin = { id: 'adm-1', handle: 'super' } as never;

describe('CampaignsService', () => {
  beforeEach(() => badges.awardSystem.mockClear());

  // ---- scheduling --------------------------------------------------------

  it('sweep activates due campaigns + notifies in-scope contributors once', async () => {
    const c = campaign({ status: 'SCHEDULED', startsAt: new Date('2027-01-10T00:00:00Z') });
    const future = campaign({ id: 'cmp-2', key: 'next', status: 'SCHEDULED', startsAt: new Date('2027-02-01T00:00:00Z') });
    const prisma = makePrisma({
      campaigns: [c, future],
      contributions: [contribution('u-1')],
    });
    const res = await svc(prisma).sweep(NOW);
    expect(res.activated).toEqual(['season-2027-01']);
    expect(c.status).toBe('ACTIVE');
    expect(future.status).toBe('SCHEDULED');
    const events = prisma._outbox.filter((e: any) => e.eventType === 'campaign.started');
    expect(events).toHaveLength(1);
    expect(events[0].aggregateId).toBe('u-1');
  });

  it('sweep finalizes ended ACTIVE campaigns — the clock closes the season', async () => {
    const ended = campaign({ endsAt: new Date('2027-01-14T00:00:00Z') });
    const prisma = makePrisma({
      campaigns: [ended],
      contributions: [contribution('u-1')],
      users: [{ id: 'u-1', handle: 'a', createdAt: new Date('2026-01-01') }],
      accounts: [{ userId: 'u-1', leaderboardOptOut: false, trustLabel: 'ESTABLISHED' }],
    });
    const res = await svc(prisma).sweep(NOW);
    expect(res.completed).toEqual(['season-2027-01']);
    expect(ended.status).toBe('COMPLETED');
    expect(prisma._awards).toHaveLength(1);
  });

  // ---- eligibility + fairness -------------------------------------------

  it('only qualifying (EVALUATED, awarded) contributions score; opt-outs and ineligible users never rank', async () => {
    const prisma = makePrisma({
      contributions: [
        contribution('u-good', { awardedPoints: 10 }),
        contribution('u-zero', { awardedPoints: 0 }),      // unverified → cannot rank
        contribution('u-out', { awardedPoints: 10 }),      // opted out
        contribution('u-flag', { awardedPoints: 10 }),     // integrity flag
      ],
      users: [
        { id: 'u-good', handle: 'g', createdAt: new Date('2026-01-01') },
        { id: 'u-zero', handle: 'z', createdAt: new Date('2026-01-01') },
        { id: 'u-out', handle: 'o', createdAt: new Date('2026-01-01') },
        { id: 'u-flag', handle: 'f', createdAt: new Date('2026-01-01') },
      ],
      accounts: [
        { userId: 'u-good', leaderboardOptOut: false, trustLabel: 'ESTABLISHED' },
        { userId: 'u-zero', leaderboardOptOut: false, trustLabel: 'ESTABLISHED' },
        { userId: 'u-out', leaderboardOptOut: true, trustLabel: 'ESTABLISHED' },
        { userId: 'u-flag', leaderboardOptOut: false, trustLabel: 'ESTABLISHED' },
      ],
      assessments: [{ userId: 'u-flag', leaderboardEligible: false, label: 'NEW_RECORD' }],
    });
    await svc(prisma).compute('season-2027-01', undefined, NOW);
    expect(prisma._entries.map((e: any) => e.userId)).toEqual(['u-good']);
  });

  it('campaign eligibility gates — minTrust and account age exclude quietly', async () => {
    const c = campaign({ eligibility: { minTrust: 'ESTABLISHED', minAccountDays: 30 } });
    const prisma = makePrisma({
      campaigns: [c],
      contributions: [
        contribution('u-vet', { awardedPoints: 5 }),
        contribution('u-new', { awardedPoints: 20 }),   // high score, new account
      ],
      users: [
        { id: 'u-vet', handle: 'v', createdAt: new Date('2026-01-01') },
        { id: 'u-new', handle: 'n', createdAt: new Date('2027-01-10') },
      ],
      accounts: [
        { userId: 'u-vet', leaderboardOptOut: false, trustLabel: 'ESTABLISHED' },
        { userId: 'u-new', leaderboardOptOut: false, trustLabel: 'NEW_RECORD' },
      ],
    });
    await svc(prisma).compute('season-2027-01', undefined, NOW);
    expect(prisma._entries).toHaveLength(1);
    expect(prisma._entries[0].userId).toBe('u-vet');
  });

  it('pointMultiplier shapes the campaign score only — never the ledger', async () => {
    const c = campaign({ pointMultiplier: 2 });
    const prisma = makePrisma({
      campaigns: [c],
      contributions: [contribution('u-1', { awardedPoints: 5 })],
      users: [{ id: 'u-1', handle: 'a', createdAt: new Date('2026-01-01') }],
      accounts: [{ userId: 'u-1', leaderboardOptOut: false, trustLabel: 'ESTABLISHED' }],
    });
    await svc(prisma).compute('season-2027-01', undefined, NOW);
    expect(prisma._entries[0].score).toBe(10); // 5 × 2
    expect(prisma._entries[0].qualifyingCount).toBe(1);
  });

  it('winner-tier entrants get one milestone notification per compute run', async () => {
    const prisma = makePrisma({
      contributions: [contribution('u-1', { awardedPoints: 5 })],
      users: [{ id: 'u-1', handle: 'a', createdAt: new Date('2026-01-01') }],
      accounts: [{ userId: 'u-1', leaderboardOptOut: false, trustLabel: 'ESTABLISHED' }],
    });
    await svc(prisma).compute('season-2027-01', undefined, NOW);
    const events = prisma._outbox.filter((e: any) => e.eventType === 'campaign.milestone');
    expect(events).toHaveLength(1);
    expect(events[0].payload.key).toBe('campaign:cmp-1:placed:u-1');
  });

  // ---- closure + duplicate rewards ---------------------------------------

  it('finalize writes the immutable winners archive + badges + notifications', async () => {
    const prisma = makePrisma({
      contributions: [
        contribution('u-1', { awardedPoints: 10 }),
        contribution('u-2', { awardedPoints: 5 }),
      ],
      users: [
        { id: 'u-1', handle: 'a', createdAt: new Date('2026-01-01') },
        { id: 'u-2', handle: 'b', createdAt: new Date('2026-01-01') },
      ],
      accounts: [
        { userId: 'u-1', leaderboardOptOut: false, trustLabel: 'ESTABLISHED' },
        { userId: 'u-2', leaderboardOptOut: false, trustLabel: 'ESTABLISHED' },
      ],
    });
    await svc(prisma).finalize('season-2027-01', NOW);
    expect(prisma._awards).toHaveLength(2); // winnerCount = 2
    expect(prisma._awards[0].userId).toBe('u-1');
    // Winner badge per winner + participant badge per entrant.
    const winnerCalls = badges.awardSystem.mock.calls.filter(([i]: any) => i.badgeKey === 'campaign-winner');
    const partCalls = badges.awardSystem.mock.calls.filter(([i]: any) => i.badgeKey === 'campaign-participant');
    expect(winnerCalls).toHaveLength(2);
    expect(partCalls).toHaveLength(2);
    expect(prisma._outbox.filter((e: any) => e.eventType === 'campaign.awarded')).toHaveLength(2);
    expect(prisma._outbox.filter((e: any) => e.eventType === 'campaign.completed')).toHaveLength(2);
  });

  it('closure is once-only — re-finalizing a completed campaign is a no-op, never a double reward', async () => {
    const c = campaign({ status: 'COMPLETED' });
    const prisma = makePrisma({ campaigns: [c] });
    const res = await svc(prisma).finalize('season-2027-01', NOW);
    expect(res.already).toBe(true);
    expect(prisma._awards).toHaveLength(0);
    expect(badges.awardSystem).not.toHaveBeenCalled();
  });

  it('finished campaigns are immutable — transitions and edits refused', async () => {
    const prisma = makePrisma({ campaigns: [campaign({ status: 'COMPLETED' })] });
    await expect(svc(prisma).transition(admin, 'season-2027-01', 'ACTIVE'))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(svc(prisma).update(admin, 'season-2027-01', { name: 'x' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(svc(prisma).transition(admin, 'season-2027-01', 'COMPLETED'))
      .rejects.toBeInstanceOf(BadRequestException); // COMPLETED has no legal exits
  });

  it('illegal transitions are guarded — DRAFT cannot jump to COMPLETED', async () => {
    const prisma = makePrisma({ campaigns: [campaign({ status: 'DRAFT' })] });
    await expect(svc(prisma).transition(admin, 'season-2027-01', 'COMPLETED'))
      .rejects.toBeInstanceOf(BadRequestException);
    const ok = await svc(prisma).transition(admin, 'season-2027-01', 'SCHEDULED');
    expect((ok as { status: string }).status).toBe('SCHEDULED');
  });

  // ---- admin create guards -------------------------------------------------

  it('create validates dates, type, jurisdiction and badge keys', async () => {
    const prisma = makePrisma({});
    await expect(svc(prisma).create(admin, {
      key: 'k', type: 'NOPE', name: 'n', description: 'd',
      startsAt: '2027-01-01', endsAt: '2027-02-01',
    })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc(prisma).create(admin, {
      key: 'k', type: 'MONTHLY_SEASON', name: 'n', description: 'd',
      startsAt: '2027-02-01', endsAt: '2027-01-01',
    })).rejects.toBeInstanceOf(BadRequestException); // ends before it starts
    await expect(svc(prisma).create(admin, {
      key: 'k', type: 'LOCAL_COMPETITION', name: 'n', description: 'd',
      scope: 'LOCALITY', localityId: 'ghost',
      startsAt: '2027-01-01', endsAt: '2027-02-01',
    })).rejects.toBeInstanceOf(BadRequestException); // nonexistent jurisdiction
    const ok = await svc(prisma).create(admin, {
      key: 'awareness-feb', type: 'AWARENESS_CAMPAIGN', name: 'n', description: 'd',
      scope: 'GLOBAL', startsAt: '2027-02-01', endsAt: '2027-02-28',
      winnerBadgeKey: 'campaign-winner', participantBadgeKey: 'campaign-participant',
    });
    expect(ok.status).toBe('DRAFT');
  });
});
