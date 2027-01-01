import type { ModerationCase } from '@prisma/client';
import { ModerationService } from './moderation.service';

const kase = (over: Partial<ModerationCase> = {}): ModerationCase => ({
  id: 'case-1', targetType: 'REPORT', targetId: 'report-1',
  reporterId: 'filer-1', reason: 'SPAM', source: 'REPORT',
  status: 'OPEN', priority: 0, createdAt: new Date(), resolvedAt: null,
  ...over,
});

const makePrisma = () => ({
  outboxEvent: { create: jest.fn().mockResolvedValue({}) },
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
    // New cases alert covering sheriffs via the outbox (PROMPT 19).
    expect(prisma.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'governance.case_opened',
        payload: expect.objectContaining({ audience: 'commissioners' }),
      }),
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

describe('ModerationService — appeals (PROMPT 15)', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const appealPrisma = (action: any = null) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const prisma: any = {
      moderationAction: {
        findUnique: jest.fn().mockResolvedValue(action),
      },
      appeal: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockImplementation((a: { data: Record<string, unknown> }) => Promise.resolve({ id: 'ap-1', ...a.data })),
      },
      intelReport: { findUnique: jest.fn().mockResolvedValue({ authorId: 'author-1' }) },
      comment: { findUnique: jest.fn().mockResolvedValue({ authorId: 'commenter-1' }) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma.$transaction = jest.fn((fn: (tx: unknown) => unknown) => fn(prisma));
    return prisma;
  };

  it('mints an appealRef + audits the filing', async () => {
    const prisma = appealPrisma();
    const out = await svc(prisma).fileAppeal('u1', { body: 'The warning was issued in error' });
    expect((out as { appealRef: string }).appealRef).toMatch(/^OI-A-[0-9A-F]{8}$/);
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'moderation.appeal_filed' }),
    }));
  });

  it('the affected account can appeal a USER-case action', async () => {
    const prisma = appealPrisma({
      id: 'ma-1', caseId: 'c-1', kind: 'WARNING',
      moderationCase: { targetType: 'USER', targetId: 'u-target' },
    });
    const out = await svc(prisma).fileAppeal('u-target', { actionId: 'ma-1', body: 'I did not post this' });
    expect((out as { actionId: string }).actionId).toBe('ma-1');
  });

  it('a bystander cannot appeal an action that did not land on them', async () => {
    const prisma = appealPrisma({
      id: 'ma-1', caseId: 'c-1', kind: 'CONTENT_REMOVAL',
      moderationCase: { targetType: 'REPORT', targetId: 'r-1' },
    });
    await expect(
      svc(prisma).fileAppeal('bystander-9', { actionId: 'ma-1', body: 'unfair to my neighbor' }),
    ).rejects.toThrow('Only the affected account');
    expect(prisma.appeal.create).not.toHaveBeenCalled();
  });

  it('an OPEN appeal on the same action is not filed twice', async () => {
    const prisma = appealPrisma({
      id: 'ma-1', caseId: 'c-1', kind: 'WARNING',
      moderationCase: { targetType: 'USER', targetId: 'u-target' },
    });
    prisma.appeal.findFirst.mockResolvedValue({ id: 'ap-9' });
    await expect(
      svc(prisma).fileAppeal('u-target', { actionId: 'ma-1', body: 'again' }),
    ).rejects.toThrow('already under review');
  });

  it('myAppeals exposes the transparency record — ref, policy, reviewer, explanation', async () => {
    const prisma = appealPrisma();
    prisma.appeal.findMany.mockResolvedValue([{
      id: 'ap-1', appealRef: 'OI-A-DEADBEEF', status: 'OVERTURNED',
      body: 'grounds', createdAt: new Date(), decidedAt: new Date(),
      decisionNote: 'evidence did not support the action',
      decidedBy: { handle: 'reviewer_jane' },
      action: {
        kind: 'ACCOUNT_RESTRICTION', reason: 'spam pattern',
        policyKeys: ['sheriff.enforcement'], createdAt: new Date(),
        moderationCase: { targetType: 'USER' },
      },
    }]);
    const out = await svc(prisma).myAppeals('u-target');
    const item = (out as { items: Array<Record<string, unknown>> }).items[0];
    expect(item.appealRef).toBe('OI-A-DEADBEEF');
    expect(item.reviewer).toBe('reviewer_jane');
    expect(item.decision).toBe('evidence did not support the action');
    expect((item.action as { policyKeys: string[] }).policyKeys).toContain('sheriff.enforcement');
  });
});
