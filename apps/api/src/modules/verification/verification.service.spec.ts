import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { VerificationService } from './verification.service';

/**
 * VerificationService tested in isolation — PrismaService is mocked, so the
 * module proves its own logic without a database.
 */
describe('VerificationService', () => {
  let service: VerificationService;
  let prisma: {
    intelReport: { findFirst: jest.Mock };
    intelConfirmation: { upsert: jest.Mock; count: jest.Mock; deleteMany: jest.Mock };
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      intelReport: { findFirst: jest.fn() },
      intelConfirmation: {
        upsert: jest.fn(),
        count: jest.fn(),
        deleteMany: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    const module = await Test.createTestingModule({
      providers: [VerificationService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = module.get(VerificationService);
  });

  it('confirms once per user and reports the confirmation count', async () => {
    prisma.intelReport.findFirst.mockResolvedValue({ id: 'r1', verificationStatus: 'UNVERIFIED' });
    prisma.intelConfirmation.upsert.mockResolvedValue({ id: 'c1', reportId: 'r1', userId: 'u1' });
    prisma.intelConfirmation.count.mockResolvedValue(7);

    const result = await service.confirm('u1', 'OI-2026-0001');

    expect(prisma.intelConfirmation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { reportId_userId: { reportId: 'r1', userId: 'u1' } },
      }),
    );
    expect(result.confirmations).toBe(7);
  });

  it('404s when confirming a missing report', async () => {
    prisma.intelReport.findFirst.mockResolvedValue(null);
    await expect(service.confirm('u1', 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('records a decision and writes an outbox event in one transaction', async () => {
    prisma.intelReport.findFirst.mockResolvedValue({ id: 'r1', verificationStatus: 'UNVERIFIED' });
    const tx = {
      verificationDecision: { create: jest.fn().mockResolvedValue({ id: 'd1' }) },
      intelReport: { update: jest.fn() },
      outboxEvent: { create: jest.fn() },
    };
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

  it('rejects a no-op status transition', async () => {
    prisma.intelReport.findFirst.mockResolvedValue({ id: 'r1', verificationStatus: 'VERIFIED' });
    await expect(service.decide('mod1', 'r1', 'VERIFIED', 'again')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
