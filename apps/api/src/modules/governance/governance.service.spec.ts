import { ForbiddenException } from '@nestjs/common';
import type { SheriffCommission } from '@prisma/client';
import { GovernanceService, type SheriffTarget } from './governance.service';

const NOW = Date.now();
const DAY = 864e5;

const commission = (over: Partial<SheriffCommission> = {}): SheriffCommission => ({
  id: 'c1', userId: 'sheriff-1', electionId: null,
  level: 'ADMIN_AREA', countryId: 'ng', adminAreaId: 'lagos-state', localityId: null,
  status: 'ACTIVE',
  termStartAt: new Date(NOW - DAY), termEndsAt: new Date(NOW + 30 * DAY),
  appointedById: 'admin-1', revokedById: null, revokedAt: null, revokeReason: null,
  suspendedById: null, suspendedAt: null, suspendReason: null,
  resignedAt: null, resignReason: null, isCaretaker: false,
  commissionRef: null, certificationRef: null,
  caretakerJustification: null, followUpElectionId: null,
  createdAt: new Date(NOW - DAY),
  ...over,
});

const target = (over: Partial<SheriffTarget> = {}): SheriffTarget => ({
  userId: 'u2',
  role: 'USER',
  residencyLevel: 'RESIDENT',
  jurisdiction: { countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos' },
  ...over,
});

describe('GovernanceService — sheriff foundation', () => {
  const makePrisma = () => ({
    sheriffCommission: { findMany: jest.fn().mockResolvedValue([]) },
    userProfile: { findUnique: jest.fn().mockResolvedValue(null) },
    moderationCase: { findUnique: jest.fn().mockResolvedValue(null) },
    intelReport: { findUnique: jest.fn().mockResolvedValue(null) },
    administrativeArea: { findMany: jest.fn().mockResolvedValue([]) },
    governancePolicy: {
      findMany: jest.fn().mockImplementation((args: { where: { key: { in: string[] } } }) =>
        Promise.resolve(args.where.key.in.map((key) => ({ key, status: 'ACTIVE' }))),
      ),
    },
  });
  const svc = (prisma: unknown) => new GovernanceService(prisma as never);

  describe('activeCommissions', () => {
    it('filters to ACTIVE commissions inside their term window', async () => {
      const prisma = makePrisma();
      await svc(prisma).activeCommissions('u1');
      const where = prisma.sheriffCommission.findMany.mock.calls[0][0].where;
      expect(where.userId).toBe('u1');
      expect(where.status).toBe('ACTIVE');
      expect(where.termStartAt.lte).toBeInstanceOf(Date);
      expect(where.termEndsAt.gt).toBeInstanceOf(Date);
    });
  });

  describe('commissionCovers', () => {
    it('COUNTRY commission covers any geo in the country', () => {
      const s = svc(makePrisma());
      const c = commission({ level: 'COUNTRY' });
      expect(s.commissionCovers(c, { countryId: 'ng', adminAreaId: 'x', localityId: 'y' })).toBe(true);
      expect(s.commissionCovers(c, { countryId: 'gh', adminAreaId: null, localityId: null })).toBe(false);
    });

    it('ADMIN_AREA commission covers only its own area', () => {
      const s = svc(makePrisma());
      const c = commission({ level: 'ADMIN_AREA', adminAreaId: 'lagos-state' });
      expect(s.commissionCovers(c, { countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos' })).toBe(true);
      expect(s.commissionCovers(c, { countryId: 'ng', adminAreaId: 'abuja-fct', localityId: null })).toBe(false);
      expect(s.commissionCovers(c, { countryId: 'ng', adminAreaId: null, localityId: null })).toBe(false);
    });

    it('LOCALITY commission covers only its own locality', () => {
      const s = svc(makePrisma());
      const c = commission({ level: 'LOCALITY', localityId: 'lagos', adminAreaId: 'lagos-state' });
      expect(s.commissionCovers(c, { countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos' })).toBe(true);
      expect(s.commissionCovers(c, { countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'ikeja' })).toBe(false);
    });
  });

  describe('assertSheriffTarget — authority boundary invariants', () => {
    const s = svc(makePrisma());
    const c = commission();

    it('allows a plain in-jurisdiction user', () => {
      expect(() => s.assertSheriffTarget(c, target())).not.toThrow();
    });

    it('rejects self-moderation', () => {
      expect(() => s.assertSheriffTarget(c, target({ userId: 'sheriff-1' }))).toThrow(ForbiddenException);
    });

    it.each([
      'MODERATOR', 'PLATFORM_ADMIN', 'SUPER_ADMIN', 'ELECTORAL_ADMIN',
      'ANALYST', 'SUPPORT_AGENT', 'VERIFICATION_REVIEWER', 'GEO_ADMIN', 'TRUST_SAFETY_LEAD',
    ] as const)('rejects staff role %s', (role) => {
      expect(() => s.assertSheriffTarget(c, target({ role }))).toThrow(ForbiddenException);
    });

    it('rejects accredited diplomats', () => {
      expect(() => s.assertSheriffTarget(c, target({ residencyLevel: 'DIPLOMAT' }))).toThrow(ForbiddenException);
    });

    it('rejects out-of-jurisdiction targets', () => {
      expect(() =>
        s.assertSheriffTarget(c, target({ jurisdiction: { countryId: 'ng', adminAreaId: 'abuja-fct', localityId: null } })),
      ).toThrow(ForbiddenException);
      expect(() => s.assertSheriffTarget(c, target({ jurisdiction: null }))).toThrow(ForbiddenException);
    });
  });

  describe('nodeCovers — descendant-aware containment', () => {
    it('ADMIN_AREA covers descendant areas via the parentId walk', async () => {
      const prisma = makePrisma();
      // lagos-state → [ikeja-div], ikeja-div → [ikeja-east]
      prisma.administrativeArea.findMany
        .mockResolvedValueOnce([{ id: 'ikeja-div' }])
        .mockResolvedValueOnce([{ id: 'ikeja-east' }])
        .mockResolvedValue([]);
      const s = svc(prisma);
      const c = commission({ level: 'ADMIN_AREA', adminAreaId: 'lagos-state' });
      expect(await s.nodeCovers(c, { countryId: 'ng', adminAreaId: 'ikeja-east', localityId: 'x' })).toBe(true);
      expect(await s.nodeCovers(c, { countryId: 'ng', adminAreaId: 'abuja-fct', localityId: null })).toBe(false);
    });

    it('skips the walk entirely when the target area is the node itself', async () => {
      const prisma = makePrisma();
      const s = svc(prisma);
      const c = commission({ level: 'ADMIN_AREA', adminAreaId: 'lagos-state' });
      expect(await s.nodeCovers(c, { countryId: 'ng', adminAreaId: 'lagos-state', localityId: null })).toBe(true);
      expect(prisma.administrativeArea.findMany).not.toHaveBeenCalled();
    });

    it('LOCALITY still requires an exact locality match', async () => {
      const prisma = makePrisma();
      const s = svc(prisma);
      const c = commission({ level: 'LOCALITY', localityId: 'lagos' });
      expect(await s.nodeCovers(c, { countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos' })).toBe(true);
      expect(await s.nodeCovers(c, { countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'ikeja' })).toBe(false);
    });

    it('unresolved targets (no adminAreaId) fail closed', async () => {
      const prisma = makePrisma();
      const s = svc(prisma);
      const c = commission({ level: 'ADMIN_AREA', adminAreaId: 'lagos-state' });
      expect(await s.nodeCovers(c, { countryId: 'ng', adminAreaId: null, localityId: null })).toBe(false);
    });
  });

  describe('assertSheriffTargetable — the full authority pipeline', () => {
    it('passes a plain in-jurisdiction user with policies in force', async () => {
      await expect(svc(makePrisma()).assertSheriffTargetable(commission(), target())).resolves.toBeUndefined();
    });

    it.each(['SUSPENDED', 'REVOKED', 'EXPIRED', 'RESIGNED'] as const)(
      'rejects a %s commission — status beats the term window',
      async (status) => {
        await expect(
          svc(makePrisma()).assertSheriffTargetable(commission({ status }), target()),
        ).rejects.toThrow(ForbiddenException);
      },
    );

    it('rejects an ACTIVE commission outside its term window', async () => {
      await expect(
        svc(makePrisma()).assertSheriffTargetable(
          commission({ termEndsAt: new Date(NOW - 1) }), target(),
        ),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        svc(makePrisma()).assertSheriffTargetable(
          commission({ termStartAt: new Date(NOW + DAY) }), target(),
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('fails closed when a required charter policy is missing or retired', async () => {
      const prisma = makePrisma();
      prisma.governancePolicy.findMany.mockResolvedValue([
        { key: 'sheriff.active_commission_only', status: 'ACTIVE' },
        { key: 'sheriff.jurisdiction_bound', status: 'RETIRED' },
      ]);
      await expect(
        svc(prisma).assertSheriffTargetable(commission(), target()),
      ).rejects.toThrow(/provisions not in force/);
    });

    it('rejects a target holding an active commission — sheriffs can’t try sheriffs', async () => {
      const prisma = makePrisma();
      prisma.sheriffCommission.findMany.mockResolvedValue([{ id: 'c-target' }]);
      await expect(
        svc(prisma).assertSheriffTargetable(commission(), target()),
      ).rejects.toThrow(/active sheriff/);
    });

    it('rejects a case the sheriff filed — conflict of interest', async () => {
      const prisma = makePrisma();
      prisma.moderationCase.findUnique.mockResolvedValue({ reporterId: 'sheriff-1' });
      await expect(
        svc(prisma).assertSheriffTargetable(commission(), target(), { caseId: 'case-1' }),
      ).rejects.toThrow(/[Cc]onflict of interest/);
    });

    it('allows a case filed by someone else', async () => {
      const prisma = makePrisma();
      prisma.moderationCase.findUnique.mockResolvedValue({ reporterId: 'u9' });
      await expect(
        svc(prisma).assertSheriffTargetable(commission(), target(), { caseId: 'case-1' }),
      ).resolves.toBeUndefined();
    });
  });

  describe('permissionsFor — catalog resolution', () => {
    it('a commissioned USER gains sheriff.moderate; without one they don’t', () => {
      const s = svc(makePrisma());
      expect(s.permissionsFor('USER', 0).has('sheriff.moderate')).toBe(false);
      expect(s.permissionsFor('USER', 1).has('sheriff.moderate')).toBe(true);
    });
  });

  describe('resolveUserJurisdiction', () => {
    it('builds the chain from the profile’s home locality', async () => {
      const prisma = makePrisma();
      prisma.userProfile.findUnique.mockResolvedValue({
        countryId: 'ng',
        homeLocality: { id: 'lagos', adminAreaId: 'lagos-state' },
      });
      const geo = await svc(prisma).resolveUserJurisdiction('u1');
      expect(geo).toEqual({ countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos' });
    });

    it('returns null when the user has no country', async () => {
      const prisma = makePrisma();
      prisma.userProfile.findUnique.mockResolvedValue({ countryId: null, homeLocality: null });
      expect(await svc(prisma).resolveUserJurisdiction('u1')).toBeNull();
    });
  });

  describe('resolveCaseJurisdiction', () => {
    it('reads report geo columns for REPORT targets', async () => {
      const prisma = makePrisma();
      prisma.moderationCase.findUnique.mockResolvedValue({ targetType: 'REPORT', targetId: 'r1' });
      prisma.intelReport.findUnique.mockResolvedValue({ countryId: 'ng', adminAreaId: 'lagos-state', localityId: null });
      const geo = await svc(prisma).resolveCaseJurisdiction('case-1');
      expect(geo).toEqual({ countryId: 'ng', adminAreaId: 'lagos-state', localityId: null });
    });

    it('falls back to the user profile for USER targets', async () => {
      const prisma = makePrisma();
      prisma.moderationCase.findUnique.mockResolvedValue({ targetType: 'USER', targetId: 'u9' });
      prisma.userProfile.findUnique.mockResolvedValue({
        countryId: 'ng', homeLocality: { id: 'lagos', adminAreaId: 'lagos-state' },
      });
      const geo = await svc(prisma).resolveCaseJurisdiction('case-1');
      expect(geo?.localityId).toBe('lagos');
    });

    it('returns null for unsupported target types', async () => {
      const prisma = makePrisma();
      prisma.moderationCase.findUnique.mockResolvedValue({ targetType: 'COMMENT', targetId: 'cm1' });
      expect(await svc(prisma).resolveCaseJurisdiction('case-1')).toBeNull();
    });
  });
});

describe('GovernanceService — assertNoConflict (PROMPT 13)', () => {
  const makePrisma = () => ({
    moderationCase: { findUnique: jest.fn() },
  });
  const svc = (prisma: unknown) => new GovernanceService(prisma as never);

  it('a sheriff’s own REPORT case is a conflict; their OBSERVATION case is not', async () => {
    const prisma = makePrisma();
    prisma.moderationCase.findUnique.mockResolvedValue({ reporterId: 'sheriff-1', source: 'REPORT' });
    await expect(svc(prisma).assertNoConflict(commission(), 'case-1')).rejects.toThrow(/Conflict of interest/);
    prisma.moderationCase.findUnique.mockResolvedValue({ reporterId: 'sheriff-1', source: 'OBSERVATION' });
    await expect(svc(prisma).assertNoConflict(commission(), 'case-1')).resolves.toBeUndefined();
    prisma.moderationCase.findUnique.mockResolvedValue({ reporterId: 'sheriff-1', source: 'DISPUTE' });
    await expect(svc(prisma).assertNoConflict(commission(), 'case-1')).resolves.toBeUndefined();
  });
});
