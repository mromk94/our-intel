import { ChampionsService } from './champions.service';

const D = (s: string) => new Date(s);
const TITLE = {
  id: 'dt-1', key: 'community-champion', name: 'Community Champion',
  periodKind: 'MONTHLY', customDays: null, version: 1, active: true,
  criteria: { minPoints: 10, minQualifyingContributions: 1, minValidated: 0, minTrust: 'NEW_RECORD' },
  artwork: { active: 'a', historical: 'h', revoked: 'r' },
};

function makePrisma(over: {
  contributions?: any[]; terms?: any[];
  accounts?: Record<string, any>; eligible?: Record<string, boolean>;
}) {
  const contributions = over.contributions ?? [];
  const terms = [...(over.terms ?? [])];
  const outbox: any[] = [];
  const audits: any[] = [];
  let seq = 0;

  const tx: any = {
    distinctionTitle: {
      findFirst: jest.fn(async ({ where }: any = {}) =>
        where?.key === TITLE.key && (where?.active === undefined || TITLE.active) ? TITLE : null),
    },
    country: {
      findUnique: jest.fn(async ({ where }: any) =>
        where.id === 'c-ng' ? { id: 'c-ng', name: 'Nigeria' } : null),
    },
    administrativeArea: {
      findUnique: jest.fn(async ({ where }: any) =>
        where.id === 'aa-lagos'
          ? { id: 'aa-lagos', name: 'Lagos', country: { id: 'c-ng', name: 'Nigeria' } }
          : null),
    },
    locality: {
      findUnique: jest.fn(async ({ where }: any) =>
        where.id === 'loc-lekki'
          ? {
              id: 'loc-lekki', name: 'Lekki',
              adminArea: { id: 'aa-lagos', name: 'Lagos', country: { id: 'c-ng', name: 'Nigeria' } },
            }
          : null),
    },
    civicContribution: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        contributions.filter(
          (c) =>
            c.status === 'EVALUATED' &&
            c.createdAt >= where.createdAt.gte &&
            c.createdAt < where.createdAt.lt &&
            (!where.countryId || c.countryId === where.countryId) &&
            (!where.adminAreaId || c.adminAreaId === where.adminAreaId) &&
            (!where.localityId || c.localityId === where.localityId),
        )),
    },
    reputationAccount: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        (where?.userId?.in ?? []).map((id: string) => ({
          userId: id, leaderboardOptOut: false, trustLabel: 'New Record',
          ...(over.accounts?.[id] ?? {}),
        }))),
    },
    trustAssessment: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        (where?.userId?.in ?? [])
          .filter((id: string) => over.eligible?.[id] !== undefined)
          .map((id: string) => ({
            userId: id, leaderboardEligible: over.eligible![id], label: 'New Record',
          }))),
    },
    user: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        (where?.id?.in ?? []).map((id: string) => ({ id, handle: `h-${id}` }))),
    },
    championTerm: {
      findFirst: jest.fn(async ({ where }: any = {}) =>
        terms.find(
          (t) =>
            (!where.titleId || t.titleId === where.titleId) &&
            (!where.scope || t.scope === where.scope) &&
            (!where.scopeId || t.scopeId === where.scopeId) &&
            (!where.periodStart || t.periodStart.getTime() === where.periodStart.getTime()) &&
            (!where.status?.in || where.status.in.includes(t.status)) &&
            (!where.status || t.status === where.status),
        ) ?? null),
      findUnique: jest.fn(async ({ where }: any) => {
        const t = terms.find((x) => x.id === where.id);
        return t ? { ...t, title: TITLE } : null;
      }),
      findMany: jest.fn(async ({ where }: any = {}) =>
        terms
          .filter(
            (t) =>
              (!where.scope || t.scope === where.scope) &&
              (!where.scopeId || t.scopeId === where.scopeId) &&
              (!where.status?.in || where.status.in.includes(t.status)),
          )
          .map((t) => ({
            ...t, title: TITLE,
            user: { id: t.userId, handle: `h-${t.userId}`, profile: { displayName: `DN-${t.userId}`, avatarUrl: null, isVerified: false } },
          }))),
      create: jest.fn(async ({ data }: any) => {
        const dup = terms.find(
          (t) =>
            t.titleId === data.titleId && t.scope === data.scope &&
            t.scopeId === data.scopeId &&
            t.periodStart.getTime() === data.periodStart.getTime(),
        );
        if (dup) {
          const e: any = new Error('Unique constraint failed');
          e.code = 'P2002';
          throw e;
        }
        const row = { ...data, id: `ct-${seq++}`, createdAt: new Date() };
        terms.push(row);
        return { ...row, title: TITLE };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const t = terms.find((x) => x.id === where.id)!;
        Object.assign(t, data);
        return t;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let n = 0;
        for (const t of terms) {
          const hit =
            (!where.titleId || t.titleId === where.titleId) &&
            (!where.scope || t.scope === where.scope) &&
            (!where.scopeId || t.scopeId === where.scopeId) &&
            (!where.status || t.status === where.status) &&
            (!where.id?.not || t.id !== where.id.not) &&
            (!where.termStart?.lte || t.termStart <= where.termStart.lte) &&
            (!where.termEnd?.lte || t.termEnd <= where.termEnd.lte) &&
            (!where.termEnd?.gt || t.termEnd > where.termEnd.gt);
          if (hit) { Object.assign(t, data); n++; }
        }
        return { count: n };
      }),
    },
    outboxEvent: { create: jest.fn(async ({ data }: any) => outbox.push(data)) },
    auditLog: { create: jest.fn(async ({ data }: any) => audits.push(data)) },
    reputationRule: { findUnique: jest.fn(async () => null) },
  };
  return {
    tx, terms, outbox, audits,
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    ...Object.fromEntries(Object.entries(tx)),
  };
}

