/**
 * Civic Heritage Programme — localization fallback (REVIEWED only),
 * mission completion idempotency, programme completion → badge,
 * milestone thresholds, spotlight + safety-note + motif guards.
 */
import { BadRequestException } from '@nestjs/common';
import { HeritageService } from './heritage.service';

const NG = 'c-ng';
const ZW = 'c-zw';

const mission = (key: string, over: Record<string, unknown> = {}) => ({
  id: `m-${key}`, key, title: `Mission ${key}`, description: 'd',
  safetyNote: 'Public space only.', sortOrder: 1, active: true,
  requirements: { contributionType: 'REPORT_SUBMITTED', count: 1 },
  ...over,
});

const programme = (over: Record<string, unknown> = {}) => ({
  id: 'p-1', key: 'roots-collection', category: 'ROOTS_COLLECTION',
  name: 'Roots Collection', description: 'Neutral description.',
  completionBadgeId: 'b-1', activeFrom: null, activeTo: null,
  active: true, sortOrder: 1, version: 1,
  completionBadge: { key: 'prog-roots', name: 'Roots Keeper', artwork: {} },
  localizations: [
    { countryId: NG, name: 'Roots — Nigeria', description: 'Naija roots.', motif: 'textile/adire', palette: { accent: '#2f6f4f' }, reviewStatus: 'REVIEWED' },
    { countryId: ZW, name: 'Roots — ZW DRAFT', description: 'Unreviewed.', motif: 'x', palette: null, reviewStatus: 'DRAFT' },
  ],
  missions: [mission('a'), mission('b')],
  milestones: [],
  ...over,
});

function makePrisma(over: {
  countryId?: string | null;
  programmes?: Array<Record<string, unknown>>;
  completions?: Array<Record<string, unknown>>;
  contributionCount?: number;
  contributionIds?: Array<{ id: string; userId?: string }>;
  milestones?: Array<Record<string, unknown>>;
  outbox?: Array<Record<string, unknown>>;
}) {
  const outbox: Array<Record<string, unknown>> = over.outbox ?? [];
  const completions = over.completions ?? [];
  const programmes = over.programmes ?? [programme()];
  const prisma: any = {
    userProfile: { findUnique: async () => ({ countryId: over.countryId ?? NG }) },
    civicProgramme: {
      findMany: async () => programmes,
      findUnique: async ({ where }: any) =>
        programmes.find((p: any) => p.key === where.key || p.id === where.id) ?? null,
      create: async ({ data }: any) => ({ id: 'p-new', ...data }),
      update: async ({ data }: any) => ({ id: 'p-1', ...data }),
    },
    programmeLocalization: {
      findFirst: async () => null,
      create: async ({ data }: any) => ({ id: 'loc-1', ...data }),
      update: async ({ data }: any) => ({ id: 'loc-1', ...data }),
      findUnique: async () => ({ id: 'loc-1', motif: 'textile/adire' }),
    },
    programmeMission: {
      create: async ({ data }: any) => ({ id: 'm-new', ...data }),
      findUnique: async () => ({ id: 'm-1', safetyNote: 'x' }),
      update: async ({ data }: any) => ({ id: 'm-1', ...data }),
    },
    missionCompletion: {
      findMany: async ({ where }: any) =>
        completions.filter((c: any) => !where?.missionId?.in || where.missionId.in.includes(c.missionId)),
      create: async ({ data }: any) => {
        if (completions.some((c: any) => c.userId === data.userId && c.missionId === data.missionId)) {
          const e = new Error('dup') as Error & { code: string }; e.code = 'P2002'; throw e;
        }
        completions.push({ ...data });
        return data;
      },
    },
    civicContribution: {
      count: async () => over.contributionCount ?? 0,
      findMany: async () => over.contributionIds ?? [],
    },
    badgeAward: { findMany: async () => [] },
    communityMilestone: {
      findMany: async () => over.milestones ?? [],
      findUnique: async ({ where }: any) => (over.milestones ?? []).find((m: any) => m.key === where.key) ?? null,
      update: async ({ where, data }: any) => {
        const m = (over.milestones ?? []).find((x: any) => x.id === where.id)!;
        Object.assign(m, data); return m;
      },
      create: async ({ data }: any) => data,
    },
    contributorSpotlight: {
      create: async ({ data }: any) => ({ id: 'sp-1', ...data }),
      findMany: async () => [],
    },
    user: { findUnique: async () => ({ id: 'u-1', handle: 'member' }) },
    country: { findUnique: async () => ({ id: NG, iso2: 'NG' }) },
    outboxEvent: { create: async ({ data }: any) => { outbox.push(data); } },
    auditLog: { create: async ({ data }: any) => data },
    $transaction: async (fn: any) => fn(prisma),
    _outbox: outbox,
    _completions: completions,
  };
  return prisma;
}

const badges = { awardSystem: jest.fn(async () => ({ id: 'aw-1' })) };
const svc = (p: ReturnType<typeof makePrisma>) => new HeritageService(p as never, badges as never);
const admin = { id: 'adm-1', handle: 'super' } as never;

