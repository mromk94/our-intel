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
  status: 'OPEN', priority: 0, source: 'REPORT',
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
    moderationCase: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), count: jest.fn().mockResolvedValue(0) },
    contentReport: { create: jest.fn() },
    sheriffCommission: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn() },
    sheriffAction: { create: jest.fn(), findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]), update: jest.fn(), count: jest.fn().mockResolvedValue(0) },
    communityRestriction: { create: jest.fn(), updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    intelReport: { findUnique: jest.fn() },
    comment: { findUnique: jest.fn() },
    user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    userProfile: { findUnique: jest.fn() },
    electionCandidacy: { findMany: jest.fn().mockResolvedValue([]) },
    appeal: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0) },
    communityAnnouncement: {
      create: jest.fn(), count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    auditLog: { create: jest.fn() },
  outboxEvent: { create: jest.fn().mockResolvedValue({}) },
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
  snapshot: jest.fn(),
  applicableCommissions: jest.fn().mockResolvedValue([]),
  resolveUser: jest.fn().mockResolvedValue({ countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos', landmarkId: null }),
});
const modMock = () => ({
  takeAction: jest.fn().mockResolvedValue({ id: 'act-1' }),
  openCase: jest.fn(),
});
const dispMock = () => ({ notify: jest.fn().mockResolvedValue(null) });

const svc = () => {
  const prisma = makePrisma();
  const gov = govMock();
  const jur = jurMock();
  const mod = modMock();
  const disp = dispMock();
  const s = new SheriffService(
    prisma as never, gov as unknown as GovernanceService,
    jur as unknown as JurisdictionService, mod as never,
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

  it('a sheriff’s own OBSERVATION case is not a conflict — official act, not grievance', async () => {
    const { s, prisma, gov, jur } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    prisma.moderationCase.findMany.mockResolvedValue([
      modCase({ reporterId: 'sheriff-1', source: 'OBSERVATION' }),
    ]);
    jur.routeCase.mockResolvedValue(routed());
    const out = await s.queue('sheriff-1');
    expect(out.items[0].conflict).toBe(false);
  });

  it('passes reason/status/targetType/source filters to the store', async () => {
    const { s, prisma, gov } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    await s.queue('sheriff-1', {
      reason: 'SPAM', status: 'TRIAGED', targetType: 'USER', source: 'AUTOMATION',
    });
    expect(prisma.moderationCase.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        reason: 'SPAM', status: 'TRIAGED', targetType: 'USER', source: 'AUTOMATION',
      }),
    }));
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

describe('SheriffService — openCase (PROMPT 13)', () => {
  const snap = (over = {}) => ({
    targetType: 'REPORT', targetId: 'report-1',
    chain: { countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos', landmarkId: null },
    node: { countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos' },
    resolvedVia: 'stored' as const, missing: [], resolvedAt: new Date(),
    ...over,
  });
  const input = { targetType: 'REPORT' as const, targetId: 'report-1', reason: 'SPAM' as const };

  it('requires an active commission', async () => {
    const { s, gov } = svc();
    gov.activeCommissions.mockResolvedValue([]);
    await expect(s.openCase('u1', input)).rejects.toThrow(ForbiddenException);
  });

  it('404s a target that resolves no jurisdiction (missing or nationless)', async () => {
    const { s, gov, jur } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    jur.snapshot.mockResolvedValue(snap({ node: null, chain: { countryId: null } }));
    await expect(s.openCase('sheriff-1', input)).rejects.toThrow(NotFoundException);
  });

  it('refuses a target outside every own commission (fresh check, not queue state)', async () => {
    const { s, gov, jur } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    jur.snapshot.mockResolvedValue(snap());
    jur.applicableCommissions.mockResolvedValue([{ commission: commission({ id: 'other', userId: 'x' }) }]);
    await expect(s.openCase('sheriff-1', input)).rejects.toThrow(/covers this target/);
  });

  it('mints an OBSERVATION case with the ContentReport filing + jurisdiction audit', async () => {
    const { s, prisma, gov, jur, mod } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    jur.snapshot.mockResolvedValue(snap());
    jur.applicableCommissions.mockResolvedValue([{ commission: commission() }]);
    mod.openCase.mockResolvedValue({ kase: modCase({ source: 'OBSERVATION' }), deduplicated: false });

    const out = await s.openCase('sheriff-1', { ...input, detail: 'repeat spammer observed on beat' });

    expect(mod.openCase).toHaveBeenCalledWith(
      'sheriff-1', expect.objectContaining(input), 'OBSERVATION', expect.anything(),
    );
    expect(prisma.contentReport.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ reporterId: 'sheriff-1', detail: 'repeat spammer observed on beat' }),
    }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'governance.case_opened',
        metadata: expect.objectContaining({ source: 'OBSERVATION', deduplicated: false }),
      }),
    }));
    expect(out.commission.id).toBe('comm-1');
    expect(out.deduplicated).toBe(false);
  });

  it('dedupes — an open case on the same target is attached to, not forked', async () => {
    const { s, prisma, gov, jur, mod } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    jur.snapshot.mockResolvedValue(snap());
    jur.applicableCommissions.mockResolvedValue([{ commission: commission() }]);
    mod.openCase.mockResolvedValue({ kase: modCase({ id: 'case-9', source: 'REPORT' }), deduplicated: true });
    const out = await s.openCase('sheriff-1', { ...input, source: 'DISPUTE' });
    expect(out.case.id).toBe('case-9');
    expect(out.deduplicated).toBe(true);
  });

  it('limits sheriff minting to OBSERVATION/DISPUTE — other sources have their own pipelines', async () => {
    const { s, gov } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    await expect(s.openCase('sheriff-1', { ...input, source: 'REFERRAL' as never }))
      .rejects.toThrow(/OBSERVATION or DISPUTE/);
    await expect(s.openCase('sheriff-1', { ...input, source: 'AUTOMATION' as never }))
      .rejects.toThrow(/OBSERVATION or DISPUTE/);
  });
});