const contrib = (userId: string, pts: number, extra: any = {}) => ({
  userId, contributionType: 'REPORT_SUBMITTED', awardedPoints: pts,
  status: 'EVALUATED', createdAt: D('2027-02-10T10:00:00Z'),
  countryId: 'c-ng', adminAreaId: 'aa-lagos', localityId: 'loc-lekki',
  ...extra,
});

describe('ChampionsService', () => {
  const at = D('2027-02-10T12:00:00Z');

  it('period windows — weekly, monthly, quarterly, custom', () => {
    const svc = new ChampionsService({} as never);
    expect(svc.periodWindow('WEEKLY', null, at).start).toEqual(D('2027-02-08T00:00:00Z')); // Monday
    expect(svc.periodWindow('MONTHLY', null, at).start).toEqual(D('2027-02-01T00:00:00Z'));
    expect(svc.periodWindow('QUARTERLY', null, at).start).toEqual(D('2027-01-01T00:00:00Z'));
    const custom = svc.periodWindow('CUSTOM', 14, at);
    expect(custom.end.getTime() - custom.start.getTime()).toBe(14 * 86_400_000);
  });

  it('selects the top period contributor — windowed, never lifetime', async () => {
    const prisma = makePrisma({
      contributions: [
        contrib('u-a', 15, { contributionType: 'REPORT_VALIDATED' }),
        contrib('u-a', 5),
        contrib('u-b', 12), // more recent single contribution
      ],
    });
    const svc = new ChampionsService(prisma as never);
    const out = await svc.select({ scope: 'LOCALITY', scopeId: 'loc-lekki', at });
    expect(out.awarded).toBe(true);
    expect(out.term!.userId).toBe('u-a');
    expect(out.term!.status).toBe('ACTIVE');
    expect(out.term!.jurisdiction).toMatchObject({ locality: 'Lekki', country: 'Nigeria' });
    expect((out.term!.rankingSnapshot as any).top).toHaveLength(2);
    expect(prisma.outbox[0].eventType).toBe('reputation.champion_awarded');
  });

  it('enforces qualification gates — minPoints + integrity + opt-out', async () => {
    const prisma = makePrisma({
      contributions: [contrib('u-low', 5), contrib('u-flag', 50), contrib('u-out', 30)],
      accounts: { 'u-out': { leaderboardOptOut: true } },
      eligible: { 'u-flag': false },
    });
    const svc = new ChampionsService(prisma as never);
    const out = await svc.select({ scope: 'LOCALITY', scopeId: 'loc-lekki', at });
    // u-flag excluded (integrity), u-out opted out, u-low below minPoints(10).
    expect(out.awarded).toBe(false);
    expect(out.reason).toBe('no_qualified_candidate');
  });

  it('rejects duplicate champions for the same jurisdiction+period', async () => {
    const prisma = makePrisma({
      contributions: [contrib('u-a', 20)],
      terms: [{
        id: 'ct-old', titleId: 'dt-1', userId: 'u-prev', status: 'COMPLETED',
        scope: 'LOCALITY', scopeId: 'loc-lekki',
        periodStart: D('2027-02-01'), periodEnd: D('2027-03-01'),
        termStart: D('2027-02-01'), termEnd: D('2027-03-01'),
      }],
    });
    const svc = new ChampionsService(prisma as never);
    await expect(
      svc.select({ scope: 'LOCALITY', scopeId: 'loc-lekki', at }),
    ).rejects.toThrow('Unique constraint');
    // The prior holder is untouched.
    expect(prisma.terms[0].userId).toBe('u-prev');
  });

  it('succession — a new ACTIVE term moves prior COMPLETED to HISTORICAL', async () => {
    const prisma = makePrisma({
      contributions: [contrib('u-new', 20)],
      terms: [{
        id: 'ct-prior', titleId: 'dt-1', userId: 'u-old', status: 'COMPLETED',
        scope: 'LOCALITY', scopeId: 'loc-lekki',
        periodStart: D('2027-01-01'), periodEnd: D('2027-02-01'),
        termStart: D('2027-01-01'), termEnd: D('2027-02-01'),
      }],
    });
    const svc = new ChampionsService(prisma as never);
    await svc.select({ scope: 'LOCALITY', scopeId: 'loc-lekki', at });
    expect(prisma.terms.find((t: any) => t.id === 'ct-prior').status).toBe('HISTORICAL');
  });

  it('manual grant — self-award forbidden, backdating marked + audited, duplicates refused', async () => {
    const prisma = makePrisma({});
    const admin = { id: 'admin-1' } as never;
    const svc = new ChampionsService(prisma as never);
    await expect(
      svc.grant(admin, {
        scope: 'COUNTRY', scopeId: 'c-ng', userId: 'admin-1',
        periodStart: '2027-02-01', periodEnd: '2027-03-01', reason: 'x',
      }),
    ).rejects.toThrow('yourself');
    const term = await svc.grant(admin, {
      scope: 'COUNTRY', scopeId: 'c-ng', userId: 'u-9',
      periodStart: '2026-11-01', periodEnd: '2026-12-01', reason: 'Restored after appeal',
    });
    expect(term.status).toBe('COMPLETED'); // backdated window already closed
    expect((term.awardEvent as any).backdated).toBe(true);
    expect(prisma.audits[0].action).toBe('reputation.champion_grant');
    await expect(
      svc.grant(admin, {
        scope: 'COUNTRY', scopeId: 'c-ng', userId: 'u-8',
        periodStart: '2026-11-01', periodEnd: '2026-12-01', reason: 'dup',
      }),
    ).rejects.toThrow('already exists');
  });

  it('rejects unknown + global jurisdictions', async () => {
    const svc = new ChampionsService(makePrisma({}) as never);
    await expect(svc.select({ scope: 'LOCALITY', scopeId: 'loc-nowhere', at }))
      .rejects.toThrow('Unknown locality');
    await expect(svc.select({ scope: 'GLOBAL', scopeId: 'x', at }))
      .rejects.toThrow('jurisdictional');
  });

  it('sweep moves UPCOMING→ACTIVE→COMPLETED on the clock', async () => {
    const prisma = makePrisma({
      terms: [
        { id: 't-up', status: 'UPCOMING', termStart: D('2027-02-01'), termEnd: D('2027-03-01'), scope: 'COUNTRY', scopeId: 'c-ng' },
        { id: 't-done', status: 'ACTIVE', termStart: D('2027-01-01'), termEnd: D('2027-02-01'), scope: 'COUNTRY', scopeId: 'c-ng' },
      ],
    });
    const svc = new ChampionsService(prisma as never);
    const out = await svc.sweep(at);
    expect(out).toEqual({ activated: 1, completed: 1 });
  });

  it('public board shows current + previous with periods — revoked hidden, reason private', async () => {
    const prisma = makePrisma({
      terms: [
        { id: 't-now', titleId: 'dt-1', userId: 'u-now', status: 'ACTIVE', scope: 'LOCALITY', scopeId: 'loc-lekki',
          periodStart: D('2027-02-01'), periodEnd: D('2027-03-01'), termStart: D('2027-02-01'), termEnd: D('2027-03-01'),
          rankingSnapshot: { top: [{ userId: 'u-now', points: 42 }] } },
        { id: 't-old', titleId: 'dt-1', userId: 'u-old', status: 'HISTORICAL', scope: 'LOCALITY', scopeId: 'loc-lekki',
          periodStart: D('2027-01-01'), periodEnd: D('2027-02-01'), termStart: D('2027-01-01'), termEnd: D('2027-02-01'),
          rankingSnapshot: { top: [{ userId: 'u-old', points: 30 }] } },
        { id: 't-rev', titleId: 'dt-1', userId: 'u-bad', status: 'REVOKED', scope: 'LOCALITY', scopeId: 'loc-lekki',
          periodStart: D('2026-12-01'), periodEnd: D('2027-01-01'), revokeReason: 'secret' },
      ],
    });
    const svc = new ChampionsService(prisma as never);
    const wall = await svc.board('LOCALITY', 'loc-lekki');
    expect(wall.current!.holder.handle).toBe('h-u-now');
    expect(wall.current!.achievement).toEqual({ points: 42 });
    expect(wall.previous).toHaveLength(1);
    expect(wall.previous[0].holder.handle).toBe('h-u-old');
    expect(wall.previous[0].period.start).toEqual(D('2027-01-01'));
    // Revoked term invisible publicly — and no reason leaks on any row.
    expect(JSON.stringify(wall)).not.toContain('secret');
    expect(JSON.stringify(wall)).not.toContain('revokeReason');
  });
});
