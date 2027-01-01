import type { SheriffCommission } from '@prisma/client';
import { GovernanceService } from './governance.service';
import { JurisdictionService } from './jurisdiction.service';

const NOW = Date.now();
const DAY = 864e5;

const makePrisma = () => ({
  intelReport: { findUnique: jest.fn().mockResolvedValue(null) },
  comment: { findUnique: jest.fn().mockResolvedValue(null) },
  incident: { findUnique: jest.fn().mockResolvedValue(null) },
  userProfile: { findUnique: jest.fn().mockResolvedValue(null) },
  landmark: { findUnique: jest.fn().mockResolvedValue(null) },
  administrativeArea: {
    findMany: jest.fn().mockResolvedValue([]),
    findUnique: jest.fn().mockResolvedValue(null),
  },
  sheriffCommission: { findMany: jest.fn().mockResolvedValue([]) },
  moderationCase: { findUnique: jest.fn().mockResolvedValue(null) },
});

const svc = (prisma: unknown) => {
  const p = prisma as never;
  return new JurisdictionService(p, new GovernanceService(p));
};

const commission = (over: Partial<SheriffCommission> = {}): SheriffCommission => ({
  id: 'c1', userId: 'u-sheriff', electionId: null,
  level: 'LOCALITY', countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos',
  status: 'ACTIVE',
  termStartAt: new Date(NOW - DAY), termEndsAt: new Date(NOW + 30 * DAY),
  appointedById: 'a1', revokedById: null, revokedAt: null, revokeReason: null,
  suspendedById: null, suspendedAt: null, suspendReason: null,
  resignedAt: null, resignReason: null, isCaretaker: false,
  commissionRef: null, certificationRef: null,
  caretakerJustification: null, followUpElectionId: null,
  createdAt: new Date(NOW - DAY),
  ...over,
});