describe('SheriffService — graduated enforcement (PROMPT 14)', () => {
  const setupRestricable = (o: ReturnType<typeof svc>) => {
    const { prisma, gov, jur } = o;
    gov.activeCommissions.mockResolvedValue([commission()]);
    prisma.moderationCase.findUnique.mockResolvedValue(modCase({ targetType: 'USER', targetId: 'u-target' }));
    jur.routeCase.mockResolvedValue(routed());
    prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
    prisma.userProfile.findUnique.mockResolvedValue({ residencyLevel: 'RESIDENT' });
    prisma.sheriffAction.create.mockResolvedValue({ id: 'sa-1' });
    prisma.communityRestriction.create.mockResolvedValue({ id: 'cr-1' });
  };

  it('ACCOUNT_RESTRICTION requires an expiry — indefinite is refused', async () => {
    const o = svc();
    setupRestricable(o);
    await expect(
      o.s.act('sheriff-1', 'case-1', { kind: 'ACCOUNT_RESTRICTION', restrictionKind: 'ALL_WRITE' }),
    ).rejects.toThrow(/must expire/);
  });

  it('past and over-cap expiries are refused', async () => {
    const o = svc();
    setupRestricable(o);
    await expect(
      o.s.act('sheriff-1', 'case-1', {
        kind: 'ACCOUNT_RESTRICTION', restrictionKind: 'ALL_WRITE',
        expiresAt: new Date(Date.now() - 60e3).toISOString(),
      }),
    ).rejects.toThrow(/future timestamp/);
    await expect(
      o.s.act('sheriff-1', 'case-1', {
        kind: 'ACCOUNT_RESTRICTION', restrictionKind: 'ALL_WRITE',
        expiresAt: new Date(Date.now() + 45 * 86400e3).toISOString(),
      }),
    ).rejects.toThrow(/cap at 30 days/);
  });

  it('writes a CommunityRestriction scoped to the commission — never UserRestriction', async () => {
    const o = svc();
    setupRestricable(o);
    const expiresAt = new Date(Date.now() + 7 * 86400e3).toISOString();
    await o.s.act('sheriff-1', 'case-1', {
      kind: 'ACCOUNT_RESTRICTION', restrictionKind: 'ALL_WRITE',
      expiresAt, reason: 'repeat spam after warning',
    });
    expect(o.mod.takeAction).toHaveBeenCalledWith(
      'sheriff-1', 'case-1',
      expect.objectContaining({
        kind: 'ACCOUNT_RESTRICTION',
        communityRestriction: {
          userId: 'u-target', commissionId: 'comm-1',
          level: 'LOCALITY', countryId: 'ng',
          adminAreaId: 'lagos-state', localityId: 'lagos',
        },
      }),
      expect.anything(),
    );
  });

  it('rate limit trips — 429, audit, electoral alarm', async () => {
    const o = svc();
    setupRestricable(o);
    o.prisma.sheriffAction.count.mockResolvedValue(25);
    await expect(o.s.act('sheriff-1', 'case-1', { kind: 'NOTE' }))
      .rejects.toMatchObject({ status: 429 });
    expect(o.prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'governance.rate_limit_exceeded' }),
    }));
    expect(o.mod.takeAction).not.toHaveBeenCalled();
  });
});

