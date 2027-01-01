import { BadgesService } from './badges.service';

const badges = [
  {
    id: 'bd-1', key: 'first-verified', name: 'First Verified', version: 1,
    active: true, publicVisible: true, category: 'VALIDATION',
    criteria: { minValidated: 1 }, artwork: { active: 'art/fv', historical: 'art/fv-h', revoked: 'art/fv-r' },
    uniqueTitle: false, allowMultiple: false, expiresAfterDays: null,
    activeFrom: null, activeTo: null, countryId: null,
    issuingAuthority: 'system', revealRevoked: false,
  },
  {
    id: 'bd-2', key: 'champion', name: 'Community Champion', version: 1,
    active: true, publicVisible: true, category: 'DISTINCTION',
    criteria: null, // title — manual award only
    artwork: { active: 'art/cc', historical: 'art/cc-h', revoked: 'art/cc-r' },
    uniqueTitle: true, allowMultiple: false, expiresAfterDays: 30,
    activeFrom: null, activeTo: null, countryId: null,
    issuingAuthority: 'platform', revealRevoked: false,
  },
  {
    id: 'bd-3', key: 'retired', name: 'Retired Badge', version: 1,
    active: false, publicVisible: true, category: 'LEGACY',
    criteria: { minPoints: 0 }, artwork: {},
    uniqueTitle: false, allowMultiple: false, expiresAfterDays: null,
    activeFrom: null, activeTo: null, countryId: null,
    issuingAuthority: 'system', revealRevoked: false,
  },
];

function makePrisma(over: { account?: any; awards?: any[]; userDays?: number } = {}) {
  const awards = [...(over.awards ?? [])];
  const outbox: any[] = [];
  const audits: any[] = [];
  const account = {
    lifetimeEarned: 0, qualifyingReports: 0, validatedReports: 0,
    acceptedCorrections: 0, currentStreak: 0, ...(over.account ?? {}),
  };
  const tx: any = {
    reputationAccount: { findUnique: jest.fn(async () => account) },
    user: {
      findUnique: jest.fn(async () => ({
        createdAt: new Date(Date.now() - (over.userDays ?? 30) * 86_400_000),
      })),
    },
    civicContribution: {
      findMany: jest.fn(async ({ select }: any = {}) =>
        select?.countryId ? [] : [{ contributionType: 'REPORT_SUBMITTED' }]),
      count: jest.fn(async () => 0),
    },
    trustAssessment: { findFirst: jest.fn(async () => ({ label: 'New Record' })) },
    badge: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        badges.filter((b) => !where?.active || b.active)),
      findUnique: jest.fn(async ({ where }: any) =>
        badges.find((b) => b.key === where.key || b.id === where.id) ?? null),
      create: jest.fn(async ({ data }: any) => ({ id: 'bd-new', ...data })),
      update: jest.fn(async ({ where, data }: any) => ({
        ...badges.find((b) => b.key === where.key), ...data,
        version: data.version?.increment ? 2 : 1,
      })),
    },
    badgeAward: {
      findUnique: jest.fn(async ({ where }: any) => {
        const a = awards.find((x) => x.id === where.id);
        return a ? { ...a, badge: badges.find((b) => b.id === a.badgeId) } : null;
      }),
      findMany: jest.fn(async ({ where }: any = {}) =>
        awards
          .filter((a) => !where?.badgeId || a.badgeId === where.badgeId)
          .filter((a) => !where?.userId || a.userId === where.userId)
          .filter(
            (a) => !where?.status?.in || where.status.in.includes(a.status),
          )
          .map((a) => ({
            ...a,
            badge: badges.find((b) => b.id === a.badgeId),
            user: { id: a.userId, handle: 'h' },
          }))),
      count: jest.fn(async ({ where }: any = {}) =>
        awards.filter(
          (a) =>
            a.userId === where.userId &&
            a.badgeId === where.badgeId &&
            (!where.status?.in || where.status.in.includes(a.status)),
        ).length),
      create: jest.fn(async ({ data }: any) => {
        const row = { ...data, id: `aw-${awards.length}`, issuedAt: new Date() };
        awards.push(row);
        return { ...row, badge: badges.find((b) => b.id === data.badgeId) };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const a = awards.find((x) => x.id === where.id)!;
        Object.assign(a, data);
        return a;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let n = 0;
        for (const a of awards) {
          const hit =
            (!where.badgeId || a.badgeId === where.badgeId) &&
            (!where.status || a.status === where.status) &&
            (!where.expiresAt?.lte || (a.expiresAt && a.expiresAt <= where.expiresAt.lte));
          if (hit) { Object.assign(a, data); n++; }
        }
        return { count: n };
      }),
    },
    outboxEvent: { create: jest.fn(async ({ data }: any) => outbox.push(data)) },
    auditLog: { create: jest.fn(async ({ data }: any) => audits.push(data)) },
  };
  return {
    tx, awards, outbox, audits,
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    reputationAccount: tx.reputationAccount,
    user: tx.user,
    civicContribution: tx.civicContribution,
    trustAssessment: tx.trustAssessment,
    badge: tx.badge,
    badgeAward: tx.badgeAward,
    outboxEvent: tx.outboxEvent,
    auditLog: tx.auditLog,
  };
}

