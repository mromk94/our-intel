import {
  BadRequestException, ConflictException, ForbiddenException, NotFoundException,
} from '@nestjs/common';
import { AccountabilityService } from './accountability.service';
import { GovernanceService } from './governance.service';

const NOW = Date.now();
const DAY = 864e5;
const reviewer = { id: 'rev-1', role: 'ELECTORAL_ADMIN' as const };
const otherReviewer = { id: 'rev-2', role: 'ELECTORAL_ADMIN' as const };

const commission = (over: Record<string, unknown> = {}) => ({
  id: 'comm-1', userId: 'sheriff-1', status: 'ACTIVE', isCaretaker: false,
  termEndsAt: new Date(NOW + 30 * DAY), commissionRef: 'OI-C-TEST1234',
  level: 'COUNTRY', countryId: 'ng', adminAreaId: null, localityId: null,
  ...over,
});

const complaint = (over: Record<string, unknown> = {}) => ({
  id: 'k1', complaintRef: 'OI-K-AB12CD34', complainantId: 'u-complainant',
  commissionId: 'comm-1', level: 'COUNTRY', countryId: 'ng',
  adminAreaId: null, localityId: null,
  category: 'ABUSE_OF_AUTHORITY', description: 'abused powers',
  evidence: 'screenshot links', status: 'FILED',
  reviewerId: null, accusedResponse: null, respondedAt: null,
  decision: null, decisionNote: null, decidedAt: null, createdAt: new Date(),
  commission: { userId: 'sheriff-1', commissionRef: 'OI-C-TEST1234' },
  ...over,
});

const petition = (over: Record<string, unknown> = {}) => ({
  id: 'p1', petitionRef: 'OI-P-AB12CD34', commissionId: 'comm-1',
  initiatorId: 'u-init', level: 'COUNTRY', countryId: 'ng',
  adminAreaId: null, localityId: null, reason: 'lost community trust',
  threshold: 3, status: 'COLLECTING',
  opensAt: new Date(NOW - DAY), closesAt: new Date(NOW + 14 * DAY),
  qualifiedAt: null, createdAt: new Date(NOW - DAY),
  commission: { userId: 'sheriff-1', status: 'ACTIVE' },
  _count: { signatures: 1 },
  ...over,
});

const makePrisma = () => ({
  sheriffComplaint: {
    create: jest.fn((d: { data: Record<string, unknown> }) =>
      Promise.resolve({ status: 'FILED', decision: null, decidedAt: null, createdAt: new Date(), ...d.data })),
    findUnique: jest.fn(), findFirst: jest.fn().mockResolvedValue(null),
    findMany: jest.fn().mockResolvedValue([]), update: jest.fn((d: { data: Record<string, unknown> }) => Promise.resolve(d.data)),
  },
  recallPetition: {
    create: jest.fn((d: { data: Record<string, unknown> }) =>
      Promise.resolve({ status: 'COLLECTING', createdAt: new Date(), ...d.data, _count: { signatures: 1 } })),
    findUnique: jest.fn(), findFirst: jest.fn().mockResolvedValue(null),
    findMany: jest.fn().mockResolvedValue([]),
    update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  recallSignature: {
    create: jest.fn().mockResolvedValue({ id: 'sig-1' }),
    findUnique: jest.fn().mockResolvedValue(null),
  },
  sheriffCommission: {
    findUnique: jest.fn(), update: jest.fn((d: { data: Record<string, unknown> }) => Promise.resolve(d.data)),
  },
  communityElection: { create: jest.fn().mockResolvedValue({ id: 'e1' }), findMany: jest.fn().mockResolvedValue([]) },
  user: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn() },
  platformConfig: { findUnique: jest.fn().mockResolvedValue(null) },
  auditLog: { create: jest.fn().mockResolvedValue({}) },
  outboxEvent: { create: jest.fn().mockResolvedValue({}) },
  $transaction: jest.fn().mockImplementation((fn: (tx: unknown) => unknown) => {
    const p = prismaMockRef();
    return fn(p);
  }),
});

let prismaMockRef: () => ReturnType<typeof makePrisma>;

