import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { ModerationCase, SheriffCommission } from '@prisma/client';
import { SheriffService } from './sheriff.service';
import { GovernanceService } from './governance.service';
import { JurisdictionService } from './jurisdiction.service';

const NOW = Date.now();

const commission = (over: Partial<SheriffCommission> = {}): SheriffCommission => ({
  id: 'comm-1', userId: 'sheriff-1', electionId: 'e1', level: 'LOCALITY',
  countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos',
  status: 'ACTIVE',
  termStartAt: new Date(NOW - 10 * 86400e3), termEndsAt: new Date(NOW + 80 * 86400e3),
  appointedById: 'admin-1', revokedById: null, revokedAt: null, revokeReason: null,
  suspendedById: null, suspendedAt: null, suspendReason: null,
  resignedAt: null, resignReason: null, isCaretaker: false,
  commissionRef: null, certificationRef: null,
  caretakerJustification: null, followUpElectionId: null,
  createdAt: new Date(NOW - 10 * 86400e3),
  ...over,
});

const modCase = (over: Partial<ModerationCase> = {}): ModerationCase => ({
  id: 'case-1', targetType: 'REPORT', targetId: 'report-1',
  reporterId: 'filer-1', reason: 'SPAM' as ModerationCase['reason'],
  status: 'OPEN', priority: 0,
  createdAt: new Date(), resolvedAt: null, ...over,
});