describe('SheriffService — appeal independence (PROMPT 15)', () => {
  it('an open appeal against this officer pauses enforcement on the appellant', async () => {
    const o = svc();
    o.gov.activeCommissions.mockResolvedValue([commission()]);
    o.prisma.moderationCase.findUnique.mockResolvedValue(modCase({ targetType: 'USER', targetId: 'u-target' }));
    o.jur.routeCase.mockResolvedValue(routed());
    o.prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
    o.prisma.userProfile.findUnique.mockResolvedValue({ residencyLevel: 'RESIDENT' });
    // The appellant filed against an action this sheriff took.
    o.prisma.appeal.findFirst.mockResolvedValue({ id: 'ap-1' });
    await expect(o.s.act('sheriff-1', 'case-1', { kind: 'WARNING' }))
      .rejects.toThrow(/appeal under independent review/);
    expect(o.mod.takeAction).not.toHaveBeenCalled();
    expect(o.prisma.appeal.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'u-target', status: 'OPEN' }),
    }));
  });

  it('appeals against OTHER officers do not pause enforcement', async () => {
    const o = svc();
    o.gov.activeCommissions.mockResolvedValue([commission()]);
    o.prisma.moderationCase.findUnique.mockResolvedValue(modCase({ targetType: 'USER', targetId: 'u-target' }));
    o.jur.routeCase.mockResolvedValue(routed());
    o.prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
    o.prisma.userProfile.findUnique.mockResolvedValue({ residencyLevel: 'RESIDENT' });
    o.prisma.sheriffAction.create.mockResolvedValue({ id: 'sa-1' });
    // No open appeal names this officer → the act proceeds.
    const out = await o.s.act('sheriff-1', 'case-1', { kind: 'NOTE', reason: 'context' });
    expect(o.mod.takeAction).toHaveBeenCalled();
    expect(out.sheriffAction).toEqual({ id: 'sa-1' });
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
    const { s, prisma, mod } = svc();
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
    expect(prisma.communityRestriction.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { caseId: 'case-1', revokedAt: null },
    }));
    expect(prisma.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'governance.action_reversed',
        payload: expect.objectContaining({ audience: 'users', userIds: ['sheriff-1'] }),
      }),
    }));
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
      { caseId: 'case-1', actionId: 'a1', createdAt: new Date('2027-01-01T10:00:00Z'), reversedAt: null, action: { kind: 'NOTE' } },
      { caseId: 'case-1', actionId: 'a2', createdAt: new Date('2027-01-01T12:00:00Z'), reversedAt: null, action: { kind: 'CONTENT_REMOVAL' } },
      { caseId: 'case-2', actionId: 'a3', createdAt: new Date('2027-01-02T10:00:00Z'), reversedAt: new Date(), action: { kind: 'CONTENT_REMOVAL' } },
    ]);
    prisma.moderationCase.findMany.mockResolvedValue([
      { id: 'case-1', createdAt: new Date('2027-01-01T08:00:00Z'), resolvedAt: new Date('2027-01-01T14:00:00Z') },
      { id: 'case-2', createdAt: new Date('2027-01-02T06:00:00Z'), resolvedAt: null },
    ]);
    prisma.appeal.findMany.mockResolvedValue([
      { status: 'OVERTURNED' }, { status: 'UPHELD' }, { status: 'OPEN' },
    ]);
    const out = await s.accountability('comm-1');
    expect(out.totalActions).toBe(3);
    expect(out.reversedActions).toBe(1);
    expect(out.reversalRate).toBeCloseTo(1 / 3);
    expect(out.byKind.CONTENT_REMOVAL).toBe(2);
    // P17 aggregates — resolution + oversight metrics.
    expect(out.casesHandled).toBe(2);
    expect(out.casesResolved).toBe(1);
    // case-1: first action 10:00 − created 08:00 = 2h; case-2: 10:00 − 06:00 = 4h → 3h avg
    expect(out.avgResponseHours).toBe(3);
    expect(out.appealsFiled).toBe(3);
    expect(out.appealsUpheld).toBe(1);
    expect(out.decisionsOverturned).toBe(1);
  });
});

