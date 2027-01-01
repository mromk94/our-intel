import { BadRequestException, ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { RateLimiter } from '../../common/rate-limit';
import { VerificationService } from './verification.service';

/**
 * VerificationService tested in isolation — Prisma + the rate limiter are
 * mocked, so the module proves its own logic without a database.
 */
describe('VerificationService', () => {
  let service: VerificationService;
  let prisma: {
    intelReport: { findFirst: jest.Mock; findUnique: jest.Mock };
    intelConfirmation: { upsert: jest.Mock; groupBy: jest.Mock; deleteMany: jest.Mock };
    intelEvidence: { groupBy: jest.Mock };
    verificationReview: { findFirst: jest.Mock; findUnique: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock };
    verificationDecision: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let limiter: { assertWithin: jest.Mock };

  const report = { id: 'r1', verificationStatus: 'UNVERIFIED', authorId: 'author-1' };

  function txMock(overrides: Record<string, unknown> = {}) {
    return {
      verificationDecision: { create: jest.fn().mockResolvedValue({ id: 'd1' }) },
      verificationReview: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'v1' }) },
      intelReport: { update: jest.fn() },
      outboxEvent: { create: jest.fn() },
          reputationEvent: { create: jest.fn() },
    civicContribution: {
      create: jest.fn(async ({ data }: any) => ({ ...data, id: 'cc-1', createdAt: new Date() })),
      findUnique: jest.fn(),
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
      update: jest.fn(),
    },
    reputationRule: { findMany: jest.fn(async () => []) },
    reputationFlag: { upsert: jest.fn() },
    intelPointTransaction: {
      create: jest.fn(async ({ data }: any) => ({ ...data, id: 'pt-1' })),
      findFirst: jest.fn(async () => null),
    },
    reputationAccount: {
      upsert: jest.fn(async ({ where }: any) => ({
        userId: where.userId, availablePoints: 0, lifetimeEarned: 0,
        currentStreak: 0, lastContributionAt: null, version: 0,
      })),
      update: jest.fn(async ({ data }: any) => data),
      updateMany: jest.fn(),
      findUnique: jest.fn(async () => null),
    },
      ...overrides,
    };
  }

  beforeEach(async () => {
    prisma = {
      intelReport: { findFirst: jest.fn().mockResolvedValue(report), findUnique: jest.fn() },
      intelConfirmation: {
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        groupBy: jest.fn().mockResolvedValue([{ type: 'FIRSTHAND_EYEWITNESS', _count: 2, _sum: { weight: 6 } }]),
        deleteMany: jest.fn(),
      },
      intelEvidence: { groupBy: jest.fn().mockResolvedValue([]) },
      verificationReview: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'v1' }),
        update: jest.fn(),
      },
      verificationDecision: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(txMock())),
    };
    limiter = { assertWithin: jest.fn().mockResolvedValue(undefined) };

    const module = await Test.createTestingModule({
      providers: [
        VerificationService,
        { provide: PrismaService, useValue: prisma },
        { provide: RateLimiter, useValue: limiter },
      ],
    }).compile();
    service = module.get(VerificationService);
  });

  it('confirms once per user — re-confirming updates type, never the count', async () => {
    await service.confirm('u1', 'OI-2026-0001', { type: 'FIRSTHAND_EYEWITNESS' });
    await service.confirm('u1', 'OI-2026-0001', { type: 'SECONDHAND_INFORMATION' });

    for (const call of prisma.intelConfirmation.upsert.mock.calls) {
      expect(call[0].where).toEqual({ reportId_userId: { reportId: 'r1', userId: 'u1' } });
    }
    // second call downgrades type + weight on the SAME row
    expect(prisma.intelConfirmation.upsert.mock.calls[1][0].update)
      .toEqual(expect.objectContaining({ type: 'SECONDHAND_INFORMATION', weight: 1 }));
    expect(prisma.intelConfirmation.upsert.mock.calls[0][0].create)
      .toEqual(expect.objectContaining({ type: 'FIRSTHAND_EYEWITNESS', weight: 3 }));
  });

  it('weights conflicting accounts negatively and queues a dispute review', async () => {
    let captured: ReturnType<typeof txMock> | undefined;
    prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) => {
      const tx = txMock();
      captured = tx;
      return fn(tx);
    });

    await service.confirm('u1', 'r1', { type: 'CONFLICTING_ACCOUNT' });

    expect(captured?.verificationReview.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ kind: 'DISPUTED_SIGNAL' }) }),
    );
    expect(prisma.intelConfirmation.upsert.mock.calls[0][0].create.weight).toBe(-1);
  });

  it('rejects self-confirmation', async () => {
    await expect(service.confirm('author-1', 'r1', {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.intelConfirmation.upsert).not.toHaveBeenCalled();
  });

  it('rate-limits confirmation bursts', async () => {
    limiter.assertWithin.mockRejectedValue(new HttpException({ code: 'RATE_LIMITED' }, 429));
    await expect(service.confirm('u1', 'r1', {})).rejects.toMatchObject({ status: 429 });
    expect(prisma.intelConfirmation.upsert).not.toHaveBeenCalled();
  });

  it('404s when confirming a missing report', async () => {
    prisma.intelReport.findFirst.mockResolvedValue(null);
    await expect(service.confirm('u1', 'nope', {})).rejects.toBeInstanceOf(NotFoundException);
  });

  it('records a decision and writes an outbox event in one transaction', async () => {
    const tx = txMock();
    prisma.$transaction.mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx));

    await service.decide('mod1', 'r1', 'CORROBORATED', 'two independent witnesses');

    expect(tx.verificationDecision.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ fromStatus: 'UNVERIFIED', toStatus: 'CORROBORATED' }),
      }),
    );
    expect(tx.outboxEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ eventType: 'intel.report.verification_changed' }),
      }),
    );
  });

  it('a DISPUTED decision opens an escalation review in the same tx', async () => {
    const tx = txMock();
    prisma.$transaction.mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx));

    await service.decide('mod1', 'r1', 'DISPUTED', 'conflicting credible accounts');

    expect(tx.verificationReview.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'DISPUTED_SIGNAL', priority: 15 }),
      }),
    );
  });

  it('rejects a no-op status transition', async () => {
    prisma.intelReport.findFirst.mockResolvedValue({ ...report, verificationStatus: 'VERIFIED' });
    await expect(service.decide('mod1', 'r1', 'VERIFIED', 'again')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('VERIFIED prices author + validator rewards — but never self-validation', async () => {
    const tx = txMock();
    prisma.$transaction.mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx));

    // Validator ≠ author: both rewards land.
    await service.decide('mod1', 'r1', 'VERIFIED', 'verified');
    const types = tx.civicContribution.create.mock.calls.map(
      (c: any) => `${c[0].data.contributionType}@${c[0].data.userId}`,
    );
    expect(types).toContain('REPORT_VALIDATED@author-1');
    expect(types).toContain('VALIDATION_CONFIRMED@mod1');
    // The validator reward is priced by the confirmed-accurate rule (8 IP).
    const validator = tx.civicContribution.create.mock.calls.find(
      (c: any) => c[0].data.contributionType === 'VALIDATION_CONFIRMED',
    );
    expect(validator![0].data.basePoints).toBe(8);

    // Self-validation: author validates their own report → no VALIDATION_CONFIRMED.
    tx.civicContribution.create.mockClear();
    await service.decide('author-1', 'r1', 'VERIFIED', 'self');
    const selfTypes = tx.civicContribution.create.mock.calls.map(
      (c: any) => c[0].data.contributionType,
    );
    expect(selfTypes).toContain('REPORT_VALIDATED');
    expect(selfTypes).not.toContain('VALIDATION_CONFIRMED');
  });

  it('explain returns plain-language reasons — never just a bare status', async () => {
    prisma.verificationDecision.findMany.mockResolvedValue([
      { fromStatus: 'UNVERIFIED', toStatus: 'CORROBORATED', rationale: 'two witnesses', createdAt: new Date(), decider: { handle: 'mod1', role: 'MODERATOR' } },
    ]);
    prisma.intelEvidence.groupBy.mockResolvedValue([{ status: 'ACCEPTED', _count: 2 }]);

    const out = await service.explain('r1');

    expect(out.verificationStatus).toBe('UNVERIFIED');
    expect(out.reasons.join(' ')).toContain('two witnesses');
    expect(out.reasons.join(' ')).toContain('2 firsthand eyewitness');
    expect(out.reasons.join(' ')).toContain('2 pieces of evidence accepted');
    expect(out.confirmations.weighted).toBe(6);
  });

  it('explain flags conflicting accounts for the reader', async () => {
    prisma.intelConfirmation.groupBy.mockResolvedValue([
      { type: 'CONFLICTING_ACCOUNT', _count: 1, _sum: { weight: -1 } },
    ]);
    const out = await service.explain('r1');
    expect(out.reasons.join(' ')).toContain('Conflicting accounts exist');
  });

  it('appeal creates a review row and dedupes per user', async () => {
    const created = await service.appeal('u9', 'r1', 'status is wrong — I was there');
    expect(prisma.verificationReview.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'APPEAL', notes: expect.stringContaining('by:u9') }),
      }),
    );
    expect(created.id).toBe('v1');

    prisma.verificationReview.findFirst.mockResolvedValue({ id: 'existing' });
    await expect(service.appeal('u9', 'r1', 'again')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('escalateIfSensitive queues elections/security/emergency only', async () => {
    let captured: ReturnType<typeof txMock> | undefined;
    prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) => {
      const tx = txMock();
      captured = tx;
      return fn(tx);
    });

    prisma.intelReport.findUnique.mockResolvedValue({ id: 'r1', category: { key: 'elections' } });
    await service.escalateIfSensitive('r1');
    expect(captured?.verificationReview.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ kind: 'SENSITIVE_CATEGORY', priority: 10 }) }),
    );

    captured = undefined;
    prisma.intelReport.findUnique.mockResolvedValue({ id: 'r1', category: { key: 'weather' } });
    await service.escalateIfSensitive('r1');
    expect(captured).toBeUndefined(); // never reached the escalation tx
  });

  it('resolveReview records the reviewer and rejects double-resolution', async () => {
    prisma.verificationReview.findUnique
      .mockResolvedValueOnce({ id: 'v1', status: 'PENDING' })
      .mockResolvedValueOnce({ id: 'v1', status: 'APPROVED' });

    await service.resolveReview('mod1', 'v1', { status: 'APPROVED', notes: 'checked' });
    expect(prisma.verificationReview.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'APPROVED', reviewerId: 'mod1' }),
      }),
    );

    await expect(service.resolveReview('mod1', 'v1', { status: 'REJECTED' }))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});