const routed = (over = {}) => ({
  snapshot: {
    targetType: 'REPORT', targetId: 'report-1',
    chain: { countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos', landmarkId: null },
    node: { countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos' },
    resolvedVia: 'stored' as const, missing: [], resolvedAt: new Date(),
  },
  primary: commission(), escalations: [], unrouted: false, ...over,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const makePrisma = () => {
  const p: any = {
    moderationCase: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
    sheriffCommission: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn() },
    sheriffAction: { create: jest.fn(), findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
    intelReport: { findUnique: jest.fn() },
    comment: { findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
    userProfile: { findUnique: jest.fn() },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(p)),
  };
  return p;
};

const govMock = () => ({
  activeCommissions: jest.fn(),
  assertSheriffTargetable: jest.fn().mockResolvedValue(undefined),
  assertCommissionActive: jest.fn(),
  requireActivePolicies: jest.fn().mockResolvedValue(undefined),
  assertNoConflict: jest.fn().mockResolvedValue(undefined),
  nodeCovers: jest.fn().mockResolvedValue(true),
});
const jurMock = () => ({
  routeCase: jest.fn(),
  resolveUser: jest.fn().mockResolvedValue({ countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos', landmarkId: null }),
});
const modMock = () => ({ takeAction: jest.fn().mockResolvedValue({ id: 'act-1' }) });
const dispMock = () => ({ notify: jest.fn().mockResolvedValue(null) });

const svc = () => {
  const prisma = makePrisma();
  const gov = govMock();
  const jur = jurMock();
  const mod = modMock();
  const disp = dispMock();
  const s = new SheriffService(
    prisma as never, gov as unknown as GovernanceService,
    jur as unknown as JurisdictionService, mod as never, disp as never,
  );
  return { s, prisma, gov, jur, mod, disp };
};

describe('SheriffService — queue', () => {
  it('requires an active commission', async () => {
    const { s, gov } = svc();
    gov.activeCommissions.mockResolvedValue([]);
    await expect(s.queue('u1')).rejects.toThrow(ForbiddenException);
  });

  it('returns only cases covered by the caller’s commission', async () => {
    const { s, prisma, gov, jur } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    prisma.moderationCase.findMany.mockResolvedValue([modCase({ id: 'in-1' }), modCase({ id: 'out-1' })]);
    jur.routeCase
      .mockResolvedValueOnce(routed())                                             // covered
      .mockResolvedValueOnce(routed({ primary: commission({ id: 'other', userId: 'x' }) })); // not mine
    const out = await s.queue('sheriff-1');
    expect(out.items).toHaveLength(1);
    expect(out.items[0].case.id).toBe('in-1');
    expect(out.items[0].commission.id).toBe('comm-1');
  });

  it('flags self-filed cases as conflicts (visible, not actionable)', async () => {
    const { s, prisma, gov, jur } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    prisma.moderationCase.findMany.mockResolvedValue([modCase({ reporterId: 'sheriff-1' })]);
    jur.routeCase.mockResolvedValue(routed());
    const out = await s.queue('sheriff-1');
    expect(out.items[0].conflict).toBe(true);
  });

  it('skips unrouted cases', async () => {
    const { s, prisma, gov, jur } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    prisma.moderationCase.findMany.mockResolvedValue([modCase()]);
    jur.routeCase.mockResolvedValue(routed({ primary: null, unrouted: true }));
    const out = await s.queue('sheriff-1');
    expect(out.items).toHaveLength(0);
  });
});

describe('SheriffService — act', () => {
  it('rejects staff-tier action kinds', async () => {
    const { s } = svc();
    await expect(s.act('sheriff-1', 'case-1', { kind: 'ACCOUNT_BAN' as never })).rejects.toThrow(ForbiddenException);
    await expect(s.act('sheriff-1', 'case-1', { kind: 'REINSTATEMENT' as never })).rejects.toThrow(ForbiddenException);
  });

  it('404s a missing case and 409s a closed one', async () => {
    const { s, prisma } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(null);
    await expect(s.act('sheriff-1', 'case-1', { kind: 'NOTE' })).rejects.toThrow(NotFoundException);
    prisma.moderationCase.findUnique.mockResolvedValue(modCase({ status: 'RESOLVED' }));
    await expect(s.act('sheriff-1', 'case-1', { kind: 'NOTE' })).rejects.toThrow(ConflictException);
  });

  it('refuses when no OWN commission covers the case', async () => {
    const { s, prisma, jur } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(modCase());
    jur.routeCase.mockResolvedValue(routed({ primary: commission({ id: 'other', userId: 'sheriff-2' }) }));
    await expect(s.act('sheriff-1', 'case-1', { kind: 'NOTE' })).rejects.toThrow(/covers this case/);
  });

  it('runs the full pipeline, delegates to takeAction, and writes the link', async () => {
    const { s, prisma, gov, jur, mod } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(modCase());
    jur.routeCase.mockResolvedValue(routed());
    prisma.intelReport.findUnique.mockResolvedValue({ authorId: 'author-1' });
    prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
    prisma.userProfile.findUnique.mockResolvedValue({ residencyLevel: 'RESIDENT' });
    prisma.sheriffAction.create.mockResolvedValue({ id: 'sa-1' });

    const out = await s.act('sheriff-1', 'case-1', { kind: 'CONTENT_REMOVAL', reason: 'hate speech' });

    expect(gov.assertSheriffTargetable).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'comm-1' }),
      expect.objectContaining({ userId: 'author-1', role: 'USER' }),
      { caseId: 'case-1' },
    );
    expect(mod.takeAction).toHaveBeenCalledWith(
      'sheriff-1', 'case-1',
      expect.objectContaining({ kind: 'CONTENT_REMOVAL', policyKeys: expect.arrayContaining(['sheriff.jurisdiction_bound']) }),
      expect.anything(), // composed tx — link lands in the same transaction
    );
    expect(prisma.sheriffAction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ commissionId: 'comm-1', actionId: 'act-1', caseId: 'case-1' }),
      }),
    );
    expect(out.commissionId).toBe('comm-1');
  });

  it('INCIDENT targets skip user invariants but keep liveness/policy/COI/geo', async () => {
    const { s, prisma, gov, jur, mod } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(modCase({ targetType: 'INCIDENT', targetId: 'inc-1' }));
    jur.routeCase.mockResolvedValue(routed());
    prisma.sheriffAction.create.mockResolvedValue({ id: 'sa-1' });

    await s.act('sheriff-1', 'case-1', { kind: 'ESCALATION', priority: 20 });

    expect(gov.assertSheriffTargetable).not.toHaveBeenCalled();
    expect(gov.assertCommissionActive).toHaveBeenCalled();
    expect(gov.requireActivePolicies).toHaveBeenCalled();
    expect(gov.assertNoConflict).toHaveBeenCalled();
    expect(gov.nodeCovers).toHaveBeenCalled();
    expect(mod.takeAction).toHaveBeenCalled();
  });

  it('unresolvable jurisdiction is refused (never client-hinted)', async () => {
    const { s, prisma, jur } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(modCase());
    jur.routeCase.mockResolvedValue(routed({ snapshot: { ...routed().snapshot, node: null } }));
    await expect(s.act('sheriff-1', 'case-1', { kind: 'NOTE' })).rejects.toThrow(/no resolvable jurisdiction/);
  });

  it('caretakers cannot issue account restrictions but keep non-permanent tools', async () => {
    const { s, prisma, jur, mod } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(modCase());
    jur.routeCase.mockResolvedValue(routed({ primary: commission({ isCaretaker: true }) }));
    await expect(
      s.act('sheriff-1', 'case-1', { kind: 'ACCOUNT_RESTRICTION', restrictionKind: 'ALL_WRITE' }),
    ).rejects.toThrow(/caretaker/i);
    // Non-permanent actions remain available to caretaker commissions.
    prisma.intelReport.findUnique.mockResolvedValue({ authorId: 'author-1' });
    prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
    prisma.userProfile.findUnique.mockResolvedValue({ residencyLevel: 'RESIDENT' });
    prisma.sheriffAction.create.mockResolvedValue({ id: 'sa-1' });
    await s.act('sheriff-1', 'case-1', { kind: 'VISIBILITY_RESTRICTION' });
    expect(mod.takeAction).toHaveBeenCalledWith(
      'sheriff-1', 'case-1', expect.objectContaining({ kind: 'VISIBILITY_RESTRICTION' }), expect.anything(),
    );
  });
});

