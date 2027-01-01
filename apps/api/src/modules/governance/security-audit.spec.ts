import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { CommunityElection } from '@prisma/client';
import { ElectionsService } from './elections.service';
import { GovernanceService } from './governance.service';
import { assertNotRestricted } from '../../common/restrictions';

/**
 * PROMPT 20 — Community Governance security & integrity audit.
 *
 * This spec is the audit's regression artifact: it pins the enforcement
 * invariants the audit enumerates that were NOT already asserted in the
 * subsystem specs. Invariants verified elsewhere (cited for the report):
 *
 *  · sheriff immunity matrix — all 9 staff roles, self, diplomats,
 *    sheriff-vs-sheriff, out-of-jurisdiction, fail-closed resolution:
 *    governance.service.spec.ts (assertSheriffTarget + pipeline suites)
 *  · commission spoofing — act()/openCase() resolve covering commissions
 *    server-side and require caller ownership: sheriff.service.spec.ts
 *    ("refuses when no OWN commission covers the case")
 *  · expired/suspended commission reuse — applicableCommissions filters
 *    ACTIVE + in-term: jurisdiction.service.spec.ts
 *    ("inactive/out-of-window commissions are never applicable")
 *  · one ballot per voter + concurrent-collapse + anonymous ballot +
 *    foreign-candidacy refusal + voter-floor + recusal/self-vote rules:
 *    elections.service.spec.ts (vote suite)
 *  · certify gates (challenge-open, drift, out-of-window ballots, quorum,
 *    second-reviewer independence): elections.service.spec.ts
 *  · cancellation tiers + override register/terminal refusal:
 *    elections.service.spec.ts + governance.policy.spec.ts
 *  · appeal independence + reversal + rate limit + caretaker ban +
 *    conflict-of-interest + oversight authority: sheriff.service.spec.ts,
 *    admin.service.spec.ts
 *  · role-set isolation (ELECTORAL_ADMIN denied non-electoral sets,
 *    USER denied all staff sets, hierarchical role grants):
 *    roles.guard.spec.ts, governance.policy.spec.ts, admin.service.spec.ts
 */

const DAY = 864e5;
const NOW = Date.now();
const admin = { id: 'admin-1', role: 'ELECTORAL_ADMIN' as const };

const election = (over: Partial<CommunityElection> = {}): CommunityElection => ({
  id: 'e1', level: 'COUNTRY', countryId: 'ng', adminAreaId: null, localityId: null,
  seats: 1, status: 'VOTING',
  nominationsOpenAt: new Date(NOW - 10 * DAY), nominationsCloseAt: new Date(NOW - 5 * DAY),
  votingOpenAt: new Date(NOW - 5 * DAY), votingCloseAt: new Date(NOW + 5 * DAY),
  createdById: 'admin-1', tallySnapshot: null,
  certifiedById: null, certifiedAt: null, certifiedReviewerId: null, resultRef: null, cancelledReason: null,
  name: null, description: null, votingMethod: 'PLURALITY', minParticipation: 0,
  tieBreak: 'EARLIEST_CANDIDACY', termDays: null, challengeWindowHours: 48,
  challengesCloseAt: null, voterRules: null, candidateRules: null,
  publishedAt: new Date(NOW - 11 * DAY), publishedById: 'admin-1',
  kind: 'REGULAR', recallPetitionId: null,
  createdAt: new Date(NOW - 20 * DAY),
  ...over,
});

const makePrisma = () => ({
  communityElection: {
    findUnique: jest.fn(), findFirst: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue(election({ status: 'SCHEDULED' })),
    update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  electionCandidacy: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
  electionBallot: { findUnique: jest.fn(), create: jest.fn(), groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
  electionParticipation: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(), groupBy: jest.fn().mockResolvedValue([]) },
  electionChallenge: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
  sheriffCommission: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
  user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  userRestriction: { findFirst: jest.fn().mockResolvedValue(null) },
  country: { findUnique: jest.fn().mockResolvedValue({ id: 'ng' }) },
  administrativeArea: { findUnique: jest.fn().mockResolvedValue({ countryId: 'ng' }) },
  locality: { findUnique: jest.fn() },
  platformConfig: { findUnique: jest.fn().mockResolvedValue(null) },
  recallPetition: { findUnique: jest.fn().mockResolvedValue(null), update: jest.fn() },
  auditLog: { create: jest.fn() },
  outboxEvent: { create: jest.fn().mockResolvedValue({}) },
  $transaction: jest.fn().mockImplementation((fn: (tx: unknown) => unknown) => fn(null)),
});

const govMock = () => ({
  resolveUserJurisdiction: jest.fn().mockResolvedValue({ countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos' }),
  nodeCovers: jest.fn().mockResolvedValue(true),
  activeCommissions: jest.fn().mockResolvedValue([]),
});

const svc = () => {
  const prisma = makePrisma();
  const s = new ElectionsService(prisma as never, govMock() as unknown as GovernanceService,
    { assertPilotCountry: jest.fn() } as never);
  return { s, prisma };
};

describe('Audit — unauthorized certification & result immutability', () => {
  it.each(['SCHEDULED', 'NOMINATIONS', 'CERTIFIED', 'CANCELLED', 'OVERRIDDEN'] as const)(
    'certify refuses a %s election — certification is one-way from TALLYING only',
    async (status) => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status }));
      await expect(s.certify(admin, 'e1')).rejects.toThrow(ConflictException);
      // No commission mint, no certification write, no outbox announce.
      expect(prisma.sheriffCommission.updateMany).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ action: 'governance.election_certified' }) }),
      );
    },
  );

  it('a CERTIFIED election cannot be re-certified — the result record is immutable', async () => {
    const { s, prisma } = svc();
    prisma.communityElection.findUnique.mockResolvedValue(
      election({ status: 'CERTIFIED', resultRef: 'OI-R-E1-DEADBEEF', certifiedAt: new Date(NOW - DAY), certifiedById: 'admin-1' }),
    );
    await expect(s.certify(admin, 'e1')).rejects.toThrow(ConflictException);
    // The stored result fields are never touched by a second attempt.
    expect(prisma.communityElection.update).not.toHaveBeenCalled();
  });

  it('plain USER holds no certification permission', async () => {
    const { s } = svc();
    await expect(s.certify({ id: 'u1', role: 'USER' }, 'e1')).rejects.toThrow(ForbiddenException);
  });
});