const svc = () => {
  const prisma = makePrisma();
  prismaMockRef = () => prisma;
  const gov = {
    assertVoterFloor: jest.fn().mockResolvedValue(undefined),
  };
  const dispatch = { notify: jest.fn().mockResolvedValue(null) };
  const s = new AccountabilityService(
    prisma as never, gov as unknown as GovernanceService,
  );
  return { s, prisma, gov, dispatch };
};

describe('AccountabilityService — complaints', () => {
  it('files a complaint with a minted reference + jurisdiction snapshot', async () => {
    const { s, prisma } = svc();
    prisma.sheriffCommission.findUnique.mockResolvedValue(commission());
    const out = await s.fileComplaint('u-complainant', {
      commissionId: 'comm-1', category: 'RETALIATION',
      description: 'targeted me after criticism', evidence: 'case links',
    });
    const data = prisma.sheriffComplaint.create.mock.calls[0][0].data;
    expect(data.complaintRef).toMatch(/^OI-K-[0-9A-F]{8}$/);
    expect(data.level).toBe('COUNTRY');
    expect(data.countryId).toBe('ng');
    expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('governance.complaint_filed');
    expect(out.complaint.status).toBe('FILED');
  });

  it('refuses a complaint against your own commission', async () => {
    const { s, prisma } = svc();
    prisma.sheriffCommission.findUnique.mockResolvedValue(commission());
    await expect(s.fileComplaint('sheriff-1', {
      commissionId: 'comm-1', category: 'HARASSMENT', description: 'x',
    })).rejects.toThrow(BadRequestException);
  });

  it('deduplicates an open complaint of the same category', async () => {
    const { s, prisma } = svc();
    prisma.sheriffCommission.findUnique.mockResolvedValue(commission());
    prisma.sheriffComplaint.findFirst.mockResolvedValue({ id: 'k0' });
    await expect(s.fileComplaint('u-complainant', {
      commissionId: 'comm-1', category: 'RETALIATION', description: 'x',
    })).rejects.toThrow(ConflictException);
  });

  it('the accused view withholds complainant identity and evidence', async () => {
    const { s, prisma } = svc();
    await s.complaintsAgainstMe('sheriff-1');
    const select = prisma.sheriffComplaint.findMany.mock.calls[0][0].select;
    expect(select).not.toHaveProperty('evidence');
    expect(select).not.toHaveProperty('complainant');
    expect(select).not.toHaveProperty('complainantId');
    // The response channel is scoped to the caller's own commissions.
    expect(prisma.sheriffComplaint.findMany.mock.calls[0][0].where)
      .toEqual({ commission: { userId: 'sheriff-1' } });
  });

  it('the accused can respond only while the channel is open', async () => {
    const { s, prisma } = svc();
    prisma.sheriffComplaint.findUnique.mockResolvedValue(complaint({ status: 'AWAITING_RESPONSE' }));
    const out = await s.respondToComplaint('sheriff-1', 'k1', 'my account of events');
    expect(out.complaint.status).toBe('UNDER_REVIEW');
    expect(out.complaint.accusedResponse).toBe('my account of events');
  });

  it('refuses a response before the channel opens or from a non-accused', async () => {
    const { s, prisma } = svc();
    prisma.sheriffComplaint.findUnique.mockResolvedValue(complaint({ status: 'UNDER_REVIEW' }));
    await expect(s.respondToComplaint('sheriff-1', 'k1', 'x')).rejects.toThrow(ConflictException);
    prisma.sheriffComplaint.findUnique.mockResolvedValue(
      complaint({ status: 'AWAITING_RESPONSE', commission: { userId: 'other' } }));
    await expect(s.respondToComplaint('sheriff-1', 'k1', 'x')).rejects.toThrow(NotFoundException);
  });

  it('independence: the accused can never review or decide their own complaint', async () => {
    const { s, prisma } = svc();
    const accused = { id: 'sheriff-1', role: 'ELECTORAL_ADMIN' as const };
    prisma.sheriffComplaint.findUnique.mockResolvedValue(complaint());
    await expect(s.claimComplaint(accused, 'k1')).rejects.toThrow(ForbiddenException);
    prisma.sheriffComplaint.findUnique.mockResolvedValue(complaint());
    await expect(s.decideComplaint(accused, 'k1', { outcome: 'DISMISSED', note: 'n' }))
      .rejects.toThrow(ForbiddenException);
  });

  it('independence: the complainant can never decide their own filing', async () => {
    const { s, prisma } = svc();
    const filer = { id: 'u-complainant', role: 'ELECTORAL_ADMIN' as const };
    prisma.sheriffComplaint.findUnique.mockResolvedValue(complaint());
    await expect(s.claimComplaint(filer, 'k1')).rejects.toThrow(ForbiddenException);
  });

  it('a claimed complaint cannot be claimed by a second reviewer', async () => {
    const { s, prisma } = svc();
    prisma.sheriffComplaint.findUnique.mockResolvedValue(complaint({ reviewerId: 'rev-1', status: 'UNDER_REVIEW' }));
    await expect(s.claimComplaint(otherReviewer, 'k1')).rejects.toThrow(ConflictException);
  });

  it('deciding requires an explanatory note and audits the outcome', async () => {
    const { s, prisma } = svc();
    prisma.sheriffComplaint.findUnique.mockResolvedValue(complaint({ status: 'UNDER_REVIEW' }));
    await expect(s.decideComplaint(reviewer, 'k1', { outcome: 'SUBSTANTIATED', note: '' }))
      .rejects.toThrow(BadRequestException);
    const out = await s.decideComplaint(reviewer, 'k1', { outcome: 'SUBSTANTIATED', note: 'confirmed via action log' });
    expect(out.complaint.status).toBe('SUBSTANTIATED');
    expect(prisma.auditLog.create.mock.calls.at(-1)![0].data.action).toBe('governance.complaint_decided');
  });
});