describe('SheriffService — reverse', () => {
  const link = (over = {}) => ({
    id: 'sa-1', commissionId: 'comm-1', actionId: 'act-1', caseId: 'case-1',
    jurisdiction: {}, reversedById: null, reversedAt: null, createdAt: new Date(),
    action: { id: 'act-1', kind: 'ACCOUNT_RESTRICTION' },
    commission: { userId: 'sheriff-1' },
    ...over,
  });

  it('requires oversight authority', async () => {
    const { s } = svc();
    await expect(s.reverse({ id: 'u1', role: 'USER' }, 'sa-1', 'why')).rejects.toThrow(ForbiddenException);
    await expect(s.reverse({ id: 'u1', role: 'ANALYST' }, 'sa-1', 'why')).rejects.toThrow(ForbiddenException);
  });

  it('marks reversed, reopens the case, compensates, notifies', async () => {
    const { s, prisma, mod, disp } = svc();
    prisma.sheriffAction.findUnique.mockResolvedValue(link());
    prisma.moderationCase.findUnique.mockResolvedValue({ targetType: 'USER' });

    const out = await s.reverse({ id: 'mod-1', role: 'MODERATOR' }, 'sa-1', 'out of scope');

    expect(out.reversed).toBe(true);
    expect(prisma.sheriffAction.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ reversedById: 'mod-1' }),
    }));
    expect(prisma.moderationCase.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { status: 'OPEN', resolvedAt: null },
    }));
    expect(mod.takeAction).toHaveBeenCalledWith(
      'mod-1', 'case-1', expect.objectContaining({ kind: 'REINSTATEMENT' }), expect.anything(),
    );
    expect(disp.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'sheriff-1', kind: 'GOVERNANCE' }));
  });

  it('double-reversal 409s; missing link 404s', async () => {
    const { s, prisma } = svc();
    prisma.sheriffAction.findUnique.mockResolvedValue(link({ reversedAt: new Date() }));
    await expect(s.reverse({ id: 'm', role: 'MODERATOR' }, 'sa-1', 'x')).rejects.toThrow(ConflictException);
    prisma.sheriffAction.findUnique.mockResolvedValue(null);
    await expect(s.reverse({ id: 'm', role: 'MODERATOR' }, 'sa-1', 'x')).rejects.toThrow(NotFoundException);
  });
});

describe('SheriffService — accountability', () => {
  it('returns totals, reversal rate, and by-kind breakdown', async () => {
    const { s, prisma } = svc();
    prisma.sheriffCommission.findUnique.mockResolvedValue({
      id: 'comm-1', status: 'ACTIVE', level: 'LOCALITY',
      termStartAt: new Date(), termEndsAt: new Date(), user: { handle: 'larryt' },
    });
    prisma.sheriffAction.findMany.mockResolvedValue([
      { reversedAt: null, action: { kind: 'NOTE' } },
      { reversedAt: null, action: { kind: 'CONTENT_REMOVAL' } },
      { reversedAt: new Date(), action: { kind: 'CONTENT_REMOVAL' } },
    ]);
    const out = await s.accountability('comm-1');
    expect(out.totalActions).toBe(3);
    expect(out.reversedActions).toBe(1);
    expect(out.reversalRate).toBeCloseTo(1 / 3);
    expect(out.byKind.CONTENT_REMOVAL).toBe(2);
  });
});

describe('SheriffService — record', () => {
  it('returns the member’s commissions with geo names resolved', async () => {
    const { s, prisma } = svc();
    prisma.sheriffCommission.findMany.mockResolvedValue([
      {
        id: 'comm-1', level: 'LOCALITY', status: 'ACTIVE', isCaretaker: false,
        termStartAt: new Date(), termEndsAt: new Date(),
        country: { name: 'Nigeria', iso2: 'NG' },
        adminArea: { name: 'Lagos State' }, locality: { name: 'Lagos' },
        election: { id: 'e1', name: 'Lagos Sheriff 2027' },
      },
    ]);
    const out = await s.record('u1');
    expect(out.commissions[0].locality).toBe('Lagos');
    expect(out.commissions[0].electionName).toBe('Lagos Sheriff 2027');
    expect(prisma.sheriffCommission.findMany.mock.calls[0][0].where.userId).toBe('u1');
  });
});
