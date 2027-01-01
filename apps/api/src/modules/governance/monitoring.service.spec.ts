import { GovernanceMonitoringService } from './monitoring.service';

const NOW = Date.now();
const MIN = 60e3;
const HOUR = 3600e3;
const DAY = 24 * HOUR;

const election = (over: Record<string, unknown> = {}) => ({
  id: 'e1', name: null, kind: 'REGULAR', status: 'VOTING', level: 'COUNTRY',
  countryId: 'ng', adminAreaId: null, localityId: null,
  nominationsOpenAt: new Date(NOW - 5 * DAY), nominationsCloseAt: new Date(NOW - 2 * DAY),
  votingOpenAt: new Date(NOW - DAY), votingCloseAt: new Date(NOW + DAY),
  challengesCloseAt: null, publishedAt: new Date(NOW - 6 * DAY),
  ...over,
});

const makePrisma = () => ({
  communityElection: {
    groupBy: jest.fn().mockResolvedValue([{ status: 'VOTING', _count: 2 }, { status: 'CERTIFIED', _count: 1 }]),
    findMany: jest.fn().mockResolvedValue([election()]),
  },
  electionChallenge: { count: jest.fn().mockResolvedValue(1) },
  sheriffCommission: {
    groupBy: jest.fn().mockResolvedValue([{ status: 'ACTIVE', _count: 3 }]),
    count: jest.fn().mockResolvedValue(2),
  },
  auditLog: { count: jest.fn().mockResolvedValue(4) },
  electionOverride: { count: jest.fn().mockResolvedValue(0) },
  electionParticipation: {
    groupBy: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
  },
  appeal: {
    count: jest.fn().mockResolvedValue(2),
    findFirst: jest.fn().mockResolvedValue({ createdAt: new Date(NOW - 30 * HOUR) }),
  },
  sheriffComplaint: {
    groupBy: jest.fn().mockResolvedValue([{ status: 'FILED', _count: 1 }, { status: 'UNDER_REVIEW', _count: 2 }]),
  },
  outboxEvent: {
    count: jest.fn().mockResolvedValue(0),
    findFirst: jest.fn().mockResolvedValue(null),
  },
});

const svc = () => {
  const prisma = makePrisma();
  const gate = { enabled: () => true, pilotCountries: jest.fn().mockResolvedValue(['ng']) };
  return { s: new GovernanceMonitoringService(prisma as never, gate as never), prisma };
};

describe('GovernanceMonitoringService — operational overview', () => {
  it('returns every monitored section with the gate state in force', async () => {
    const { s } = svc();
    const out = await s.overview();
    for (const key of ['generatedAt', 'gate', 'elections', 'commissions', 'integrity', 'appeals', 'complaints', 'outbox', 'audit']) {
      expect(out).toHaveProperty(key);
    }
    expect(out.gate).toEqual({ enabled: true, pilotCountries: ['ng'] });
    expect(out.elections.byStatus).toEqual({ VOTING: 2, CERTIFIED: 1 });
    expect(out.commissions.byStatus.ACTIVE).toBe(3);
    expect(out.appeals.open).toBe(2);
    expect(out.appeals.oldestOpenAgeHours).toBe(30);
    expect(out.complaints.byStatus).toEqual({ FILED: 1, UNDER_REVIEW: 2 });
    expect(out.audit.governanceActions24h).toBe(4);
  });

  it('flags a stalled transition — a due election the sweep never advanced', async () => {
    const { s, prisma } = svc();
    prisma.communityElection.findMany.mockResolvedValue([
      election({ status: 'VOTING', votingCloseAt: new Date(NOW - 10 * MIN) }),
    ]);
    const out = await s.overview();
    expect(out.elections.stalled).toHaveLength(1);
    expect(out.elections.stalled[0].id).toBe('e1');
  });

  it('a not-yet-due election is not stalled', async () => {
    const { s } = svc();
    const out = await s.overview();
    expect(out.elections.stalled).toHaveLength(0);
  });

  it('lists certification-pending elections with their waiting age', async () => {
    const { s, prisma } = svc();
    prisma.communityElection.findMany.mockResolvedValue([
      election({ status: 'TALLYING', votingCloseAt: new Date(NOW - 12 * HOUR), challengesCloseAt: new Date(NOW + DAY) }),
    ]);
    const out = await s.overview();
    expect(out.elections.certificationPending).toHaveLength(1);
    expect(out.elections.certificationPending[0].awaitingHours).toBe(12);
  });

  it('flags a participation spike — half the ballots landed in the last hour', async () => {
    const { s, prisma } = svc();
    prisma.electionParticipation.groupBy.mockResolvedValue([{ electionId: 'e1', _count: 30 }]);
    prisma.electionParticipation.count.mockResolvedValue(50);
    const out = await s.overview();
    expect(out.integrity.votingParticipationSpikes).toEqual([
      { electionId: 'e1', ballotsLastHour: 30, totalBallots: 50 },
    ]);
  });

  it('small counts never flag a spike', async () => {
    const { s, prisma } = svc();
    prisma.electionParticipation.groupBy.mockResolvedValue([{ electionId: 'e1', _count: 5 }]);
    prisma.electionParticipation.count.mockResolvedValue(50);
    const out = await s.overview();
    expect(out.integrity.votingParticipationSpikes).toEqual([]);
  });

  it('outbox section reports dead-lettered and lagging events', async () => {
    const { s, prisma } = svc();
    prisma.outboxEvent.count
      .mockResolvedValueOnce(3)   // pending
      .mockResolvedValueOnce(1)   // retrying
      .mockResolvedValueOnce(2);  // dead
    prisma.outboxEvent.findFirst.mockResolvedValue({ occurredAt: new Date(NOW - 30 * MIN) });
    const out = await s.overview();
    expect(out.outbox).toEqual({ pending: 3, retrying: 1, deadLettered: 2, oldestPendingAgeMinutes: 30 });
  });
});
