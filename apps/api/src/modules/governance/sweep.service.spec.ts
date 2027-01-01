import type { CommunityElection } from '@prisma/client';
import { AccountabilityService } from './accountability.service';
import { ElectionsService } from './elections.service';
import { GovernanceService } from './governance.service';
import { GovernanceSweepService } from './sweep.service';

const DAY = 864e5;
const NOW = Date.now();

const election = (over: Partial<CommunityElection> = {}): CommunityElection => ({
  id: 'e1', level: 'LOCALITY', countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos',
  seats: 1, status: 'SCHEDULED',
  nominationsOpenAt: new Date(NOW - DAY), nominationsCloseAt: new Date(NOW - 3600_000),
  votingOpenAt: new Date(NOW - 3600_000), votingCloseAt: new Date(NOW - 60_000),
  createdById: 'admin-1', tallySnapshot: null,
  certifiedById: null, certifiedAt: null, certifiedReviewerId: null, resultRef: null, cancelledReason: null,
  name: null, description: null, votingMethod: 'PLURALITY' as const, minParticipation: 0,
  tieBreak: 'EARLIEST_CANDIDACY' as const, termDays: null, challengeWindowHours: 48,
  challengesCloseAt: null, voterRules: null, candidateRules: null,
  publishedAt: null, publishedById: null,
  kind: 'REGULAR' as const, recallPetitionId: null,
  createdAt: new Date(NOW - 30 * DAY),
  ...over,
});

