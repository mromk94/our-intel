import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CommunityElection, SheriffCommission } from '@prisma/client';
import { ElectionsService, TALLY_VERSION, type TallySnapshot } from './elections.service';
import { GovernanceService } from './governance.service';

const DAY = 864e5;
const NOW = Date.now();
const admin = { id: 'admin-1', role: 'ELECTORAL_ADMIN' as const };

const election = (over: Partial<CommunityElection> = {}): CommunityElection => ({
  id: 'e1', level: 'ADMIN_AREA', countryId: 'ng', adminAreaId: 'lagos-state', localityId: null,
  seats: 1, status: 'VOTING',
  nominationsOpenAt: new Date(NOW - 10 * DAY), nominationsCloseAt: new Date(NOW - 5 * DAY),
  votingOpenAt: new Date(NOW - 5 * DAY), votingCloseAt: new Date(NOW + 5 * DAY),
  createdById: 'admin-1', tallySnapshot: null,
  certifiedById: null, certifiedAt: null, certifiedReviewerId: null, resultRef: null, cancelledReason: null,
  name: null, description: null, votingMethod: 'PLURALITY' as const, minParticipation: 0,
  tieBreak: 'EARLIEST_CANDIDACY' as const, termDays: null, challengeWindowHours: 48,
  challengesCloseAt: null, voterRules: null, candidateRules: null,
  publishedAt: null, publishedById: null,
  kind: 'REGULAR' as const, recallPetitionId: null,
  createdAt: new Date(NOW - 20 * DAY),
  ...over,
});

const makePrisma = () => {
  const p = {
  communityElection: {
    findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]),
    findFirst: jest.fn().mockResolvedValue(null),
    create: jest.fn(), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  electionCandidacy: {
    findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0), create: jest.fn(), update: jest.fn(),
  },
  electionBallot: {
    findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn(),
    create: jest.fn(), groupBy: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
  },
  electionParticipation: {
    findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(),
    groupBy: jest.fn().mockResolvedValue([]),
  },
  electionChallenge: {
    findUnique: jest.fn(), findFirst: jest.fn().mockResolvedValue(null),
    findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    count: jest.fn().mockResolvedValue(0),
  },
  sheriffCommission: {
    findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn(), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  userRestriction: { findFirst: jest.fn().mockResolvedValue(null) },
  country: { findUnique: jest.fn().mockResolvedValue({ id: 'ng' }) },
  administrativeArea: { findUnique: jest.fn().mockResolvedValue({ countryId: 'ng' }), findMany: jest.fn().mockResolvedValue([]) },
  locality: { findUnique: jest.fn().mockResolvedValue({ countryId: 'ng', adminAreaId: 'lagos-state' }) },
  geoFollow: { findMany: jest.fn().mockResolvedValue([]) },
  platformConfig: { findUnique: jest.fn().mockResolvedValue(null) },
  sheriffAction: { findMany: jest.fn().mockResolvedValue([]) },
  moderationCase: { findMany: jest.fn().mockResolvedValue([]) },
  communityAnnouncement: { findMany: jest.fn().mockResolvedValue([]) },
  recallPetition: { findUnique: jest.fn().mockResolvedValue(null), update: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  electionOverride: {
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockImplementation((d: { data: Record<string, unknown> }) => Promise.resolve({ id: 'ov-1', ...d.data })),
  },
  auditLog: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  outboxEvent: { create: jest.fn().mockResolvedValue({}) },
  $transaction: jest.fn().mockImplementation((fn: (tx: unknown) => unknown) =>
    fn(Object.fromEntries(
      [...Object.keys(p), ...Object.keys(prismaTx)].map((key) => {
        const base = (p as Record<string, unknown>)[key];
        const over = (prismaTx as Record<string, unknown>)[key];
        return [key, base && typeof base === 'object' ? { ...(base as object), ...(over as object ?? {}) } : over ?? base];
      }),
    ))),
  };
  return p;
};
let prismaTx: Record<string, unknown> = {};