describe('BadgesService', () => {
  it('criteria badges auto-award; criteria-null titles never do', async () => {
    const prisma = makePrisma({ account: { validatedReports: 1 } });
    const svc = new BadgesService(prisma as never);
    const out = await svc.awardIfEligible('u-1');
    expect(out.awarded.map((a) => a.badge.key)).toEqual(['first-verified']);
    // The title badge has no criteria — evaluation can never award it.
    expect(out.awarded.find((a) => a.badge.key === 'champion')).toBeUndefined();
    expect(prisma.outbox[0].eventType).toBe('reputation.badge_awarded');
  });

  it('once per user — repeat evaluation does not double-award', async () => {
    const prisma = makePrisma({
      account: { validatedReports: 1 },
      awards: [{ id: 'aw-0', userId: 'u-1', badgeId: 'bd-1', status: 'HISTORICAL' }],
    });
    const svc = new BadgesService(prisma as never);
    const out = await svc.awardIfEligible('u-1');
    expect(out.awarded).toHaveLength(0);
  });

  it('title supersession — new holder gets ACTIVE, previous becomes HISTORICAL (never overwritten)', async () => {
    const prisma = makePrisma({
      awards: [{
        id: 'aw-old', userId: 'u-old', badgeId: 'bd-2', status: 'ACTIVE',
        reason: 'January champion', issuedAt: new Date('2027-01-05'),
      }],
    });
    const admin = { id: 'admin-1' } as never;
    const svc = new BadgesService(prisma as never);
    const award = await svc.grant(admin, {
      badgeKey: 'champion', userId: 'u-new', reason: 'February champion',
    });
    expect(award.status).toBe('ACTIVE');
    const old = prisma.awards.find((a: any) => a.id === 'aw-old');
    expect(old.status).toBe('HISTORICAL');
    expect(old.endedAt).toBeTruthy();
    // The previous record survives with its own dates + reason.
    expect(old.reason).toBe('January champion');
    // 30-day window applied to the new award.
    expect(award.expiresAt).toBeTruthy();
  });

  it('expiry sweep moves lapsed awards to EXPIRED', async () => {
    const prisma = makePrisma({
      awards: [
        { id: 'aw-exp', userId: 'u-1', badgeId: 'bd-2', status: 'ACTIVE', expiresAt: new Date(Date.now() - 1000) },
        { id: 'aw-live', userId: 'u-2', badgeId: 'bd-2', status: 'ACTIVE', expiresAt: new Date(Date.now() + 864e5) },
      ],
    });
    const svc = new BadgesService(prisma as never);
    const out = await svc.expireSweep();
    expect(out.expired).toBe(1);
    expect(prisma.awards.find((a: any) => a.id === 'aw-exp').status).toBe('EXPIRED');
    expect(prisma.awards.find((a: any) => a.id === 'aw-live').status).toBe('ACTIVE');
  });

  it('self-award is impossible; reason is mandatory', async () => {
    const prisma = makePrisma();
    const admin = { id: 'admin-1' } as never;
    const svc = new BadgesService(prisma as never);
    await expect(
      svc.grant(admin, { badgeKey: 'champion', userId: 'admin-1', reason: 'for me' }),
    ).rejects.toThrow('yourself');
    await expect(
      svc.grant(admin, { badgeKey: 'champion', userId: 'u-9', reason: ' ' }),
    ).rejects.toThrow('reason');
  });

  it('revocation is documented — private reason stays off public DTOs', async () => {
    const prisma = makePrisma({
      awards: [{
        id: 'aw-1', userId: 'u-1', badgeId: 'bd-2', status: 'ACTIVE',
        reason: 'January champion', issuedAt: new Date('2027-01-05'),
      }],
    });
    const admin = { id: 'admin-1' } as never;
    const svc = new BadgesService(prisma as never);
    await svc.revoke(admin, 'aw-1', 'proven coordinated fraud');
    const a = prisma.awards.find((x: any) => x.id === 'aw-1');
    expect(a.status).toBe('REVOKED');
    expect(a.revokeReason).toBe('proven coordinated fraud');
    expect(prisma.audits[0].action).toBe('reputation.badge_revoke');

    // Public holders view: revoked hidden by default (revealRevoked=false),
    // and never carries the reason field.
    const wall = await svc.holders('champion');
    expect(wall.holders).toHaveLength(0);
  });

  it('present() picks the artwork variant per status and exposes period dates', async () => {
    const prisma = makePrisma({
      awards: [{
        id: 'aw-1', userId: 'u-1', badgeId: 'bd-1', status: 'HISTORICAL',
        reason: 'earned', issuedAt: new Date('2027-01-05'), endedAt: new Date('2027-02-01'),
      }],
    });
    const svc = new BadgesService(prisma as never);
    const mine = await svc.mine('u-1');
    expect(mine[0].artwork).toBe('art/fv-h');
    expect(mine[0].status).toBe('HISTORICAL');
    expect(mine[0].period.start).toEqual(new Date('2027-01-05'));
    expect(mine[0].period.end).toEqual(new Date('2027-02-01'));
  });

  it('inactive badges are never evaluated', async () => {
    const prisma = makePrisma({ account: { lifetimeEarned: 999 } });
    const svc = new BadgesService(prisma as never);
    const { breakdown } = await svc.evaluate('u-1');
    expect(breakdown.find((b) => b.badgeKey === 'retired')).toBeUndefined();
  });
});