describe('SheriffService — command dashboard (PROMPT 12)', () => {
  it('overview 403s without an active commission (expired/suspended/revoked)', async () => {
    const { s, gov } = svc();
    gov.activeCommissions.mockResolvedValue([]);
    await expect(s.overview('u1')).rejects.toThrow(ForbiddenException);
    await expect(s.appeals('u1')).rejects.toThrow(ForbiddenException);
    await expect(s.announcements('u1')).rejects.toThrow(ForbiddenException);
  });

  it('overview counts only covered cases across status buckets', async () => {
    const { s, prisma, gov, jur } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    prisma.moderationCase.findMany.mockResolvedValue([
      { id: 'c-open', status: 'OPEN' },
      { id: 'c-tri', status: 'TRIAGED' },
      { id: 'c-res', status: 'RESOLVED' },
      { id: 'c-out', status: 'OPEN' },
    ]);
    jur.routeCase
      .mockResolvedValueOnce(routed())                                    // covered OPEN
      .mockResolvedValueOnce(routed())                                    // covered TRIAGED
      .mockResolvedValueOnce(routed())                                    // covered RESOLVED
      .mockResolvedValueOnce(routed({ primary: commission({ id: 'other', userId: 'x' }) })); // not mine
    prisma.appeal.count.mockResolvedValue(2);
    const out = await s.overview('sheriff-1');
    expect(out.cases).toMatchObject({ pending: 1, active: 1, resolved: 1, scanned: 4 });
    expect(out.outstandingAppeals).toBe(2);
    expect(out.commissions[0].commissionRef).toBeDefined();
  });

  it('caseDetail refuses an uncovered jurisdiction, never leaks the case', async () => {
    const { s, prisma, gov, jur } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    prisma.moderationCase.findUnique.mockResolvedValue({ ...modCase(), reporter: null, actions: [] });
    jur.routeCase.mockResolvedValue(routed({ primary: commission({ id: 'other', userId: 'x' }) }));
    await expect(s.caseDetail('sheriff-1', 'case-1')).rejects.toThrow(ForbiddenException);
  });

  it('caseDetail returns preview, policy trail, and appeal status (bodies withheld)', async () => {
    const { s, prisma, gov, jur } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    prisma.moderationCase.findUnique.mockResolvedValue({
      ...modCase(), reporter: { handle: 'filer-1' },
      actions: [{
        id: 'act-1', kind: 'WARNING', reason: 'first notice', expiresAt: null,
        policyKeys: ['sheriff.jurisdiction_bound'], createdAt: new Date(),
        moderator: { handle: 'sheriff-1', role: 'USER' },
        sheriffAction: { commissionId: 'comm-1', reversedAt: null },
      }],
    });
    jur.routeCase.mockResolvedValue(routed());
    prisma.intelReport.findUnique.mockResolvedValue({
      publicRef: 'IR-9', title: 'Market fraud', description: 'fake stalls'.repeat(50),
      createdAt: new Date(), author: { handle: 'author-1' },
    });
    prisma.appeal.findMany.mockResolvedValue([
      { id: 'ap-1', actionId: 'act-1', status: 'OPEN', decisionNote: null, decidedAt: null, createdAt: new Date() },
    ]);
    const out = await s.caseDetail('sheriff-1', 'case-1');
    expect(out.commission.id).toBe('comm-1');
    expect(out.target).toMatchObject({ kind: 'REPORT', publicRef: 'IR-9', authorHandle: 'author-1' });
    expect(out.actions[0].policyKeys).toContain('sheriff.jurisdiction_bound');
    expect(out.appeals[0].status).toBe('OPEN');
    expect((out.appeals[0] as Record<string, unknown>).body).toBeUndefined(); // confidential
  });

  it('appeals are scoped to covered cases only', async () => {
    const { s, prisma, gov, jur } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    prisma.appeal.findMany.mockResolvedValue([
      { id: 'ap-1', status: 'OPEN', createdAt: new Date(), decidedAt: null, decisionNote: null,
        action: { caseId: 'case-1', kind: 'WARNING' } },
      { id: 'ap-2', status: 'OPEN', createdAt: new Date(), decidedAt: null, decisionNote: null,
        action: { caseId: 'case-2', kind: 'ACCOUNT_RESTRICTION' } },
    ]);
    jur.routeCase
      .mockResolvedValueOnce(routed())
      .mockResolvedValueOnce(routed({ primary: commission({ id: 'other', userId: 'x' }) }));
    const out = await s.appeals('sheriff-1');
    expect(out.items).toHaveLength(1);
    expect(out.items[0].caseId).toBe('case-1');
    expect((out.items[0] as Record<string, unknown>).body).toBeUndefined();
  });

  it('announce writes to the commission node labelled community_sheriff + audits', async () => {
    const { s, prisma, gov } = svc();
    const comm = commission({ level: 'LOCALITY' });
    gov.activeCommissions.mockResolvedValue([comm]);
    prisma.communityAnnouncement.create.mockImplementation((args: { data: Record<string, unknown> }) =>
      Promise.resolve({ id: 'ann-1', createdAt: new Date(), expiresAt: null, ...args.data }));
    const out = await s.announce('sheriff-1', { body: 'Market-day safety sweep on Saturday — keep stalls clear.' });
    const data = prisma.communityAnnouncement.create.mock.calls[0][0].data;
    expect(data.level).toBe('LOCALITY');
    expect(data.localityId).toBe('lagos');
    expect(data.authorId).toBe('sheriff-1');
    expect(out.announcement.issuedBy).toBe('community_sheriff');
    expect(out.announcement.commission.caretaker).toBe(false);
    expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('governance.announcement_posted');
  });

  it('announce refuses thin bodies and ambiguous multi-commission posts', async () => {
    const { s, gov } = svc();
    gov.activeCommissions.mockResolvedValue([commission()]);
    await expect(s.announce('sheriff-1', { body: 'hi' })).rejects.toThrow(/10 characters/);
    gov.activeCommissions.mockResolvedValue([
      commission(), commission({ id: 'comm-2', level: 'ADMIN_AREA' }),
    ]);
    await expect(s.announce('sheriff-1', { body: 'long enough body here' }))
      .rejects.toThrow(/multiple commissions/);
  });
});