describe('Audit — ballot status matrix', () => {
  it.each(['SCHEDULED', 'NOMINATIONS', 'TALLYING', 'CHALLENGED', 'CERTIFIED', 'CANCELLED', 'OVERRIDDEN'] as const)(
    'vote refuses a %s election — ballots land only while VOTING is open',
    async (status) => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status }));
      await expect(s.vote('u1', 'e1', { candidacyId: 'cand-1' })).rejects.toThrow(ConflictException);
      expect(prisma.electionBallot.create).not.toHaveBeenCalled();
      expect(prisma.electionParticipation.create).not.toHaveBeenCalled();
    },
  );

  it.each(['VOTING', 'CERTIFIED', 'CANCELLED', 'OVERRIDDEN', 'SCHEDULED', 'NOMINATIONS'] as const)(
    'challenge refuses a %s election — challenges live only in TALLYING',
    async (status) => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status }));
      await expect(s.challenge('u1', 'e1', { kind: 'TALLY_DISCREPANCY', body: 'count is wrong' }))
        .rejects.toThrow(ConflictException);
    },
  );
});

describe('Audit — RECALL elections are unreachable through the admin path', () => {
  it('schedule() never writes a kind — RECALL exists only via a qualified petition', async () => {
    const { s, prisma } = svc();
    await s.schedule(admin, {
      level: 'COUNTRY', countryId: 'ng',
      nominationsOpenAt: new Date(NOW + DAY), nominationsCloseAt: new Date(NOW + 5 * DAY),
      votingOpenAt: new Date(NOW + 6 * DAY), votingCloseAt: new Date(NOW + 8 * DAY),
    });
    const data = prisma.communityElection.create.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('kind'); // DB default REGULAR — RECALL cannot be conjured
    expect(data).not.toHaveProperty('recallPetitionId');
  });
});

describe('Audit — receipt verification is inclusion-only (coercion resistance)', () => {
  it('the receipt lookup never selects the choice — a receipt cannot prove a vote', async () => {
    const { s, prisma } = svc();
    prisma.electionBallot.findUnique.mockResolvedValue({ electionId: 'e1', createdAt: new Date() });
    const out = await s.verifyReceipt('e1', 'some-code');
    expect(out).toEqual(expect.objectContaining({ counted: true }));
    expect(out).not.toHaveProperty('candidacyId');
    expect(out).not.toHaveProperty('recallChoice');
    // The query itself must not load the choice — defence in depth.
    const select = prisma.electionBallot.findUnique.mock.calls[0][0].select;
    expect(select).not.toHaveProperty('candidacyId');
    expect(select).not.toHaveProperty('recallChoice');
  });
});

describe('Audit — restriction auto-expiry is a query predicate, not a sweep', () => {
  const prisma = {
    userRestriction: { findFirst: jest.fn().mockResolvedValue(null) },
    communityRestriction: { findMany: jest.fn().mockResolvedValue([]) },
  };

  it('UserRestriction lookup requires liftedAt=null and an unexpired window', async () => {
    await assertNotRestricted(prisma as never, 'u1', 'POST_INTEL');
    const where = prisma.userRestriction.findFirst.mock.calls[0][0].where;
    expect(where.liftedAt).toBeNull();
    expect(where.OR).toEqual([{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }]);
    expect(where.kind.in).toEqual(expect.arrayContaining(['POST_INTEL', 'ALL_WRITE']));
  });

  it('CommunityRestriction lookup requires revokedAt=null, started, and unexpired', async () => {
    await assertNotRestricted(prisma as never, 'u1', 'COMMENT', { countryId: 'ng', localityId: 'lagos' });
    const where = prisma.communityRestriction.findMany.mock.calls[0][0].where;
    expect(where.revokedAt).toBeNull();
    expect(where.startsAt).toEqual({ lte: expect.any(Date) });
    expect(where.expiresAt).toEqual({ gt: expect.any(Date) });
    expect(where.countryId).toBe('ng');
  });
});