const makePrisma = () => ({
  communityElection: {
    findMany: jest.fn().mockResolvedValue([]),
    findFirst: jest.fn().mockResolvedValue(null),
    findUnique: jest.fn().mockResolvedValue({ kind: 'REGULAR' }),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  electionCandidacy: { count: jest.fn().mockResolvedValue(2) },
  electionBallot: { groupBy: jest.fn().mockResolvedValue([{ candidacyId: 'c1', _count: { _all: 4 } }]) },
  sheriffCommission: {
    findMany: jest.fn().mockResolvedValue([]),
    findFirst: jest.fn().mockResolvedValue(null),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  sheriffAction: { findMany: jest.fn().mockResolvedValue([]) },
  moderationCase: { findMany: jest.fn().mockResolvedValue([]) },
  geoFollow: { findMany: jest.fn().mockResolvedValue([]) },
  user: { findMany: jest.fn().mockResolvedValue([{ id: 'ea-1' }]) },
  platformConfig: { findUnique: jest.fn().mockResolvedValue(null) },
  auditLog: { create: jest.fn() },
  outboxEvent: { create: jest.fn().mockResolvedValue({}) },
});

const svc = () => {
  const prisma = makePrisma();
  const electionsDispatch = { notify: jest.fn().mockResolvedValue(null) };
  const elections = new ElectionsService(prisma as never, {} as unknown as GovernanceService,
    { assertPilotCountry: jest.fn() } as never);
  const accountability = { lapseDuePetitions: jest.fn().mockResolvedValue(0) };
  const dispatch = { notify: jest.fn().mockResolvedValue(null) };
  return {
    s: new GovernanceSweepService(prisma as never, elections, accountability as unknown as AccountabilityService,
      { enabled: () => true } as never),
    prisma, dispatch, electionsDispatch, accountability,
  };
};

describe('GovernanceSweepService — phase transitions', () => {
  it('opens nominations when the window arrives', async () => {
    const { s, prisma } = svc();
    prisma.communityElection.findMany
      .mockResolvedValueOnce([election({ status: 'SCHEDULED' })])  // toOpen
      .mockResolvedValue([]);                                      // subsequent queries
    await s.tick();
    const upd = prisma.communityElection.updateMany.mock.calls[0][0];
    expect(upd.where).toEqual({ id: 'e1', status: 'SCHEDULED' });
    expect(upd.data.status).toBe('NOMINATIONS');
    expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('governance.nominations_opened');
  });

  it('opens voting when candidacies exist', async () => {
    const { s, prisma } = svc();
    prisma.communityElection.findMany
      .mockResolvedValueOnce([])                                   // nothing to open
      .mockResolvedValueOnce([election({ status: 'NOMINATIONS' })])
      .mockResolvedValue([]);
    await s.tick();
    const upd = prisma.communityElection.updateMany.mock.calls[0][0];
    expect(upd.data.status).toBe('VOTING');
  });

  it('auto-cancels a nominations phase with no accepted candidacies', async () => {
    const { s, prisma } = svc();
    prisma.communityElection.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([election({ status: 'NOMINATIONS' })])
      .mockResolvedValue([]);
    prisma.electionCandidacy.count.mockResolvedValue(0);
    await s.tick();
    const upd = prisma.communityElection.updateMany.mock.calls[0][0];
    expect(upd.data.status).toBe('CANCELLED');
    expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('governance.election_auto_cancelled');
  });

  it('freezes the tally snapshot at voting close', async () => {
    const { s, prisma } = svc();
    prisma.communityElection.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([election({ status: 'VOTING' })]);
    await s.tick();
    const upd = prisma.communityElection.updateMany.mock.calls[0][0];
    expect(upd.data.status).toBe('TALLYING');
    const snap = upd.data.tallySnapshot;
    expect(snap.version).toBe('plurality-1.0');
    expect(snap.counts).toEqual({ c1: 4 });
    expect(snap.turnout).toBe(4);
    expect(snap.digest).toMatch(/^[0-9a-f]{64}$/);
    const audit = prisma.auditLog.create.mock.calls[0][0].data;
    expect(audit.action).toBe('governance.tally_frozen');
    expect(audit.metadata.digest).toBe(snap.digest);
  });

  it('is idempotent — a lost race writes nothing', async () => {
    const { s, prisma } = svc();
    prisma.communityElection.findMany
      .mockResolvedValueOnce([election({ status: 'SCHEDULED' })])
      .mockResolvedValue([]);
    prisma.communityElection.updateMany.mockResolvedValue({ count: 0 }); // lost the race
    await s.tick();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('expires commissions past their term and notifies the holder', async () => {
    const { s, prisma } = svc();
    prisma.sheriffCommission.findMany
      .mockResolvedValueOnce([{
        id: 'c1', userId: 'u9',
        level: 'LOCALITY', countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos',
      }]) // expireCommissions
      .mockResolvedValue([]);                            // caretaker follow-up scan
    await s.tick();
    expect(prisma.sheriffCommission.updateMany.mock.calls[0][0].data.status).toBe('EXPIRED');
    // The end ritual notifies the holder through the outbox → relay.
    expect(prisma.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'governance.commission_ended',
        payload: expect.objectContaining({ audience: 'users', userIds: ['u9'] }),
      }),
    }));
  });

  it('warns electoral admins when a caretaker has no successor election', async () => {
    const { s, prisma } = svc();
    prisma.sheriffCommission.findMany
      .mockResolvedValueOnce([])                                       // expireCommissions
      .mockResolvedValueOnce([{ id: 'ct-1', level: 'LOCALITY', termEndsAt: new Date() }]);
    await s.tick();
    expect(prisma.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'governance.admin_alarm',
        payload: expect.objectContaining({
          audience: 'electoral_admins',
          title: expect.stringMatching(/successor election/i),
        }),
      }),
    }));
  });

  it('never overlaps ticks (single-flight)', async () => {
    const { s, prisma } = svc();
    let release!: () => void;
    prisma.communityElection.findMany
      .mockImplementationOnce(() => new Promise((r) => { release = () => r([]); }))
      .mockResolvedValue([]);
    const t1 = s.tick();
    const t2 = s.tick(); // should return immediately
    release();
    await Promise.all([t1, t2]);
  });
});