describe('AccountabilityService — recall petitions', () => {
  it('opens a petition with a frozen charter threshold; the initiator auto-signs', async () => {
    const { s, prisma, gov } = svc();
    prisma.sheriffCommission.findUnique.mockResolvedValue(commission());
    const out = await s.openPetition('u-init', { commissionId: 'comm-1', reason: 'repeated abuse' });
    const data = prisma.recallPetition.create.mock.calls[0][0].data as {
      petitionRef: string; threshold: number; signatures: { create: { signerId: string } };
    };
    expect(data.petitionRef).toMatch(/^OI-P-[0-9A-F]{8}$/);
    expect(data.threshold).toBe(25); // governance.recallPetitionThreshold default
    expect(data.signatures.create.signerId).toBe('u-init');
    expect(gov.assertVoterFloor).toHaveBeenCalled();
    expect(out.petition.status).toBe('COLLECTING');
  });

  it('refuses petitions against caretakers, dead commissions and your own office', async () => {
    const { s, prisma } = svc();
    prisma.sheriffCommission.findUnique.mockResolvedValue(commission({ isCaretaker: true }));
    await expect(s.openPetition('u-init', { commissionId: 'comm-1', reason: 'x' }))
      .rejects.toThrow(BadRequestException);
    prisma.sheriffCommission.findUnique.mockResolvedValue(commission({ status: 'REVOKED' }));
    await expect(s.openPetition('u-init', { commissionId: 'comm-1', reason: 'x' }))
      .rejects.toThrow(ConflictException);
    prisma.sheriffCommission.findUnique.mockResolvedValue(commission());
    await expect(s.openPetition('sheriff-1', { commissionId: 'comm-1', reason: 'x' }))
      .rejects.toThrow(BadRequestException);
  });

  it('one live petition per commission', async () => {
    const { s, prisma } = svc();
    prisma.sheriffCommission.findUnique.mockResolvedValue(commission());
    prisma.recallPetition.findFirst.mockResolvedValue({ id: 'p0', petitionRef: 'OI-P-OLD1234' });
    await expect(s.openPetition('u-init', { commissionId: 'comm-1', reason: 'x' }))
      .rejects.toThrow(/already live/);
  });

  it('the accused cannot sign their own recall petition', async () => {
    const { s, prisma } = svc();
    prisma.recallPetition.findUnique.mockResolvedValue(petition());
    await expect(s.signPetition('sheriff-1', 'p1')).rejects.toThrow(ForbiddenException);
    expect(prisma.recallSignature.create).not.toHaveBeenCalled();
  });

  it('signers are eligibility-checked and one-signature-per-member enforced', async () => {
    const { s, prisma, gov } = svc();
    prisma.recallPetition.findUnique.mockResolvedValue(petition());
    const out = await s.signPetition('u-signer', 'p1');
    expect(gov.assertVoterFloor).toHaveBeenCalledWith('u-signer', expect.objectContaining({ countryId: 'ng' }), 30);
    expect(out.signatureCount).toBe(2);
    expect(out.qualified).toBe(false);
  });

  it('reaching the threshold qualifies the petition and schedules the recall election', async () => {
    const { s, prisma } = svc();
    prisma.recallPetition.findUnique.mockResolvedValue(petition({ _count: { signatures: 2 } }));
    const out = await s.signPetition('u-signer', 'p1');
    expect(out.qualified).toBe(true);
    // Petition → QUALIFIED inside a transaction, recall election minted on the same node.
    const moved = prisma.recallPetition.updateMany.mock.calls[0][0];
    expect(moved.data.status).toBe('QUALIFIED');
    const created = prisma.communityElection.create.mock.calls[0][0].data;
    expect(created.kind).toBe('RECALL');
    expect(created.recallPetitionId).toBe('p1');
    expect(created.countryId).toBe('ng');
    expect(created.publishedAt).toBeTruthy();
    expect(created.createdById).toBe('u-init');
  });

  it('a closed window or terminal petition refuses signatures', async () => {
    const { s, prisma } = svc();
    prisma.recallPetition.findUnique.mockResolvedValue(
      petition({ closesAt: new Date(NOW - DAY) }));
    await expect(s.signPetition('u-signer', 'p1')).rejects.toThrow(ConflictException);
    prisma.recallPetition.findUnique.mockResolvedValue(petition({ status: 'QUALIFIED' }));
    await expect(s.signPetition('u-signer', 'p1')).rejects.toThrow(ConflictException);
  });

  it('lapses petitions whose window closed below threshold', async () => {
    const { s, prisma } = svc();
    prisma.recallPetition.findMany.mockResolvedValue([
      { id: 'p1', petitionRef: 'OI-P-X', threshold: 5, _count: { signatures: 2 } },
    ]);
    const n = await s.lapseDuePetitions(new Date());
    expect(n).toBe(1);
    expect(prisma.recallPetition.updateMany.mock.calls[0][0].data.status).toBe('LAPSED');
    expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('governance.recall_petition_lapsed');
  });
});