describe('JurisdictionService — resolution', () => {
  describe('reports', () => {
    it('reads the stored geo columns verbatim — no client hints exist', async () => {
      const prisma = makePrisma();
      prisma.intelReport.findUnique.mockResolvedValue({
        countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos', landmarkId: null,
      });
      const chain = await svc(prisma).resolveReport('r1');
      expect(chain).toEqual({
        countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos', landmarkId: null,
      });
    });

    it('folds a landmark-only report into its locality', async () => {
      const prisma = makePrisma();
      prisma.intelReport.findUnique.mockResolvedValue({
        countryId: 'ng', adminAreaId: null, localityId: null, landmarkId: 'lm1',
      });
      prisma.landmark.findUnique.mockResolvedValue({
        locality: { id: 'lagos', adminAreaId: 'lagos-state', countryId: 'ng' },
        adminArea: null,
      });
      const chain = await svc(prisma).resolveReport('r1');
      expect(chain?.localityId).toBe('lagos');
      expect(chain?.adminAreaId).toBe('lagos-state');
    });

    it('falls back to the landmark’s bare area when it has no locality', async () => {
      const prisma = makePrisma();
      prisma.intelReport.findUnique.mockResolvedValue({
        countryId: 'ng', adminAreaId: null, localityId: null, landmarkId: 'lm1',
      });
      prisma.landmark.findUnique.mockResolvedValue({
        locality: null,
        adminArea: { id: 'lagos-state', countryId: 'ng' },
      });
      const chain = await svc(prisma).resolveReport('r1');
      expect(chain).toMatchObject({ adminAreaId: 'lagos-state', localityId: null });
    });
  });

  describe('comments', () => {
    it('resolves through the parent report', async () => {
      const prisma = makePrisma();
      prisma.comment.findUnique.mockResolvedValue({ reportId: 'r1' });
      prisma.intelReport.findUnique.mockResolvedValue({
        countryId: 'ke', adminAreaId: 'nairobi', localityId: null, landmarkId: null,
      });
      const chain = await svc(prisma).resolveComment('cm1');
      expect(chain?.countryId).toBe('ke');
      expect(prisma.intelReport.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'r1' } }));
    });

    it('returns null for orphaned comments', async () => {
      const prisma = makePrisma();
      prisma.comment.findUnique.mockResolvedValue({ reportId: null });
      expect(await svc(prisma).resolveComment('cm1')).toBeNull();
    });
  });

  describe('incidents', () => {
    it('caps at ADMIN_AREA — precise pin locations are never selected', async () => {
      const prisma = makePrisma();
      prisma.incident.findUnique.mockResolvedValue({ countryId: 'ng', adminAreaId: 'lagos-state' });
      const chain = await svc(prisma).resolveIncident('i1');
      expect(chain).toEqual({
        countryId: 'ng', adminAreaId: 'lagos-state', localityId: null, landmarkId: null,
      });
      const select = prisma.incident.findUnique.mock.calls[0][0].select;
      expect(select).not.toHaveProperty('location');
      expect(select).not.toHaveProperty('locations');
    });
  });

  describe('users', () => {
    it('resolves homeLocality → area → country', async () => {
      const prisma = makePrisma();
      prisma.userProfile.findUnique.mockResolvedValue({
        countryId: 'ng',
        homeLocality: { id: 'lagos', adminAreaId: 'lagos-state', countryId: 'ng' },
      });
      const chain = await svc(prisma).resolveUser('u1');
      expect(chain).toEqual({ countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos', landmarkId: null });
    });

    it('verified-country fallback: declared country with no locality → COUNTRY node only', async () => {
      const prisma = makePrisma();
      prisma.userProfile.findUnique.mockResolvedValue({ countryId: 'ng', homeLocality: null });
      const chain = await svc(prisma).resolveUser('u1');
      expect(chain).toEqual({ countryId: 'ng', adminAreaId: null, localityId: null, landmarkId: null });
    });

    it('missing data: no profile → null; no country → null', async () => {
      const prisma = makePrisma();
      expect(await svc(prisma).resolveUser('u1')).toBeNull();
      prisma.userProfile.findUnique.mockResolvedValue({ countryId: null, homeLocality: null });
      expect(await svc(prisma).resolveUser('u1')).toBeNull();
    });
  });

  describe('snapshot — audit-grade resolution', () => {
    it('returns the chain + smallest node + resolution path', async () => {
      const prisma = makePrisma();
      prisma.intelReport.findUnique.mockResolvedValue({
        countryId: 'ng', adminAreaId: 'lagos-state', localityId: null, landmarkId: null,
      });
      const snap = await svc(prisma).snapshot('REPORT', 'r1');
      expect(snap.resolvedVia).toBe('stored');
      expect(snap.node).toEqual({ countryId: 'ng', adminAreaId: 'lagos-state', localityId: null });
      expect(snap.missing).toEqual(['locality']);
      expect(snap.resolvedAt).toBeInstanceOf(Date);
    });

    it('marks unresolved targets fail-closed with every link missing', async () => {
      const snap = await svc(makePrisma()).snapshot('REPORT', 'ghost');
      expect(snap.node).toBeNull();
      expect(snap.resolvedVia).toBe('unresolved');
      expect(snap.missing).toEqual(['country', 'adminArea', 'locality']);
    });

    it('comments report resolvedVia=parent_report', async () => {
      const prisma = makePrisma();
      prisma.comment.findUnique.mockResolvedValue({ reportId: 'r1' });
      prisma.intelReport.findUnique.mockResolvedValue({
        countryId: 'ke', adminAreaId: null, localityId: null, landmarkId: null,
      });
      const snap = await svc(prisma).snapshot('COMMENT', 'cm1');
      expect(snap.resolvedVia).toBe('parent_report');
    });
  });
});

