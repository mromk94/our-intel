import { BadRequestException, NotFoundException } from '@nestjs/common';
import { RewardsService } from './rewards.service';

const admin = { id: 'admin-1', role: 'PLATFORM_ADMIN', handle: 'super' } as never;

function makePrisma() {
  const tx = {
    intelPointTransaction: {
      create: jest.fn(async ({ data }: any) => ({ ...data, id: 'pt-1' })),
      findFirst: jest.fn(async () => null),
    },
    reputationAccount: {
      upsert: jest.fn(async ({ where }: any) => ({ userId: where.userId })),
      update: jest.fn(async ({ data }: any) => data),
      updateMany: jest.fn(),
    },
    auditLog: { create: jest.fn() },
  };
  return {
    tx,
    reputationRule: {
      findMany: jest.fn(async () => []),
      upsert: jest.fn(async ({ where, create }: any) => ({ key: where.key, ...create })),
    },
    reputationFlag: {
      findMany: jest.fn(async () => []),
      findUnique: jest.fn(),
      update: jest.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
    },
    user: { findUnique: jest.fn(async () => ({ id: 'u-1' })) },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
}

describe('RewardsService', () => {
  it('lists effective rules — defaults merged with DB overrides', async () => {
    const prisma = makePrisma();
    prisma.reputationRule.findMany.mockResolvedValue([
      { key: 'reward:REPORT_SUBMITTED', value: { baseReward: 9 }, updatedAt: new Date('2027-01-01') },
    ] as never);
    const svc = new RewardsService(prisma as never);
    const { rules } = await svc.listRules();
    const submitted = rules.find((r) => r.eventType === 'REPORT_SUBMITTED')!;
    expect(submitted.baseReward).toBe(9);
    expect(submitted.overridden).toBe(true);
    const corroborated = rules.find((r) => r.eventType === 'REPORT_CORROBORATED')!;
    expect(corroborated.baseReward).toBe(20); // default stands
    expect(corroborated.overridden).toBe(false);
  });

  it('upserts a rule with an audit row', async () => {
    const prisma = makePrisma();
    const svc = new RewardsService(prisma as never);
    await svc.upsertRule(admin, 'reward:CIVIC_MISSION_COMPLETED', { baseReward: 18 });
    expect(prisma.reputationRule.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: 'reward:CIVIC_MISSION_COMPLETED' } }),
    );
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'reputation.rule_upsert', actorId: 'admin-1' }),
      }),
    );
  });

  it('refuses unknown rule keys and negative rewards', async () => {
    const prisma = makePrisma();
    const svc = new RewardsService(prisma as never);
    await expect(svc.upsertRule(admin, 'nope:x', {})).rejects.toThrow(BadRequestException);
    await expect(
      svc.upsertRule(admin, 'reward:REPORT_SUBMITTED', { baseReward: -5 }),
    ).rejects.toThrow(BadRequestException);
  });

  it('admin correction posts a signed ADMIN_CORRECTION entry + audit', async () => {
    const prisma = makePrisma();
    const svc = new RewardsService(prisma as never);
    const out = await svc.adminCorrection(admin, {
      userId: 'u-1', amount: -40, reason: 'manual clawback after review',
    });
    expect(out.posted).toBe(true);
    expect(prisma.tx.intelPointTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amount: -40, transactionType: 'ADMIN_CORRECTION', actorRef: 'admin-1',
        }),
      }),
    );
    expect(prisma.tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'reputation.admin_correction' }),
      }),
    );
  });

  it('correction requires a reason and a real user', async () => {
    const prisma = makePrisma();
    const svc = new RewardsService(prisma as never);
    await expect(
      svc.adminCorrection(admin, { userId: 'u-1', amount: 10, reason: ' ' }),
    ).rejects.toThrow(BadRequestException);
    prisma.user.findUnique.mockResolvedValueOnce(null as never);
    await expect(
      svc.adminCorrection(admin, { userId: 'ghost', amount: 10, reason: 'x' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('flag resolution is human, audited, and one-shot', async () => {
    const prisma = makePrisma();
    prisma.reputationFlag.findUnique.mockResolvedValue({
      id: 'f-1', status: 'OPEN', flagType: 'RATE_SPIKE', userId: 'u-9',
    } as never);
    const svc = new RewardsService(prisma as never);
    await svc.resolveFlag(admin, 'f-1', 'reviewed — normal contributor', 'DISMISSED');
    expect(prisma.reputationFlag.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'DISMISSED', resolvedById: 'admin-1' }),
      }),
    );
    prisma.reputationFlag.findUnique.mockResolvedValue({ id: 'f-2', status: 'RESOLVED' } as never);
    await expect(svc.resolveFlag(admin, 'f-2', 'again', 'RESOLVED')).rejects.toThrow(BadRequestException);
  });
});