describe('AccountabilityService — suspension review', () => {
  it('an independent reviewer reinstates a suspended commission', async () => {
    const { s, prisma } = svc();
    prisma.sheriffCommission.findUnique.mockResolvedValue(
      commission({ status: 'SUSPENDED', suspendedById: 'admin-9', suspendReason: 'credible evidence' }));
    const out = await s.reviewSuspension(reviewer, 'comm-1', { outcome: 'REINSTATED', note: 'evidence did not hold' });
    expect(out.commission.status).toBe('ACTIVE');
    expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('governance.suspension_reviewed');
  });

  it('the suspender can never review their own suspension', async () => {
    const { s, prisma } = svc();
    const suspender = { id: 'admin-9', role: 'PLATFORM_ADMIN' as const };
    prisma.sheriffCommission.findUnique.mockResolvedValue(
      commission({ status: 'SUSPENDED', suspendedById: 'admin-9' }));
    await expect(s.reviewSuspension(suspender, 'comm-1', { outcome: 'REINSTATED' }))
      .rejects.toThrow(ForbiddenException);
  });

  it('refuses review of a non-suspended commission and expired terms', async () => {
    const { s, prisma } = svc();
    prisma.sheriffCommission.findUnique.mockResolvedValue(commission());
    await expect(s.reviewSuspension(reviewer, 'comm-1', { outcome: 'UPHELD' }))
      .rejects.toThrow(ConflictException);
    prisma.sheriffCommission.findUnique.mockResolvedValue(
      commission({ status: 'SUSPENDED', suspendedById: 'admin-9', termEndsAt: new Date(NOW - DAY) }));
    await expect(s.reviewSuspension(reviewer, 'comm-1', { outcome: 'REINSTATED' }))
      .rejects.toThrow(ConflictException);
  });
});