describe('JurisdictionService — commission applicability + overlap', () => {
  it('orders applicable commissions smallest-first: locality < area < country', async () => {
    const prisma = makePrisma();
    prisma.sheriffCommission.findMany.mockResolvedValue([
      commission({ id: 'c-country', level: 'COUNTRY', adminAreaId: null, localityId: null }),
      commission({ id: 'c-area', level: 'ADMIN_AREA', localityId: null }),
      commission({ id: 'c-local', level: 'LOCALITY' }),
    ]);
    prisma.administrativeArea.findUnique.mockResolvedValue({ parentId: null });
    const got = await svc(prisma).applicableCommissions({
      countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos', landmarkId: null,
    });
    expect(got.map((a) => a.commission.id)).toEqual(['c-local', 'c-area', 'c-country']);
  });

  it('area commissions apply to descendant-area targets via the ancestor walk', async () => {
    const prisma = makePrisma();
    // ikeja-east's parent is lagos-state
    prisma.administrativeArea.findUnique
      .mockResolvedValueOnce({ parentId: 'lagos-state' })
      .mockResolvedValueOnce({ parentId: null });
    prisma.sheriffCommission.findMany.mockResolvedValue([
      commission({ id: 'c-area', level: 'ADMIN_AREA', adminAreaId: 'lagos-state', localityId: null }),
    ]);
    const got = await svc(prisma).applicableCommissions({
      countryId: 'ng', adminAreaId: 'ikeja-east', localityId: 'ikeja-east-loc', landmarkId: null,
    });
    expect(got.map((a) => a.commission.id)).toEqual(['c-area']);
    expect(got[0].match).toBe('ancestor');
  });

  it('sibling-area commissions never apply — no sideways reach', async () => {
    const prisma = makePrisma();
    prisma.administrativeArea.findUnique.mockResolvedValue({ parentId: 'lagos-state' });
    prisma.sheriffCommission.findMany.mockResolvedValue([
      commission({ id: 'c-other', level: 'ADMIN_AREA', adminAreaId: 'abuja-fct', localityId: null }),
      commission({ id: 'c-loc', level: 'LOCALITY', localityId: 'elsewhere' }),
    ]);
    const got = await svc(prisma).applicableCommissions({
      countryId: 'ng', adminAreaId: 'ikeja-east', localityId: 'lagos', landmarkId: null,
    });
    expect(got).toHaveLength(0);
  });

  it('inactive/out-of-window commissions are never applicable', async () => {
    const prisma = makePrisma();
    prisma.administrativeArea.findUnique.mockResolvedValue({ parentId: null });
    prisma.sheriffCommission.findMany.mockResolvedValue([
      commission({ id: 'c-susp', status: 'SUSPENDED' }),
      commission({ id: 'c-old', termEndsAt: new Date(NOW - DAY) }),
      commission({ id: 'c-future', termStartAt: new Date(NOW + DAY) }),
    ]);
    const got = await svc(prisma).applicableCommissions({
      countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos', landmarkId: null,
    });
    expect(got).toHaveLength(0);
  });

  it('detects overlapping assignments on nested nodes', async () => {
    const prisma = makePrisma();
    prisma.sheriffCommission.findMany.mockResolvedValue([
      commission({ id: 'c-local', level: 'LOCALITY' }),
      commission({ id: 'c-area', level: 'ADMIN_AREA', localityId: null }),
      commission({ id: 'c-far', level: 'ADMIN_AREA', adminAreaId: 'abuja-fct', localityId: null }),
    ]);
    prisma.administrativeArea.findMany.mockResolvedValue([]); // no descendants
    prisma.administrativeArea.findUnique.mockResolvedValue({ parentId: null });
    const overlaps = await svc(prisma).overlappingCommissions({
      level: 'ADMIN_AREA', countryId: 'ng', adminAreaId: 'lagos-state', localityId: null,
    });
    const ids = overlaps.map((o) => o.id);
    expect(ids).toContain('c-local'); // inside the area node
    expect(ids).toContain('c-area');  // same node
    expect(ids).not.toContain('c-far'); // sibling subtree
  });
});

describe('JurisdictionService — case routing', () => {
  it('routes to the smallest-jurisdiction commission + lists escalations', async () => {
    const prisma = makePrisma();
    prisma.moderationCase.findUnique.mockResolvedValue({ targetType: 'REPORT', targetId: 'r1' });
    prisma.intelReport.findUnique.mockResolvedValue({
      countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos', landmarkId: null,
    });
    prisma.administrativeArea.findUnique.mockResolvedValue({ parentId: null });
    prisma.sheriffCommission.findMany.mockResolvedValue([
      commission({ id: 'c-country', level: 'COUNTRY', adminAreaId: null, localityId: null }),
      commission({ id: 'c-local', level: 'LOCALITY' }),
    ]);
    const r = await svc(prisma).routeCase('case-1');
    expect(r.unrouted).toBe(false);
    expect(r.primary?.id).toBe('c-local');
    expect(r.escalations.map((e) => e.id)).toEqual(['c-country']);
  });

  it('cross-jurisdiction cases come back unrouted with the snapshot attached', async () => {
    const prisma = makePrisma();
    prisma.moderationCase.findUnique.mockResolvedValue({ targetType: 'REPORT', targetId: 'r1' });
    prisma.intelReport.findUnique.mockResolvedValue({
      countryId: 'gh', adminAreaId: 'accra', localityId: null, landmarkId: null,
    });
    const r = await svc(prisma).routeCase('case-1');
    expect(r.unrouted).toBe(true);
    expect(r.primary).toBeNull();
    expect(r.snapshot.chain.countryId).toBe('gh');
  });
});