describe('SheriffService — record', () => {
  it('returns the member’s commissions with geo names resolved', async () => {
    const { s, prisma } = svc();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', handle: 'larryt', profile: null });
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

  it('derives the badge from the live record — elected, caretaker, none', async () => {
    const { s, prisma } = svc();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', handle: 'larryt', profile: null });
    const live = (caretaker: boolean, status = 'ACTIVE') => ({
      id: 'c1', level: 'COUNTRY', status, isCaretaker: caretaker,
      termStartAt: new Date(), termEndsAt: new Date(Date.now() + 864e5),
      country: null, adminArea: null, locality: null, election: null,
    });
    prisma.sheriffCommission.findMany.mockResolvedValue([live(false)]);
    expect((await s.record('u1')).badge).toBe('ELECTED');
    prisma.sheriffCommission.findMany.mockResolvedValue([live(true)]);
    expect((await s.record('u1')).badge).toBe('CARETAKER');
    // Expired/revoked — the badge disappears automatically.
    prisma.sheriffCommission.findMany.mockResolvedValue([
      live(false, 'REVOKED'), { ...live(true), termEndsAt: new Date(Date.now() - 1000) },
    ]);
    const out = await s.record('u1');
    expect(out.badge).toBeNull();
    expect(out.commissions.every((c) => c.badge === null)).toBe(true);
  });

  it('attaches the winning candidacy statement and live announcements', async () => {
    const { s, prisma } = svc();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', handle: 'larryt', profile: null });
    prisma.sheriffCommission.findMany.mockResolvedValue([
      {
        id: 'comm-1', level: 'COUNTRY', status: 'ACTIVE', isCaretaker: false,
        termStartAt: new Date(), termEndsAt: new Date(Date.now() + 864e5),
        country: null, adminArea: null, locality: null,
        election: { id: 'e1', name: 'NG Sheriff', certifiedAt: new Date(), votingOpenAt: new Date() },
      },
    ]);
    prisma.electionCandidacy.findMany.mockResolvedValue([
      { electionId: 'e1', statement: 'I will moderate fairly.' },
    ]);
    prisma.communityAnnouncement.findMany.mockResolvedValue([
      { id: 'n1', commissionId: 'comm-1', body: 'Curfew update', createdAt: new Date(), expiresAt: null, level: 'COUNTRY' },
    ]);
    const out = await s.record('u1');
    expect(out.commissions[0].statement).toBe('I will moderate fairly.');
    expect(out.commissions[0].announcements).toHaveLength(1);
  });
});