describe('HeritageService', () => {
  beforeEach(() => badges.awardSystem.mockClear());

  it('serves the REVIEWED localization for the member country, neutral otherwise', async () => {
    const prisma = makePrisma({ countryId: NG });
    const [row] = await svc(prisma).list('u-1');
    expect(row.name).toBe('Roots — Nigeria');
    expect(row.localized).toBe(true);
    expect(row.motif).toBe('textile/adire');
  });

  it('DRAFT/REJECTED cultural content never leaks — falls back to neutral', async () => {
    const prisma = makePrisma({ countryId: ZW });
    const [row] = await svc(prisma).list('u-1');
    expect(row.name).toBe('Roots Collection');
    expect(row.localized).toBe(false);
    expect(row.motif).toBeNull();
  });

  it('evaluate records an immutable completion + notification once satisfied', async () => {
    const prisma = makePrisma({
      countryId: NG,
      contributionCount: 3,
      contributionIds: [{ id: 'c-1' }],
    });
    await svc(prisma).evaluate('u-1', 'p-1');
    expect(prisma._completions).toHaveLength(2); // both missions satisfied
    const events = prisma._outbox.filter((e: any) => e.eventType === 'heritage.mission_completed');
    expect(events).toHaveLength(2);
    expect(events[0].payload.key).toMatch(/^mission:m-/);
    // All missions done → completion badge issued via the engine path.
    expect(badges.awardSystem).toHaveBeenCalledWith(expect.objectContaining({ badgeKey: 'prog-roots', userId: 'u-1' }));
  });

  it('evaluation is idempotent — satisfied-once missions are never duplicated', async () => {
    const prisma = makePrisma({
      countryId: NG,
      contributionCount: 3,
      contributionIds: [{ id: 'c-1' }],
      completions: [{ userId: 'u-1', missionId: 'm-a' }],
    });
    await svc(prisma).evaluate('u-1', 'p-1');
    expect(prisma._completions.filter((c: any) => c.missionId === 'm-a')).toHaveLength(1);
    expect(prisma._outbox.filter((e: any) => e.eventType === 'heritage.mission_completed')).toHaveLength(1);
  });

  it('unmet missions complete nothing; partial progress reports honestly', async () => {
    const prisma = makePrisma({ countryId: NG, contributionCount: 0 });
    const d = await svc(prisma).detail('u-1', 'roots-collection');
    expect(d.missions.every((m) => !m.completed && m.actual === 0)).toBe(true);
    expect(d.completed).toBe(false);
    expect(badges.awardSystem).not.toHaveBeenCalled();
  });

  it('milestone sweep marks achieved once + notifies each contributor with a deduped key', async () => {
    const ms = {
      id: 'ms-1', key: 'hundred-reports', name: '100 reports', description: 'd',
      threshold: 10, progress: 0, achievedAt: null, scope: 'GLOBAL',
      contributionTypes: ['REPORT_SUBMITTED'], countryId: null, programmeId: null,
    };
    const prisma = makePrisma({
      milestones: [ms],
      contributionCount: 12,
      contributionIds: [{ id: 'x', userId: 'u-1' }, { id: 'y', userId: 'u-2' }],
    });
    const res = await svc(prisma).sweepMilestones();
    expect(res[0].achieved).toBe(true);
    expect(ms.achievedAt).toBeTruthy();
    const events = prisma._outbox.filter((e: any) => e.eventType === 'heritage.milestone_reached');
    expect(events.map((e: any) => e.aggregateId).sort()).toEqual(['u-1', 'u-2']);
    // Second sweep — already achieved: no re-notification.
    await svc(prisma).sweepMilestones();
    expect(prisma._outbox.filter((e: any) => e.eventType === 'heritage.milestone_reached')).toHaveLength(2);
  });

  it('spotlight requires a reason and audits the grant', async () => {
    const prisma = makePrisma({});
    await expect(svc(prisma).spotlight(admin, { userId: 'u-1', reason: ' ' }))
      .rejects.toBeInstanceOf(BadRequestException);
    const row = await svc(prisma).spotlight(admin, { userId: 'u-1', reason: 'Consistent, careful reporting', programmeKey: 'roots-collection' });
    expect(row.period).toMatch(/^\d{4}-\d{2}$/);
    expect(prisma._outbox.some((e: any) => e.eventType === 'heritage.spotlight')).toBe(true);
  });

  it('missions without a safety note are refused — the contract is structural', async () => {
    const prisma = makePrisma({});
    await expect(svc(prisma).createMission(admin, 'roots-collection', {
      key: 'x', title: 't', description: 'd', safetyNote: '',
      requirements: { contributionType: 'REPORT_SUBMITTED', count: 1 },
    })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sacred motifs and unexplainable rejections are refused at the API', async () => {
    const prisma = makePrisma({});
    await expect(svc(prisma).upsertLocalization(admin, 'roots-collection', {
      countryCode: 'NG', name: 'n', description: 'd', motif: 'sacred-shrine',
    })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc(prisma).reviewLocalization(admin, 'loc-1', { status: 'REJECTED' }))
      .rejects.toBeInstanceOf(BadRequestException);
    const ok = await svc(prisma).reviewLocalization(admin, 'loc-1', { status: 'REJECTED', note: 'tone off' });
    expect(ok.reviewStatus).toBe('REJECTED');
  });
});