const govMock = () => ({
  resolveUserJurisdiction: jest.fn().mockResolvedValue({ countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos' }),
  nodeCovers: jest.fn().mockResolvedValue(true),
  activeCommissions: jest.fn().mockResolvedValue([]),
});
const dispatchMock = () => ({ notify: jest.fn().mockResolvedValue(null) });

const svc = () => {
  prismaTx = {};
  const prisma = makePrisma();
  const gov = govMock();
  const dispatch = dispatchMock();
  const s = new ElectionsService(prisma as never, gov as unknown as GovernanceService,
    { assertPilotCountry: jest.fn() } as never);
  return { s, prisma, gov, dispatch };
};

/** A real structured snapshot — digest computed by the actual service. */
const snap = (s: ElectionsService, e: CommunityElection, counts: Record<string, number>): Prisma.JsonValue => ({
  version: TALLY_VERSION, counts,
  turnout: Object.values(counts).reduce((a, b) => a + b, 0),
  computedAt: new Date().toISOString(),
  digest: s.tallyDigest(e, counts),
}) as unknown as Prisma.JsonValue;

const eligibleUser = (prisma: ReturnType<typeof makePrisma>, over: Record<string, unknown> = {}) => {
  prisma.user.findUnique.mockResolvedValue({
    status: 'ACTIVE', createdAt: new Date(NOW - 60 * DAY), role: 'USER', ...over,
  });
};

describe('ElectionsService — lifecycle', () => {
  describe('schedule', () => {
    const input = () => ({
      level: 'ADMIN_AREA' as const, countryId: 'ng', adminAreaId: 'lagos-state',
      nominationsOpenAt: new Date(NOW + DAY), nominationsCloseAt: new Date(NOW + 5 * DAY),
      votingOpenAt: new Date(NOW + 5 * DAY), votingCloseAt: new Date(NOW + 10 * DAY),
    });

    it('creates the election and audits it', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.create.mockResolvedValue(election({ status: 'SCHEDULED' }));
      await s.schedule(admin, input());
      expect(prisma.communityElection.create).toHaveBeenCalled();
      expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('governance.election_scheduled');
    });

    it('rejects an area outside the country', async () => {
      const { s, prisma } = svc();
      prisma.administrativeArea.findUnique.mockResolvedValue({ countryId: 'gh' });
      await expect(s.schedule(admin, input())).rejects.toThrow(BadRequestException);
    });

    it('rejects inverted windows', async () => {
      const { s } = svc();
      const bad = { ...input(), votingCloseAt: new Date(NOW + 4 * DAY) }; // close < open
      await expect(s.schedule(admin, bad)).rejects.toThrow(BadRequestException);
    });
  });

  describe('nominate', () => {
    it('creates an ACCEPTED candidacy for an eligible user', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'NOMINATIONS' }));
      eligibleUser(prisma);
      prisma.electionCandidacy.findUnique.mockResolvedValue(null);
      prisma.electionCandidacy.create.mockResolvedValue({ id: 'cand-1', status: 'ACCEPTED' });
      const out = await s.nominate('u1', 'e1', 'I will serve.');
      expect(out.candidacy.status).toBe('ACCEPTED');
    });

    it('rejects nominations outside the window', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'VOTING' }));
      await expect(s.nominate('u1', 'e1')).rejects.toThrow(ConflictException);
    });

    it('rejects staff candidates', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'NOMINATIONS' }));
      prisma.user.findUnique.mockResolvedValue({ role: 'MODERATOR' });
      await expect(s.nominate('u1', 'e1')).rejects.toThrow(ForbiddenException);
    });

    it('rejects serving sheriffs standing again', async () => {
      const { s, prisma, gov } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'NOMINATIONS' }));
      prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
      gov.activeCommissions.mockResolvedValue([{ id: 'comm-1' }]);
      await expect(s.nominate('u1', 'e1')).rejects.toThrow(ForbiddenException);
    });

    it('rejects duplicate candidacies', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'NOMINATIONS' }));
      eligibleUser(prisma);
      prisma.electionCandidacy.findUnique.mockResolvedValue({ id: 'cand-1', status: 'ACCEPTED' });
      await expect(s.nominate('u1', 'e1')).rejects.toThrow(ConflictException);
    });
  });

  describe('vote', () => {
    const voterCandidacy = { id: 'cand-1', userId: 'other-user' };
    const setupVote = (prisma: ReturnType<typeof makePrisma>, over: Partial<CommunityElection> = {}) => {
      prisma.communityElection.findUnique.mockResolvedValue(election(over));
      prisma.electionCandidacy.findFirst.mockResolvedValue(voterCandidacy);
      eligibleUser(prisma);
    };

    it('casts an anonymous ballot + returns a one-time receipt', async () => {
      const { s, prisma } = svc();
      setupVote(prisma);
      const out = await s.vote('u1', 'e1', { candidacyId: 'cand-1' });
      expect(out.cast).toBe(true);
      expect(typeof out.receipt).toBe('string');
      expect(out.receipt.length).toBeGreaterThan(20);

      // Privacy: the ballot row carries no voter identity — only the
      // candidacy + the receipt's SHA-256 nullifier.
      const ballotData = prisma.electionBallot.create.mock.calls[0][0].data;
      expect(ballotData).not.toHaveProperty('voterId');
      expect(ballotData.candidacyId).toBe('cand-1');
      expect(ballotData.receiptHash).toMatch(/^[0-9a-f]{64}$/);
      expect(ballotData.receiptHash).not.toBe(out.receipt);

      // Participation is the sole voter↔election record.
      const partData = prisma.electionParticipation.create.mock.calls[0][0].data;
      expect(partData.voterId).toBe('u1');
      expect(partData).not.toHaveProperty('candidacyId');

      // The response leaks nothing beyond the receipt itself.
      expect(out).not.toHaveProperty('candidacyId');
      // The audit row records the act, never the choice.
      expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('governance.ballot_cast');
      expect(prisma.auditLog.create.mock.calls[0][0].data.metadata ?? {}).not.toHaveProperty('candidacyId');
    });

    it('rejects votes outside the voting window', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'NOMINATIONS' }));
      await expect(s.vote('u1', 'e1', { candidacyId: 'cand-1' })).rejects.toThrow(ConflictException);
    });

    it('rejects a stale VOTING status past the window', async () => {
      const { s, prisma } = svc();
      setupVote(prisma, { votingCloseAt: new Date(NOW - 1000) });
      await expect(s.vote('u1', 'e1', { candidacyId: 'cand-1' })).rejects.toThrow(ConflictException);
      expect(prisma.electionBallot.create).not.toHaveBeenCalled();
    });

    it('rejects ballots for non-accepted candidacies', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election());
      prisma.electionCandidacy.findFirst.mockResolvedValue(null);
      await expect(s.vote('u1', 'e1', { candidacyId: 'cand-x' })).rejects.toThrow(BadRequestException);
    });

    it('enforces one ballot per voter — concurrent casts collapse on the unique index', async () => {
      const { s, prisma } = svc();
      setupVote(prisma);
      prisma.electionParticipation.create
        .mockResolvedValueOnce({ id: 'p1' })
        .mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('unique', {
          code: 'P2002', clientVersion: '6',
          meta: { target: ['election_id', 'voter_id'] },
        }));
      const [a, b] = await Promise.allSettled([
        s.vote('u1', 'e1', { candidacyId: 'cand-1' }), s.vote('u1', 'e1', { candidacyId: 'cand-1' }),
      ]);
      expect(a.status).toBe('fulfilled');
      expect(b.status).toBe('rejected');
      expect((b as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
      // Exactly one anonymous ballot landed.
      expect(prisma.electionBallot.create).toHaveBeenCalledTimes(1);
    });

    it('rejects voters outside the jurisdiction', async () => {
      const { s, prisma, gov } = svc();
      setupVote(prisma);
      gov.nodeCovers.mockResolvedValue(false);
      await expect(s.vote('u1', 'e1', { candidacyId: 'cand-1' })).rejects.toThrow(ForbiddenException);
    });

    it('recuses the administering electoral admin', async () => {
      const { s, prisma } = svc();
      setupVote(prisma, { createdById: 'u1' });
      await expect(s.vote('u1', 'e1', { candidacyId: 'cand-1' })).rejects.toThrow(/recused/i);
    });

    it('lets the admin vote only when the published rules allow it', async () => {
      const { s, prisma } = svc();
      setupVote(prisma, { createdById: 'u1', voterRules: { allowCreatorVote: true } });
      expect((await s.vote('u1', 'e1', { candidacyId: 'cand-1' })).cast).toBe(true);
    });

    it('blocks self-voting by candidates unless policy permits', async () => {
      const { s, prisma } = svc();
      setupVote(prisma);
      prisma.electionCandidacy.findFirst.mockResolvedValue({ id: 'cand-1', userId: 'u1' });
      await expect(s.vote('u1', 'e1', { candidacyId: 'cand-1' })).rejects.toThrow(/themselves/i);

      // Explicit election policy lifts the recusal.
      const { s: s2, prisma: p2 } = svc();
      setupVote(p2, { candidateRules: { allowSelfVote: true } });
      p2.electionCandidacy.findFirst.mockResolvedValue({ id: 'cand-1', userId: 'u1' });
      expect((await s2.vote('u1', 'e1', { candidacyId: 'cand-1' })).cast).toBe(true);
    });
  });

  describe('receipt verification', () => {
    it('confirms a ballot by receipt code — inclusion only, never the choice', async () => {
      const { s, prisma } = svc();
      prisma.electionBallot.findUnique.mockResolvedValue({
        electionId: 'e1', candidacyId: 'cand-1', createdAt: new Date(),
      });
      const out = await s.verifyReceipt('e1', 'receipt-code');
      expect(out.counted).toBe(true);
      // Coercion-resistance: a receipt must not prove HOW anyone voted.
      expect(out).not.toHaveProperty('candidacyId');
      expect(out).not.toHaveProperty('recallChoice');
      // The lookup is by hash — the raw code never leaves as a query value.
      expect(prisma.electionBallot.findUnique.mock.calls[0][0].where.receiptHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('rejects unknown codes and cross-election receipts', async () => {
      const { s, prisma } = svc();
      prisma.electionBallot.findUnique.mockResolvedValue(null);
      await expect(s.verifyReceipt('e1', 'bad')).rejects.toThrow(NotFoundException);
      prisma.electionBallot.findUnique.mockResolvedValue({
        electionId: 'e9', candidacyId: 'cand-1', createdAt: new Date(),
      });
      await expect(s.verifyReceipt('e1', 'other-election')).rejects.toThrow(NotFoundException);
    });
  });

  describe('challenge', () => {
    it('files a challenge and flips the election to CHALLENGED', async () => {
      const { s, prisma } = svc();
      prismaTx = {
        electionChallenge: { create: jest.fn().mockResolvedValue({ id: 'ch1' }) },
        communityElection: { update: jest.fn() },
      };
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'TALLYING' }));
      prisma.electionParticipation.findFirst.mockResolvedValue({ id: 'p1' });
      const out = await s.challenge('u1', 'e1', { body: 'count looks wrong', kind: 'TALLY_DISCREPANCY' });
      expect(out.challenge.id).toBe('ch1');
    });

    it('records the published grounds + evidence', async () => {
      const { s, prisma } = svc();
      const create = jest.fn().mockResolvedValue({ id: 'ch1' });
      prismaTx = { electionChallenge: { create }, communityElection: { update: jest.fn() } };
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'TALLYING' }));
      prisma.electionParticipation.findFirst.mockResolvedValue({ id: 'p1' });
      await s.challenge('u1', 'e1', {
        body: 'I saw ballot stuffing', kind: 'VOTING_IRREGULARITY', evidence: 'report-123, observed 14:00',
      });
      expect(create.mock.calls[0][0].data.kind).toBe('VOTING_IRREGULARITY');
      expect(create.mock.calls[0][0].data.evidence).toContain('report-123');
    });

    it('rejects non-voters', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'TALLYING' }));
      prisma.electionParticipation.findFirst.mockResolvedValue(null);
      await expect(s.challenge('u1', 'e1', { body: 'x', kind: 'TALLY_DISCREPANCY' })).rejects.toThrow(ForbiddenException);
    });

    it('rejects a second open challenge', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'TALLYING' }));
      prisma.electionParticipation.findFirst.mockResolvedValue({ id: 'p1' });
      prisma.electionChallenge.findFirst.mockResolvedValue({ id: 'ch-open' });
      await expect(s.challenge('u2', 'e1', { body: 'x', kind: 'TALLY_DISCREPANCY' })).rejects.toThrow(ConflictException);
    });
  });

  describe('certify', () => {
    const setupTally = (s: ElectionsService, prisma: ReturnType<typeof makePrisma>) => {
      const e = election({ status: 'TALLYING' });
      prisma.communityElection.findUnique.mockResolvedValue(
        election({ status: 'TALLYING', tallySnapshot: snap(s, e, { 'cand-1': 5, 'cand-2': 3 }) }));
      prisma.electionBallot.groupBy.mockResolvedValue([
        { candidacyId: 'cand-1', _count: { _all: 5 } },
        { candidacyId: 'cand-2', _count: { _all: 3 } },
      ]);
      prisma.electionCandidacy.findMany.mockResolvedValue([
        { id: 'cand-1', userId: 'winner-1' }, { id: 'cand-2', userId: 'loser-1' },
      ]);
      // Winners re-verify eligibility at commissioning — ACTIVE USER by
      // default; reviewer specs override this implementation for rev-*.
      prisma.user.findUnique.mockImplementation((args: { where: { id: string } }) =>
        Promise.resolve({ id: args.where.id, status: 'ACTIVE', role: 'USER' }));
    };

    it('mints a commission for the winner and certifies', async () => {
      const { s, prisma } = svc();
      setupTally(s, prisma);
      prismaTx = {
        sheriffCommission: { create: jest.fn().mockResolvedValue({ id: 'comm-1' }), updateMany: jest.fn() },
        communityElection: { update: jest.fn() },
      };
      const out = await s.certify(admin, 'e1');
      expect(out.certified).toBe(true);
      expect(prisma.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ eventType: 'governance.commission_issued' }),
      }));
      const audit = prisma.auditLog.create.mock.calls[0][0].data;
      expect(audit.action).toBe('governance.election_certified');
    });

    it('refuses non-tallied elections', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'VOTING' }));
      await expect(s.certify(admin, 'e1')).rejects.toThrow(ConflictException);
    });

    it('blocks while a challenge is open', async () => {
      const { s, prisma } = svc();
      const e = election({ status: 'TALLYING' });
      prisma.communityElection.findUnique.mockResolvedValue(
        election({ status: 'TALLYING', tallySnapshot: snap(s, e, {}) }));
      prisma.electionChallenge.count.mockResolvedValue(1);
      await expect(s.certify(admin, 'e1')).rejects.toThrow(ConflictException);
    });

    it('blocks on snapshot/recount drift (tamper evidence)', async () => {
      const { s, prisma } = svc();
      setupTally(s, prisma);
      prisma.electionBallot.groupBy.mockResolvedValue([
        { candidacyId: 'cand-1', _count: { _all: 9 } }, // drift!
      ]);
      await expect(s.certify(admin, 'e1')).rejects.toThrow(ConflictException);
      const actions = prisma.auditLog.create.mock.calls.map((c) => c[0].data.action);
      expect(actions).toContain('governance.certify_blocked');
    });

    it('blocks on a doctored snapshot (digest mismatch)', async () => {
      const { s, prisma } = svc();
      setupTally(s, prisma);
      const e = election({ status: 'TALLYING' });
      // A doctored snapshot — counts agree with the recount but the
      // digest was recomputed under a different election id by a tamperer.
      const doctored = {
        ...(snap(s, e, { 'cand-1': 5, 'cand-2': 3 }) as unknown as TallySnapshot),
        digest: s.tallyDigest({ id: 'e-other', votingCloseAt: e.votingCloseAt }, { 'cand-1': 5, 'cand-2': 3 }),
      } as unknown as Prisma.JsonValue;
      prisma.communityElection.findUnique.mockResolvedValue(
        election({ status: 'TALLYING', tallySnapshot: doctored }));
      await expect(s.certify(admin, 'e1')).rejects.toThrow(/digest|integrity/i);
    });

    it('blocks on duplicate participation rows', async () => {
      const { s, prisma } = svc();
      setupTally(s, prisma);
      prisma.electionParticipation.groupBy.mockResolvedValue([
        { voterId: 'u1', _count: { _all: 2 } },
      ]);
      await expect(s.certify(admin, 'e1')).rejects.toThrow(/duplicate participation/i);
    });

    it('blocks on out-of-window ballots', async () => {
      const { s, prisma } = svc();
      setupTally(s, prisma);
      prisma.electionBallot.count
        .mockResolvedValueOnce(2)  // outsideWindow
        .mockResolvedValueOnce(0); // forIneligible
      await expect(s.certify(admin, 'e1')).rejects.toThrow(/invalid ballot/i);
    });

    it('records the certifier, reviewer, timestamp and official resultRef atomically', async () => {
      const { s, prisma } = svc();
      setupTally(s, prisma);
      prisma.platformConfig.findUnique.mockImplementation((args: { where: { key: string } }) =>
        Promise.resolve(args.where.key === 'governance.secondReviewer.required' ? { value: true } : null));
      prisma.user.findUnique.mockImplementation((args: { where: { id: string } }) =>
        Promise.resolve(args.where.id === 'rev-1'
          ? { id: 'rev-1', role: 'ELECTORAL_ADMIN', status: 'ACTIVE' }
          : { id: args.where.id, role: 'USER', status: 'ACTIVE' }));
      const update = jest.fn();
      prismaTx = {
        sheriffCommission: { create: jest.fn().mockResolvedValue({ id: 'comm-1' }), updateMany: jest.fn() },
        communityElection: { update },
      };
      const out = await s.certify(admin, 'e1', 'rev-1');
      const data = update.mock.calls[0][0].data;
      expect(data.certifiedById).toBe('admin-1');
      expect(data.certifiedReviewerId).toBe('rev-1');
      expect(data.certifiedAt).toBeInstanceOf(Date);
      expect(out.resultRef).toMatch(/^OI-E1-/);
      expect(data.resultRef).toBe(out.resultRef);
    });

    it('requires the election.certify permission — MODERATOR can’t certify', async () => {
      const { s, prisma } = svc();
      setupTally(s, prisma);
      await expect(s.certify({ id: 'm1', role: 'MODERATOR' }, 'e1')).rejects.toThrow(ForbiddenException);
    });

    describe('second reviewer (governance.secondReviewer.required)', () => {
      const withReview = (prisma: ReturnType<typeof makePrisma>) => {
        prisma.platformConfig.findUnique.mockImplementation((args: { where: { key: string } }) =>
          Promise.resolve(args.where.key === 'governance.secondReviewer.required' ? { value: true } : null));
      };

      it('refuses certification without a countersignature', async () => {
        const { s, prisma } = svc();
        setupTally(s, prisma); withReview(prisma);
        await expect(s.certify(admin, 'e1')).rejects.toThrow(/second electoral reviewer/);
      });

      it('refuses the election’s own manager as reviewer', async () => {
        const { s, prisma } = svc();
        setupTally(s, prisma); withReview(prisma);
        await expect(s.certify({ id: 'admin-2', role: 'ELECTORAL_ADMIN' }, 'e1', 'admin-1'))
          .rejects.toThrow(/independent of the election manager/);
      });

      it('refuses a non-electoral reviewer', async () => {
        const { s, prisma } = svc();
        setupTally(s, prisma); withReview(prisma);
        prisma.user.findUnique.mockResolvedValue({ id: 'rev-1', role: 'MODERATOR', status: 'ACTIVE' });
        await expect(s.certify(admin, 'e1', 'rev-1')).rejects.toThrow(/electoral-tier/);
      });

      it('certifies with an independent electoral reviewer — audit records both', async () => {
        const { s, prisma } = svc();
        setupTally(s, prisma); withReview(prisma);
        prisma.user.findUnique.mockImplementation((args: { where: { id: string } }) =>
          Promise.resolve(args.where.id === 'rev-1'
            ? { id: 'rev-1', role: 'ELECTORAL_ADMIN', status: 'ACTIVE' }
            : { id: args.where.id, role: 'USER', status: 'ACTIVE' }));
        prismaTx = {
          sheriffCommission: { create: jest.fn().mockResolvedValue({ id: 'comm-1' }), updateMany: jest.fn() },
          communityElection: { update: jest.fn() },
        };
        const out = await s.certify(admin, 'e1', 'rev-1');
        expect(out.certified).toBe(true);
        const audit = prisma.auditLog.create.mock.calls[0][0].data;
        expect(audit.metadata.reviewerId).toBe('rev-1');
      });
    });
  });

  describe('cancel — phase-split authority', () => {
    const setupCancel = (prisma: ReturnType<typeof makePrisma>, status: CommunityElection['status']) => {
      prisma.communityElection.findUnique.mockResolvedValue(election({ status }));
      prismaTx = {
        communityElection: { update: jest.fn() },
        electionChallenge: { updateMany: jest.fn() },
      };
    };

    it('open-phase cancellation is electoral work', async () => {
      const { s, prisma } = svc();
      setupCancel(prisma, 'VOTING');
      const out = await s.cancel(admin, 'e1', 'storm season');
      expect(out.cancelled).toBe(true);
    });

    it('ELECTORAL_ADMIN cannot cancel a frozen tally — exceptional tier only', async () => {
      const { s, prisma } = svc();
      setupCancel(prisma, 'TALLYING');
      await expect(s.cancel(admin, 'e1', 'x')).rejects.toThrow(ForbiddenException);
    });

    it('PLATFORM_ADMIN can force-cancel a frozen tally', async () => {
      const { s, prisma } = svc();
      setupCancel(prisma, 'TALLYING');
      const out = await s.cancel({ id: 'pa-1', role: 'PLATFORM_ADMIN' }, 'e1', 'integrity investigation');
      expect(out.cancelled).toBe(true);
      expect(prisma.auditLog.create.mock.calls[0][0].data.metadata.phase).toBe('TALLYING');
    });

    it('already terminal elections refuse cancellation', async () => {
      const { s, prisma } = svc();
      setupCancel(prisma, 'CERTIFIED');
      await expect(
        s.cancel({ id: 'pa-1', role: 'PLATFORM_ADMIN' }, 'e1', 'x'),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('granular permission split', () => {
    it('schedule requires election.create — MODERATOR is refused', async () => {
      const { s } = svc();
      await expect(
        s.schedule({ id: 'm1', role: 'MODERATOR' }, {
          level: 'ADMIN_AREA', countryId: 'ng', adminAreaId: 'lagos-state',
          nominationsOpenAt: new Date(NOW + DAY), nominationsCloseAt: new Date(NOW + 5 * DAY),
          votingOpenAt: new Date(NOW + 5 * DAY), votingCloseAt: new Date(NOW + 10 * DAY),
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('disqualify requires election.candidate — plain USER refused', async () => {
      const { s } = svc();
      await expect(s.disqualify({ id: 'u9', role: 'USER' }, 'cand-1', 'x')).rejects.toThrow(ForbiddenException);
    });

    it('revoke requires commission.revoke — countersigned when second-review is on', async () => {
      const { s, prisma } = svc();
      prisma.platformConfig.findUnique.mockImplementation((args: { where: { key: string } }) =>
        Promise.resolve(args.where.key === 'governance.secondReviewer.required' ? { value: true } : null));
      prisma.sheriffCommission.findUnique.mockResolvedValue({
        id: 'c1', status: 'ACTIVE', appointedById: 'admin-1', userId: 'u-sheriff',
        level: 'LOCALITY', countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos',
      });
      // no reviewer → refused
      await expect(s.setCommissionStatus(admin, 'c1', 'REVOKED', 'abuse')).rejects.toThrow(/second electoral reviewer/);
      // the appointer can't review their own appointment's removal
      await expect(s.setCommissionStatus({ id: 'admin-2', role: 'ELECTORAL_ADMIN' }, 'c1', 'REVOKED', 'abuse', 'admin-1'))
        .rejects.toThrow(/independent/);
      // independent electoral reviewer → proceeds
      prisma.user.findUnique.mockResolvedValue({ id: 'rev-1', role: 'ELECTORAL_ADMIN', status: 'ACTIVE' });
      prisma.sheriffCommission.update.mockResolvedValue({ id: 'c1', status: 'REVOKED' });
      const out = await s.setCommissionStatus({ id: 'admin-2', role: 'ELECTORAL_ADMIN' }, 'c1', 'REVOKED', 'abuse', 'rev-1');
      expect(out.commission.status).toBe('REVOKED');
      const audit = prisma.auditLog.create.mock.calls[0][0].data;
      expect(audit.metadata.reviewerId).toBe('rev-1');
    });
  });

  describe('appoint', () => {
    const input = () => ({ userId: 'u9', level: 'LOCALITY' as const, countryId: 'ng', localityId: 'lagos' });

    it('mints a bootstrap commission with electionId null', async () => {
      const { s, prisma } = svc();
      prisma.user.findUnique.mockResolvedValue({ id: 'u9', status: 'ACTIVE', role: 'USER' });
      prisma.sheriffCommission.create.mockResolvedValue({ id: 'comm-1' });
      const out = await s.appoint(admin, input());
      const data = prisma.sheriffCommission.create.mock.calls[0][0].data;
      expect(data.electionId).toBeNull();
      expect(out.commission.id).toBe('comm-1');
    });

    it('refuses staff accounts', async () => {
      const { s, prisma } = svc();
      prisma.user.findUnique.mockResolvedValue({ id: 'u9', status: 'ACTIVE', role: 'ANALYST' });
      await expect(s.appoint(admin, input())).rejects.toThrow(BadRequestException);
    });

    it('refuses overlapping active commissions on the node', async () => {
      const { s, prisma } = svc();
      prisma.user.findUnique.mockResolvedValue({ id: 'u9', status: 'ACTIVE', role: 'USER' });
      prisma.sheriffCommission.findFirst.mockResolvedValue({ id: 'comm-x' });
      await expect(s.appoint(admin, input())).rejects.toThrow(ConflictException);
    });
  });

  describe('decideChallenge', () => {
    const openChallenge = () => ({
      id: 'ch1', electionId: 'e1', challengerId: 'u1', status: 'OPEN',
      election: election({ status: 'CHALLENGED' }),
    });

    it('upheld → election CANCELLED', async () => {
      const { s, prisma } = svc();
      prismaTx = {
        electionChallenge: { update: jest.fn() },
        communityElection: { update: jest.fn() },
      };
      prisma.electionChallenge.findUnique.mockResolvedValue(openChallenge());
      await s.decideChallenge(admin, 'ch1', { upheld: true });
      const upd = (prismaTx.communityElection as { update: jest.Mock }).update.mock.calls[0][0].data;
      expect(upd.status).toBe('CANCELLED');
    });

    it('rejected → election back to TALLYING', async () => {
      const { s, prisma } = svc();
      prismaTx = {
        electionChallenge: { update: jest.fn() },
        communityElection: { update: jest.fn() },
      };
      prisma.electionChallenge.findUnique.mockResolvedValue(openChallenge());
      await s.decideChallenge(admin, 'ch1', { upheld: false });
      const upd = (prismaTx.communityElection as { update: jest.Mock }).update.mock.calls[0][0].data;
      expect(upd.status).toBe('TALLYING');
    });
  });

  describe('setCommissionStatus', () => {
    it('revokes with reason + audit', async () => {
      const { s, prisma } = svc();
      prisma.sheriffCommission.findUnique = jest.fn().mockResolvedValue({
        id: 'c1', status: 'ACTIVE', userId: 'u9',
        level: 'LOCALITY', countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos',
      });
      prisma.sheriffCommission.update.mockResolvedValue({ id: 'c1', status: 'REVOKED' });
      await s.setCommissionStatus(admin, 'c1', 'REVOKED', 'abuse of office');
      const data = prisma.sheriffCommission.update.mock.calls[0][0].data;
      expect(data.revokeReason).toBe('abuse of office');
    });

    it('cannot suspend a non-active commission', async () => {
      const { s, prisma } = svc();
      prisma.sheriffCommission.findUnique = jest.fn().mockResolvedValue({ id: 'c1', status: 'REVOKED', userId: 'u9' });
      await expect(s.setCommissionStatus(admin, 'c1', 'SUSPENDED', 'x')).rejects.toThrow(ConflictException);
    });
  });

  describe('get — public shape', () => {
    it('hides ballot counts while voting is open', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue({
        ...election(), country: null, adminArea: null, locality: null,
        candidacies: [{ id: 'c1', status: 'ACCEPTED', statement: null, createdAt: new Date(), user: { handle: 'h', profile: null } }],
      });
      const out = await s.get('e1');
      expect(out.candidacies[0].ballots).toBeNull();
      expect(out.totalBallots).toBeNull();
    });

    it('exposes frozen tallies after close', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue({
        ...election({ status: 'CERTIFIED', tallySnapshot: { c1: 7 } }),
        country: null, adminArea: null, locality: null,
        candidacies: [{ id: 'c1', status: 'ACCEPTED', statement: null, createdAt: new Date(), user: { handle: 'h', profile: null } }],
      });
      const out = await s.get('e1');
      expect(out.candidacies[0].ballots).toBe(7);
      expect(out.totalBallots).toBe(7);
    });
  });

  describe('election design (PROMPT 07)', () => {
    const input = () => ({
      level: 'ADMIN_AREA' as const, countryId: 'ng', adminAreaId: 'lagos-state',
      nominationsOpenAt: new Date(NOW + DAY), nominationsCloseAt: new Date(NOW + 5 * DAY),
      votingOpenAt: new Date(NOW + 5 * DAY), votingCloseAt: new Date(NOW + 10 * DAY),
    });

    it('refuses a concurrent non-terminal election on the same node', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findFirst.mockResolvedValue({ id: 'e9', status: 'VOTING' });
      await expect(s.schedule(admin, input())).rejects.toThrow(/already covers this office/);
    });

    it('creates an unpublished draft + derives the challenge deadline', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.create.mockResolvedValue(election({ status: 'SCHEDULED' }));
      await s.schedule(admin, { ...input(), name: 'Lagos State Sheriff', minParticipation: 5 });
      const data = prisma.communityElection.create.mock.calls[0][0].data;
      expect(data.name).toBe('Lagos State Sheriff');
      expect(data.minParticipation).toBe(5);
      expect(data.challengesCloseAt.getTime()).toBe(input().votingCloseAt.getTime() + 48 * 3600e3);
      expect(data.publishedAt).toBeUndefined(); // draft until published
    });

    it('rejects invalid design values', async () => {
      const { s } = svc();
      await expect(s.schedule(admin, { ...input(), termDays: 3 })).rejects.toThrow(BadRequestException);
      await expect(s.schedule(admin, { ...input(), challengeWindowHours: 0 })).rejects.toThrow(BadRequestException);
      await expect(s.schedule(admin, { ...input(), voterRules: { minAccountAgeDays: -1 } })).rejects.toThrow(BadRequestException);
    });

    it('publish stamps the draft + announces; double-publish 409s', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'SCHEDULED' }));
      prisma.communityElection.update.mockResolvedValue(election({ status: 'SCHEDULED', publishedAt: new Date() }));
      const out = await s.publish(admin, 'e1');
      expect(out.published).toBe(true);
      expect(prisma.communityElection.update.mock.calls[0][0].data.publishedById).toBe('admin-1');

      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'SCHEDULED', publishedAt: new Date() }));
      await expect(s.publish(admin, 'e1')).rejects.toThrow(ConflictException);
    });

    it('amend works while SCHEDULED, audits the changed keys, freezes after', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'SCHEDULED', publishedAt: new Date() }));
      prisma.communityElection.update.mockResolvedValue(election({ status: 'SCHEDULED' }));
      const out = await s.amend(admin, 'e1', { minParticipation: 10, termDays: 60 });
      expect(out.changed).toEqual(expect.arrayContaining(['minParticipation', 'termDays']));
      const data = prisma.communityElection.update.mock.calls[0][0].data;
      expect(data.minParticipation).toBe(10);
      expect(data.termDays).toBe(60);
      expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('governance.election_amended');

      // Published → followers notified (amendments are communicated)
      // frozen once nominations open:
      prisma.communityElection.findUnique.mockResolvedValue(election({ status: 'NOMINATIONS' }));
      await expect(s.amend(admin, 'e1', { seats: 2 })).rejects.toThrow(ConflictException);
    });

    it('certify refuses below the participation quorum', async () => {
      const { s, prisma } = svc();
      const e = election({ status: 'TALLYING' });
      prisma.communityElection.findUnique.mockResolvedValue(
        election({ status: 'TALLYING', tallySnapshot: snap(s, e, { c1: 2 }), minParticipation: 5 }));
      prisma.electionBallot.groupBy.mockResolvedValue([{ candidacyId: 'c1', _count: { _all: 2 } }]);
      await expect(s.certify(admin, 'e1')).rejects.toThrow(/quorum not met/i);
    });

    it('OLDEST_ACCOUNT tie-break prefers the older account', async () => {
      const { s, prisma } = svc();
      const e = election({ status: 'TALLYING' });
      prisma.communityElection.findUnique.mockResolvedValue(
        election({ status: 'TALLYING', tallySnapshot: snap(s, e, { c1: 3, c2: 3 }), tieBreak: 'OLDEST_ACCOUNT' }));
      prisma.electionBallot.groupBy.mockResolvedValue([
        { candidacyId: 'c1', _count: { _all: 3 } }, { candidacyId: 'c2', _count: { _all: 3 } },
      ]);
      prisma.electionCandidacy.findMany.mockResolvedValue([
        { id: 'c1', userId: 'u-young', createdAt: new Date(NOW - DAY) },
        { id: 'c2', userId: 'u-old', createdAt: new Date(NOW) },
      ]);
      prisma.user.findMany.mockResolvedValue([
        { id: 'u-young', createdAt: new Date(NOW - 10 * DAY) },
        { id: 'u-old', createdAt: new Date(NOW - 400 * DAY) },
      ]);
      eligibleUser(prisma);
      prismaTx = {
        sheriffCommission: { create: jest.fn().mockResolvedValue({ id: 'comm-1' }), updateMany: jest.fn() },
        communityElection: { update: jest.fn() },
      };
      await s.certify(admin, 'e1');
      const mint = (prismaTx.sheriffCommission as { create: jest.Mock }).create.mock.calls[0][0].data;
      expect(mint.userId).toBe('u-old');
    });

    it('per-election termDays overrides the global term', async () => {
      const { s, prisma } = svc();
      const e = election({ status: 'TALLYING' });
      prisma.communityElection.findUnique.mockResolvedValue(
        election({ status: 'TALLYING', tallySnapshot: snap(s, e, { c1: 3 }), termDays: 45 }));
      prisma.electionBallot.groupBy.mockResolvedValue([{ candidacyId: 'c1', _count: { _all: 3 } }]);
      prisma.electionCandidacy.findMany.mockResolvedValue([{ id: 'c1', userId: 'u1', createdAt: new Date() }]);
      eligibleUser(prisma);
      prismaTx = {
        sheriffCommission: { create: jest.fn().mockResolvedValue({ id: 'comm-1' }), updateMany: jest.fn() },
        communityElection: { update: jest.fn() },
      };
      await s.certify(admin, 'e1');
      const mint = (prismaTx.sheriffCommission as { create: jest.Mock }).create.mock.calls[0][0].data;
      const span = mint.termEndsAt.getTime() - mint.termStartAt.getTime();
      expect(span).toBe(45 * DAY);
    });

    it('challenge window closes at challengesCloseAt', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(
        election({ status: 'TALLYING', challengesCloseAt: new Date(NOW - 1000) }));
      await expect(s.challenge('u1', 'e1', { body: 'fraud', kind: 'SUSPECTED_MANIPULATION' })).rejects.toThrow(/window.*closed/i);
    });

    it('voterRules tighten (never loosen) the account-age floor', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(
        election({ status: 'VOTING', voterRules: { minAccountAgeDays: 365 } }));
      prisma.electionCandidacy.findFirst.mockResolvedValue({ id: 'c1' });
      prisma.user.findUnique.mockResolvedValue({ status: 'ACTIVE', createdAt: new Date(NOW - 100 * DAY) });
      await expect(s.vote('u1', 'e1', { candidacyId: 'c1' })).rejects.toThrow(/at least 365 days/);
    });
  });

  describe('commissioning + succession (PROMPT 11)', () => {
    // Same shape as the certify suite's setupTally — a verified TALLYING
    // election with a 5–3 winner and eligibility mocked per user id.
    const tallyReady = (s: ElectionsService, prisma: ReturnType<typeof makePrisma>) => {
      const e = election({ status: 'TALLYING' });
      prisma.communityElection.findUnique.mockResolvedValue(
        election({ status: 'TALLYING', tallySnapshot: snap(s, e, { 'cand-1': 5, 'cand-2': 3 }) }));
      prisma.electionBallot.groupBy.mockResolvedValue([
        { candidacyId: 'cand-1', _count: { _all: 5 } },
        { candidacyId: 'cand-2', _count: { _all: 3 } },
      ]);
      prisma.electionCandidacy.findMany.mockResolvedValue([
        { id: 'cand-1', userId: 'winner-1' }, { id: 'cand-2', userId: 'loser-1' },
      ]);
      eligibleUser(prisma);
    };
    const txShell = () => {
      prismaTx = {
        sheriffCommission: { create: jest.fn().mockResolvedValue({ id: 'comm-1' }), updateMany: jest.fn() },
        communityElection: { update: jest.fn() },
      };
    };

    it('a winner who lost eligibility before certification is skipped — seat left vacant', async () => {
      const { s, prisma } = svc();
      tallyReady(s, prisma);
      prisma.user.findUnique.mockResolvedValue({ id: 'winner-1', status: 'SUSPENDED', role: 'USER' });
      txShell();
      const out = await s.certify(admin, 'e1') as { certified: boolean; skipped: { userId: string; reason: string }[]; commissions: unknown[] };
      expect(out.certified).toBe(true);
      expect((prismaTx.sheriffCommission as { create: jest.Mock }).create).not.toHaveBeenCalled();
      expect(out.skipped).toEqual([{ userId: 'winner-1', reason: 'no longer eligible' }]);
      const actions = prisma.auditLog.create.mock.calls.map((c) => c[0].data.action);
      expect(actions).toContain('governance.commission_issued');
      expect(actions).toContain('governance.succession_required');
    });

    it('a same-node active commission is SUPERSEDED by the certified renewal', async () => {
      const { s, prisma } = svc();
      tallyReady(s, prisma);
      prisma.sheriffCommission.findMany.mockResolvedValue([{
        id: 'comm-old', userId: 'winner-1', status: 'ACTIVE',
        level: 'ADMIN_AREA', countryId: 'ng', adminAreaId: 'lagos-state', localityId: null,
      }]);
      txShell();
      const out = await s.certify(admin, 'e1') as { commissions: unknown[] };
      expect(prisma.sheriffCommission.update).toHaveBeenCalledWith({
        where: { id: 'comm-old' }, data: { status: 'SUPERSEDED' },
      });
      expect(out.commissions).toHaveLength(1);
      const issued = prisma.auditLog.create.mock.calls.find(
        (c) => c[0].data.action === 'governance.commission_issued');
      expect(issued[0].data.metadata.superseded).toEqual(['comm-old']);
    });

    it('a winner holding an active commission in another jurisdiction is skipped', async () => {
      const { s, prisma } = svc();
      tallyReady(s, prisma);
      prisma.sheriffCommission.findMany.mockResolvedValue([{
        id: 'comm-x', userId: 'winner-1', status: 'ACTIVE',
        level: 'COUNTRY', countryId: 'ng', adminAreaId: null, localityId: null,
      }]);
      txShell();
      const out = await s.certify(admin, 'e1') as { skipped: { reason: string }[] };
      expect((prismaTx.sheriffCommission as { create: jest.Mock }).create).not.toHaveBeenCalled();
      expect(out.skipped[0].reason).toMatch(/another jurisdiction/);
    });
  });

  describe('jurisdictions — sheriff announcements (PROMPT 12)', () => {
    it('queries notices whose node covers the queried node', async () => {
      const { s, prisma } = svc();
      prisma.communityAnnouncement.findMany.mockResolvedValue([{
        id: 'ann-1', body: 'Market sweep Saturday', createdAt: new Date(), expiresAt: null,
        level: 'COUNTRY',
        commission: {
          commissionRef: 'OI-C-1', isCaretaker: false,
          user: { handle: 'devuser', profile: { displayName: 'Dev User' } },
        },
      }]);
      const out = await s.jurisdictions({ countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos' });
      const where = prisma.communityAnnouncement.findMany.mock.calls[0][0].where;
      expect(where.countryId).toBe('ng');
      // coverage OR: COUNTRY always; AREA + LOCALITY only with concrete ids
      const coverOr = where.AND[1].OR;
      expect(coverOr).toContainEqual({ level: 'COUNTRY' });
      expect(coverOr).toContainEqual({ level: 'ADMIN_AREA', adminAreaId: 'lagos-state' });
      expect(coverOr).toContainEqual({ level: 'LOCALITY', localityId: 'lagos' });
      expect(out.announcements[0].issuedBy).toBe('community_sheriff');
      expect(out.announcements[0].sheriff.handle).toBe('devuser');
    });

    it('returns no announcements on a bare (node-less) query', async () => {
      const { s, prisma } = svc();
      const out = await s.jurisdictions({});
      expect(prisma.communityAnnouncement.findMany).not.toHaveBeenCalled();
      expect(out.announcements).toEqual([]);
    });
  });

  describe('jurisdictions — transparency surfaces (PROMPT 17)', () => {
    it('derives live badges on commissions, exposes public candidacies, results and petitions', async () => {
      const { s, prisma } = svc();
      prisma.sheriffCommission.findMany.mockResolvedValue([
        {
          id: 'c1', level: 'COUNTRY', status: 'ACTIVE', isCaretaker: false,
          termStartAt: new Date(), termEndsAt: new Date(Date.now() + 864e5),
          commissionRef: 'OI-C-1', certificationRef: 'OI-R-1',
          user: { id: 'u-sheriff', handle: 'devuser', profile: { displayName: 'Dev', avatarUrl: null } },
        },
        {
          id: 'c2', level: 'COUNTRY', status: 'ACTIVE', isCaretaker: true,
          termStartAt: new Date(), termEndsAt: new Date(Date.now() + 864e5),
          commissionRef: 'OI-C-2', certificationRef: null,
          user: { id: 'u-caretaker', handle: 'temp', profile: null },
        },
      ]);
      prisma.communityElection.findMany
        .mockResolvedValueOnce([ // open elections — with public candidacies
          {
            id: 'e1', level: 'COUNTRY', status: 'VOTING', kind: 'REGULAR', seats: 1,
            candidacies: [
              { statement: 'Vote for me', user: { handle: 'cand1', profile: { displayName: 'Cand One' } } },
            ],
          },
        ])
        .mockResolvedValueOnce([ // certified results
          {
            id: 'e0', level: 'COUNTRY', status: 'CERTIFIED', kind: 'RECALL', seats: 1,
            resultRef: 'OI-R-OLD', certifiedAt: new Date(), tallySnapshot: { counts: { RECALL: 9, RETAIN: 3 } },
            commissions: [],
            recallPetition: {
              petitionRef: 'OI-P-9', reason: 'misconduct',
              commission: { commissionRef: 'OI-C-9', user: { handle: 'oldsheriff' } },
            },
          },
        ]);
      prisma.recallPetition.findMany.mockResolvedValue([
        {
          id: 'p1', petitionRef: 'OI-P-1', level: 'COUNTRY', status: 'COLLECTING',
          reason: 'x', threshold: 25, closesAt: new Date(), qualifiedAt: null,
          _count: { signatures: 4 },
          commission: { commissionRef: 'OI-C-1', level: 'COUNTRY', user: { handle: 'devuser' } },
          election: null,
        },
      ]);
      const out = await s.jurisdictions({ countryId: 'ng' });
      expect(out.commissions[0].badge).toBe('ELECTED');
      expect(out.commissions[1].badge).toBe('CARETAKER');
      expect(out.commissions[0].holder.id).toBe('u-sheriff');
      expect(out.elections[0].candidacies[0]).toMatchObject({ handle: 'cand1', statement: 'Vote for me' });
      expect(out.results[0].recall).toMatchObject({
        petitionRef: 'OI-P-9', sheriffHandle: 'oldsheriff',
        choices: { RECALL: 9, RETAIN: 3 },
      });
      expect(out.petitions[0]).toMatchObject({ petitionRef: 'OI-P-1', signatureCount: 4, threshold: 25 });
    });
  });

  describe('end-of-commission ritual', () => {
    const comm = (over: Partial<SheriffCommission> = {}): SheriffCommission => ({
      id: 'c1', userId: 'u9', electionId: 'e1', level: 'LOCALITY', countryId: 'ng',
      adminAreaId: 'lagos-state', localityId: 'lagos', status: 'REVOKED',
      termStartAt: new Date(NOW - 30 * DAY), termEndsAt: new Date(NOW + 60 * DAY),
      appointedById: 'admin-1', revokedById: null, revokedAt: null, revokeReason: null,
      suspendedById: null, suspendedAt: null, suspendReason: null,
      resignedAt: null, resignReason: null, isCaretaker: false,
      commissionRef: 'OI-C-TEST-0001', certificationRef: null,
      caretakerJustification: null, followUpElectionId: null,
      createdAt: new Date(NOW - 30 * DAY),
      ...over,
    });

    it('hands pending cases back, audits the end, notifies the holder — no vacancy while covered', async () => {
      const { s, prisma } = svc();
      prisma.sheriffAction.findMany.mockResolvedValue([{ caseId: 'case-1' }, { caseId: 'case-2' }]);
      prisma.moderationCase.findMany.mockResolvedValue([{ id: 'case-1' }, { id: 'case-2' }]);
      prisma.sheriffCommission.findFirst.mockResolvedValue({ id: 'other-comm' }); // seat still covered
      const out = await s.finishCommissionEnd('admin-1', comm(), 'REVOKED', { reason: 'abuse of office' });
      expect(out.pendingCaseIds).toEqual(['case-1', 'case-2']);
      const audits = prisma.auditLog.create.mock.calls.map((c) => c[0].data);
      expect(audits[0].action).toBe('governance.commission_ended');
      expect(audits[0].metadata.pendingCaseIds).toEqual(['case-1', 'case-2']);
      expect(audits.map((a) => a.action)).not.toContain('governance.succession_required');
      // The holder hears it through the outbox → relay → dispatcher.
      expect(prisma.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          eventType: 'governance.commission_ended',
          payload: expect.objectContaining({ audience: 'users', userIds: ['u9'] }),
        }),
      }));
    });

    it('fires the succession workflow when the seat is left vacant', async () => {
      const { s, prisma } = svc();
      await s.finishCommissionEnd('admin-1', comm({ status: 'RESIGNED' }), 'RESIGNED', { reason: 'moving away' });
      const actions = prisma.auditLog.create.mock.calls.map((c) => c[0].data.action);
      expect(actions).toEqual(expect.arrayContaining(['governance.commission_ended', 'governance.succession_required']));
      // Succession alarm → electoral_admins audience, resolved by the relay.
      expect(prisma.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          eventType: 'governance.admin_alarm',
          payload: expect.objectContaining({ audience: 'electoral_admins', title: expect.stringMatching(/vacant/i) }),
        }),
      }));
    });
  });

  describe('recall elections (PROMPT 16)', () => {
    const recallElection = (over: Partial<CommunityElection> = {}) =>
      election({ kind: 'RECALL', recallPetitionId: 'p1', ...over });
    const petitionerCommission = (over: Record<string, unknown> = {}) => ({
      id: 'comm-1', userId: 'sheriff-1', status: 'ACTIVE', isCaretaker: false,
      level: 'ADMIN_AREA', countryId: 'ng', adminAreaId: 'lagos-state', localityId: null,
      commissionRef: 'OI-C-RECALL01',
      termStartAt: new Date(NOW - 30 * DAY), termEndsAt: new Date(NOW + 60 * DAY),
      ...over,
    });
    const recallTallyReady = (s: ElectionsService, prisma: ReturnType<typeof makePrisma>, counts: Record<string, number>) => {
      const e = recallElection({ status: 'TALLYING' });
      prisma.communityElection.findUnique.mockResolvedValue(
        recallElection({ status: 'TALLYING', tallySnapshot: snap(s, e, counts) }));
      prisma.electionBallot.groupBy.mockResolvedValue(
        Object.entries(counts).map(([recallChoice, n]) => ({ recallChoice, _count: { _all: n } })));
      prisma.recallPetition.findUnique.mockResolvedValue({
        id: 'p1', petitionRef: 'OI-P-REC12345', commissionId: 'comm-1',
      });
      prisma.sheriffCommission.findUnique.mockResolvedValue(petitionerCommission());
      prismaTx = { communityElection: { update: jest.fn() }, recallPetition: { update: jest.fn() },
        sheriffCommission: { update: jest.fn().mockResolvedValue({}) } };
    };

    it('a recall ballot carries a choice, never a candidacy', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(recallElection());
      eligibleUser(prisma);
      const out = await s.vote('u1', 'e1', { recallChoice: 'RECALL' });
      expect(out.cast).toBe(true);
      const ballot = prisma.electionBallot.create.mock.calls[0][0].data;
      expect(ballot.recallChoice).toBe('RECALL');
      expect(ballot.candidacyId).toBeNull();
      // no candidacy validation happens on a recall
      expect(prisma.electionCandidacy.findFirst).not.toHaveBeenCalled();
    });

    it('rejects mismatched ballot shapes on both election kinds', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(recallElection());
      eligibleUser(prisma);
      await expect(s.vote('u1', 'e1', { candidacyId: 'c1' })).rejects.toThrow(BadRequestException);
      const { s: s2, prisma: p2 } = svc();
      p2.communityElection.findUnique.mockResolvedValue(election());
      await expect(s2.vote('u1', 'e1', { recallChoice: 'RECALL' })).rejects.toThrow(BadRequestException);
    });

    it('nominations are refused on a recall election', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(recallElection({ status: 'NOMINATIONS' }));
      await expect(s.nominate('u1', 'e1')).rejects.toThrow(/no candidacies/i);
    });

    it('the recount keys on recall choice, not candidacy', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(recallElection());
      prisma.electionBallot.groupBy.mockResolvedValue([
        { recallChoice: 'RECALL', _count: { _all: 7 } },
        { recallChoice: 'RETAIN', _count: { _all: 3 } },
      ]);
      const counts = await s.recount('e1');
      expect(counts).toEqual({ RECALL: 7, RETAIN: 3 });
      expect(prisma.electionBallot.groupBy.mock.calls[0][0].by).toEqual(['recallChoice']);
    });

    it('certifying a passing recall revokes the commission and closes the petition', async () => {
      const { s, prisma } = svc();
      recallTallyReady(s, prisma, { RECALL: 7, RETAIN: 3 });
      const out = await s.certify(admin, 'e1') as { recalled: boolean; resultRef: string };
      expect(out.recalled).toBe(true);
      expect(out.resultRef).toMatch(/^OI-R-/);
      const tx = prismaTx as { sheriffCommission: { update: jest.Mock }; recallPetition: { update: jest.Mock } };
      expect(tx.sheriffCommission.update.mock.calls[0][0].data.status).toBe('REVOKED');
      expect(tx.sheriffCommission.update.mock.calls[0][0].data.revokeReason).toMatch(/recall/i);
      expect(tx.recallPetition.update.mock.calls[0][0].data.status).toBe('COMPLETED');
      const actions = prisma.auditLog.create.mock.calls.map((c) => c[0].data.action);
      expect(actions).toContain('governance.recall_certified');
      // the end ritual runs — successor election needed
      expect(actions).toContain('governance.commission_ended');
    });

    it('a failed recall retains the sheriff — no commission write, petition still completes', async () => {
      const { s, prisma } = svc();
      recallTallyReady(s, prisma, { RECALL: 3, RETAIN: 7 });
      const out = await s.certify(admin, 'e1') as { recalled: boolean };
      expect(out.recalled).toBe(false);
      const tx = prismaTx as { sheriffCommission: { update: jest.Mock } };
      expect(tx.sheriffCommission.update).not.toHaveBeenCalled();
      const audits = prisma.auditLog.create.mock.calls.map((c) => c[0].data);
      const cert = audits.find((a) => a.action === 'governance.recall_certified');
      expect(cert.metadata.recalled).toBe(false);
    });

    it('exactly at the approval bar the incumbent is retained — strict majority by default', async () => {
      const { s, prisma } = svc();
      recallTallyReady(s, prisma, { RECALL: 5, RETAIN: 5 });
      const out = await s.certify(admin, 'e1') as { recalled: boolean };
      expect(out.recalled).toBe(false);
    });
  });

  describe('PROMPT 18 — election overrides (global tier only)', () => {
    const globalAdmin = { id: 'g-1', role: 'PLATFORM_ADMIN' as const };
    const certifiedWithCommission = () => ({
      ...election({ status: 'CERTIFIED', certifiedAt: new Date(NOW - DAY), resultRef: 'OI-RR-1' }),
      commissions: [
        { id: 'c1', status: 'ACTIVE', userId: 'u-winner', level: 'ADMIN_AREA',
          countryId: 'ng', adminAreaId: 'lagos-state', localityId: null,
          termEndsAt: new Date(NOW + 30 * DAY) },
      ],
    });

    it('global admin voids a certified election — override recorded, history intact, commission revoked', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(certifiedWithCommission());
      const out = await s.override(globalAdmin, 'e1', { reason: 'certified on fabricated rolls', policyRef: 'art.xii.sec.4' }) as {
        overridden: boolean; overrideRef: string; previousStatus: string; revokedCommissionIds: string[];
      };
      expect(out.overridden).toBe(true);
      expect(out.overrideRef).toMatch(/^OI-V-/);
      expect(out.previousStatus).toBe('CERTIFIED');
      expect(out.revokedCommissionIds).toEqual(['c1']);

      // The election record is never rewritten — status flips to
      // OVERRIDDEN; certifiedAt / resultRef / tally are left untouched.
      const upd = prisma.communityElection.update.mock.calls[0][0];
      expect(upd.data.status).toBe('OVERRIDDEN');
      expect(upd.data).not.toHaveProperty('certifiedAt');
      expect(upd.data).not.toHaveProperty('resultRef');
      expect(upd.data).not.toHaveProperty('tallySnapshot');

      // The override row is the complete intervention record.
      const row = prisma.electionOverride.create.mock.calls[0][0].data;
      expect(row.overrideRef).toBe(out.overrideRef);
      expect(row.adminId).toBe('g-1');
      expect(row.reason).toBe('certified on fabricated rolls');
      expect(row.policyRef).toBe('art.xii.sec.4');
      expect(row.previousState.status).toBe('CERTIFIED');
      expect(row.previousState.resultRef).toBe('OI-RR-1');
      expect(row.newState.status).toBe('OVERRIDDEN');
      expect(row.newState.revokedCommissionIds).toEqual(['c1']);

      // Minted commissions end through the normal ritual — never a silent delete.
      expect(prisma.sheriffCommission.update.mock.calls[0][0].data.status).toBe('REVOKED');
      const actions = prisma.auditLog.create.mock.calls.map((c) => c[0].data.action);
      expect(actions).toContain('governance.election_overridden');
      expect(actions).toContain('governance.commission_ended');
    });

    it('an open-phase election can be voided too — open challenges close as rejected', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue({
        ...election({ status: 'VOTING' }), commissions: [],
      });
      await s.override(globalAdmin, 'e1', { reason: 'integrity failure', policyRef: 'art.xii.sec.4' });
      expect(prisma.electionChallenge.updateMany.mock.calls[0][0].data.status).toBe('REJECTED');
    });

    it('ELECTORAL_ADMIN cannot override — exceptional tier only (service-level check)', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(certifiedWithCommission());
      await expect(s.override(admin, 'e1', { reason: 'x', policyRef: 'art.xii' }))
        .rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('ordinary users (incl. commission-holding sheriffs) cannot override', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue(certifiedWithCommission());
      await expect(s.override({ id: 'u-1', role: 'USER' }, 'e1', { reason: 'x', policyRef: 'p' }))
        .rejects.toBeInstanceOf(ForbiddenException);
    });

    it('a terminal election cannot be overridden again', async () => {
      const { s, prisma } = svc();
      prisma.communityElection.findUnique.mockResolvedValue({ ...election({ status: 'OVERRIDDEN' }), commissions: [] });
      await expect(s.override(globalAdmin, 'e1', { reason: 'x', policyRef: 'p' }))
        .rejects.toBeInstanceOf(ConflictException);
    });

    it('the override register lists interventions with admin + election context', async () => {
      const { s, prisma } = svc();
      prisma.electionOverride.findMany.mockResolvedValue([{
        id: 'ov-1', overrideRef: 'OI-V-AB12CD34', action: 'VOID',
        reason: 'r', policyRef: 'art.xii', previousState: { status: 'CERTIFIED' },
        newState: { status: 'OVERRIDDEN' }, createdAt: new Date(),
        admin: { handle: 'super' }, election: { id: 'e1', name: 'x', level: 'COUNTRY', status: 'OVERRIDDEN', kind: 'REGULAR', resultRef: 'OI-RR-1' },
      }]);
      const out = await s.listOverrides();
      expect(out[0].overrideRef).toBe('OI-V-AB12CD34');
      expect(out[0].admin.handle).toBe('super');
      expect(out[0].election.status).toBe('OVERRIDDEN');
    });

    it('governanceAudit scopes the platform audit log to the governance.* slice', async () => {
      const { s, prisma } = svc();
      prisma.auditLog.findMany.mockResolvedValue([{
        id: 'a1', action: 'governance.election_overridden', targetType: 'ELECTION',
        targetId: 'e1', metadata: {}, createdAt: new Date(), actor: { handle: 'super' },
      }]);
      const out = await s.governanceAudit({});
      expect(prisma.auditLog.findMany.mock.calls[0][0].where.action).toEqual({ startsWith: 'governance.' });
      expect(out.items[0].actor?.handle).toBe('super');
    });
  });
});
