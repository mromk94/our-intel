import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { InteractionsService } from './interactions.service';

const user = { id: 'u1', role: 'USER' } as never;

function makeSvc(report: unknown = { authorId: 'a1', lifecycle: 'PUBLISHED' }) {
  const prisma = {
    intelReport: {
      findFirst: jest.fn().mockResolvedValue({ id: 'r1' }),
      findUnique: jest.fn().mockResolvedValue(report),
    },
    comment: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'cm1', body: 'x' }),
      update: jest.fn().mockResolvedValue({ id: 'cm1' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    reaction: { upsert: jest.fn(), deleteMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    repost: { upsert: jest.fn(), deleteMany: jest.fn(), findUnique: jest.fn() },
    bookmark: { upsert: jest.fn(), deleteMany: jest.fn(), findUnique: jest.fn() },
    intelConfirmation: { findUnique: jest.fn() },
    userRestriction: { findFirst: jest.fn().mockResolvedValue(null) },
    communityRestriction: { findMany: jest.fn().mockResolvedValue([]) },
    contentReport: { create: jest.fn().mockResolvedValue({ id: 'cr1' }) },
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
  };
  return { svc: new InteractionsService(prisma as never), prisma };
}

describe('InteractionsService', () => {
  it('rejects reposts of non-published reports', async () => {
    const { svc } = makeSvc({ authorId: 'a1', lifecycle: 'DRAFT' });
    await expect(svc.repost('r1', user)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reposts a published report idempotently (upsert)', async () => {
    const { svc, prisma } = makeSvc();
    const out = await svc.repost('r1', user);
    expect(out.reposted).toBe(true);
    expect(prisma.repost.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_reportId: { userId: 'u1', reportId: 'r1' } },
      }),
    );
  });

  it('rejects unknown reaction kinds before touching the DB', async () => {
    const { svc, prisma } = makeSvc();
    await expect(svc.react('REPORT', 'r1', 'LOVE' as never, user))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.reaction.upsert).not.toHaveBeenCalled();
  });

  it('rejects a reply whose parent belongs to another report', async () => {
    const { svc, prisma } = makeSvc();
    (prisma.comment.findFirst as jest.Mock).mockResolvedValue(null);
    await expect(svc.addComment('r1', user, { body: 'hi', parentId: 'foreign' }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('only the author or staff can delete a comment', async () => {
    const { svc, prisma } = makeSvc();
    (prisma.comment.findUnique as jest.Mock).mockResolvedValue({
      id: 'cm1', authorId: 'someone-else', deletedAt: null,
    });
    await expect(svc.deleteComment('cm1', user)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      svc.deleteComment('cm1', { id: 'mod', role: 'MODERATOR' } as never),
    ).resolves.toEqual({ id: 'cm1', deleted: true });
    expect(prisma.comment.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'REMOVED' }) }),
    );
  });

  it('404s interactions on missing reports', async () => {
    const { svc } = makeSvc();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (svc as any).prisma.intelReport.findFirst.mockResolvedValue(null);
    await expect(svc.bookmark('nope', user)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.react('REPORT', 'nope', 'UPVOTE' as never, user))
      .rejects.toBeInstanceOf(NotFoundException);
  });
});
