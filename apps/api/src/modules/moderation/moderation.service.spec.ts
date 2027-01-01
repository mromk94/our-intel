import type { ModerationCase } from '@prisma/client';
import { ModerationService } from './moderation.service';

const kase = (over: Partial<ModerationCase> = {}): ModerationCase => ({
  id: 'case-1', targetType: 'REPORT', targetId: 'report-1',
  reporterId: 'filer-1', reason: 'SPAM', source: 'REPORT',
  status: 'OPEN', priority: 0, createdAt: new Date(), resolvedAt: null,
  ...over,
});

const makePrisma = () => ({
  moderationCase: {
    findFirst: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockImplementation((a: { data: Partial<ModerationCase> }) => Promise.resolve(kase(a.data))),
    update: jest.fn().mockImplementation((a: { data: Partial<ModerationCase> }) => Promise.resolve(kase(a.data))),
  },
});
const svc = (prisma: unknown) => new ModerationService(prisma as never, {} as never);

describe('ModerationService — openCase (PROMPT 13 intake)', () => {
  it('creates a new case stamped with its source', async () => {
    const prisma = makePrisma();
    const out = await svc(prisma).openCase(
      'sheriff-1', { targetType: 'COMMENT', targetId: 'cm-1', reason: 'HARASSMENT' }, 'OBSERVATION',
    );
    expect(out.deduplicated).toBe(false);
    expect(prisma.moderationCase.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ source: 'OBSERVATION', reporterId: 'sheriff-1' }),
    }));
  });

  it('dedupes — an OPEN/TRIAGED case on the same target is reused', async () => {
    const prisma = makePrisma();
    prisma.moderationCase.findFirst.mockResolvedValue(kase({ id: 'case-9' }));
    const out = await svc(prisma).openCase('u1', { targetType: 'REPORT', targetId: 'report-1', reason: 'SPAM' });
    expect(out).toMatchObject({ deduplicated: true });
    expect(out.kase.id).toBe('case-9');
    expect(prisma.moderationCase.create).not.toHaveBeenCalled();
    expect(prisma.moderationCase.update).not.toHaveBeenCalled(); // equal priority — no bump
  });

  it('an escalated-reason intake bumps the live case’s priority', async () => {
    const prisma = makePrisma();
    prisma.moderationCase.findFirst.mockResolvedValue(kase({ priority: 0 }));
    await svc(prisma).openCase('u1', { targetType: 'REPORT', targetId: 'r1', reason: 'PRIVACY' }, 'AUTOMATION');
    expect(prisma.moderationCase.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { priority: 20 } }),
    );
  });
});

describe('ModerationService — community restrictions (PROMPT 14)', () => {
  it('communityRestriction scope writes a CommunityRestriction, never a UserRestriction', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const prisma: any = {
      moderationCase: {
        findUnique: jest.fn().mockResolvedValue(kase({ targetType: 'USER', targetId: 'u-target' })),
        update: jest.fn().mockResolvedValue({}),
      },
      moderationAction: { create: jest.fn().mockResolvedValue({ id: 'act-1' }) },
      charterVersion: { findFirst: jest.fn().mockResolvedValue({ id: 'cv-1' }) },
      communityRestriction: { create: jest.fn().mockResolvedValue({ id: 'cr-1' }), updateMany: jest.fn() },
      userRestriction: { create: jest.fn(), updateMany: jest.fn() },
      user: { update: jest.fn(), updateMany: jest.fn() },
      intelReport: { update: jest.fn() },
      comment: { updateMany: jest.fn() },
      auditLog: { create: jest.fn() },
      reputationEvent: { create: jest.fn() },
    };
    prisma.$transaction = jest.fn((fn: (tx: unknown) => unknown) => fn(prisma));
    const expiresAt = new Date(Date.now() + 7 * 86400e3).toISOString();
    await svc(prisma).takeAction('sheriff-1', 'case-1', {
      kind: 'ACCOUNT_RESTRICTION', restrictionKind: 'ALL_WRITE', expiresAt,
      communityRestriction: {
        userId: 'u-target', commissionId: 'comm-1',
        level: 'LOCALITY', countryId: 'ng', adminAreaId: 'ls', localityId: 'lagos',
      },
    });
    expect(prisma.communityRestriction.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: 'u-target', commissionId: 'comm-1', caseId: 'case-1',
        level: 'LOCALITY', kind: 'ALL_WRITE',
      }),
    }));
    expect(prisma.userRestriction.create).not.toHaveBeenCalled();
  });
});
