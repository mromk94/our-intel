import { FeedService } from './feed.service';

const viewer = { id: 'u-viewer' } as never;

function cardRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id, publicRef: `OI-2026-${id}`, reportType: 'OBSERVATION',
    title: null, description: 'd', verificationStatus: 'UNVERIFIED',
    incidentStatus: null, lifecycle: 'PUBLISHED', publishedAt: new Date(),
    createdAt: new Date(), eventAt: null, anonymousDisplay: false,
    category: { key: 'general', label: 'General' },
    country: { iso2: 'NG', name: 'Nigeria' },
    adminArea: null, locality: null,
    author: { id: 'a1', handle: 'ada', profile: { displayName: 'Ada' } },
    authorId: 'a1', media: [],
    _count: { confirmations: 1, comments: 2, updates: 0, reposts: 0 },
    ...extra,
  };
}

function makeSvc(overrides: Record<string, unknown> = {}) {
  const prisma = {
    intelReport: { findMany: jest.fn().mockResolvedValue([cardRow('0001')]) },
    userBlock: { findMany: jest.fn().mockResolvedValue([]) },
    userMute: { findMany: jest.fn().mockResolvedValue([]) },
    userFollow: { findMany: jest.fn().mockResolvedValue([]) },
    areaFollow: { findMany: jest.fn().mockResolvedValue([]) },
    userProfile: { findUnique: jest.fn().mockResolvedValue({ countryId: 'c-ng' }) },
    reaction: { groupBy: jest.fn().mockResolvedValue([]), findMany: jest.fn().mockResolvedValue([]) },
    repost: { findMany: jest.fn().mockResolvedValue([]) },
    bookmark: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    ...overrides,
  };
  const diplomatic = { restrictedCountryIds: jest.fn().mockResolvedValue([]) };
  const redis = { getClient: jest.fn().mockReturnValue({ get: jest.fn(), setex: jest.fn() }) };
  const svc = new FeedService(prisma as never, diplomatic as never, redis as never);
  return { svc, prisma, diplomatic };
}

describe('FeedService', () => {
  it('excludes blocked, blocked-by and muted authors from the where clause', async () => {
    const { svc, prisma } = makeSvc();
    (prisma.userBlock.findMany as jest.Mock)
      .mockResolvedValueOnce([{ blockedId: 'u-bad' }])
      .mockResolvedValueOnce([{ blockerId: 'u-hates-me' }]);
    (prisma.userMute.findMany as jest.Mock).mockResolvedValue([{ mutedId: 'u-muted' }]);

    await svc.list('global', {}, viewer);

    const where = (prisma.intelReport.findMany as jest.Mock).mock.calls[0][0].where;
    expect(where.authorId.notIn).toEqual(
      expect.arrayContaining(['u-bad', 'u-hates-me', 'u-muted']));
    expect(where.lifecycle.in).toEqual(['PUBLISHED', 'UPDATED', 'CORRECTED']);
  });

  it('applies diplomatic restricted countries to the filter', async () => {
    const { svc, prisma, diplomatic } = makeSvc();
    diplomatic.restrictedCountryIds.mockResolvedValue(['c-rivals']);

    await svc.list('global', {}, viewer);

    const where = (prisma.intelReport.findMany as jest.Mock).mock.calls[0][0].where;
    expect(where.countryId.notIn).toEqual(['c-rivals']);
  });

  it('scopes following feed to followed authors, areas and reposts', async () => {
    const { svc, prisma } = makeSvc();
    (prisma.userFollow.findMany as jest.Mock).mockResolvedValue([{ followedId: 'u-friend' }]);
    (prisma.areaFollow.findMany as jest.Mock).mockResolvedValue([{ adminAreaId: 'a-lagos' }]);

    await svc.list('following', {}, viewer);

    const where = (prisma.intelReport.findMany as jest.Mock).mock.calls[0][0].where;
    expect(where.OR).toHaveLength(3);
    expect(where.OR[0].authorId.in).toEqual(['u-friend']);
    expect(where.OR[1].adminAreaId.in).toEqual(['a-lagos']);
    expect(where.OR[2].reposts.some.userId.in).toEqual(['u-friend']);
  });

  it('for-you ranks by score and emits a keyset cursor', async () => {
    const { svc, prisma } = makeSvc();
    // limit+1 rows signals another page
    prisma.$queryRaw.mockResolvedValue([
      { id: 'r1', score: 9.5 }, { id: 'r2', score: 4.0 }, { id: 'r3', score: 3.0 },
    ]);
    (prisma.intelReport.findMany as jest.Mock).mockResolvedValue([
      cardRow('r2'), cardRow('r1'),
    ]);

    const out = await svc.list('for-you', { limit: 2 }, viewer);

    expect(out.items.map((i) => i.id)).toEqual(['r1', 'r2']); // score order preserved
    expect(out.meta.nextCursor).not.toBeNull();
    const decoded = Buffer.from(out.meta.nextCursor!, 'base64').toString();
    expect(decoded).toMatch(/^4\|r2\|\d+$/); // (score|id|evalTs) keyset
  });

  it('for-you with sort=new uses chronological pagination, not the ranked query', async () => {
    const { svc, prisma } = makeSvc();
    const out = await svc.list('for-you', { sort: 'new' }, viewer);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(out.items).toHaveLength(1);
  });

  it('hides the author when anonymousDisplay is set', async () => {
    const { svc } = makeSvc({
      intelReport: { findMany: jest.fn().mockResolvedValue([cardRow('0002', { anonymousDisplay: true })]) },
    });
    const out = await svc.list('global', {}, viewer);
    expect(out.items[0].author).toBeNull();
  });

  it('surfaces viewer interaction state and reaction tallies in stats', async () => {
    const { svc, prisma } = makeSvc();
    (prisma.reaction.groupBy as jest.Mock).mockResolvedValue([
      { targetId: '0001', kind: 'UPVOTE', _count: { _all: 5 } },
      { targetId: '0001', kind: 'INSIGHTFUL', _count: { _all: 2 } },
    ]);
    (prisma.reaction.findMany as jest.Mock).mockResolvedValue([
      { targetId: '0001', kind: 'UPVOTE' },
    ]);
    (prisma.bookmark.findMany as jest.Mock).mockResolvedValue([{ reportId: '0001' }]);

    const out = await svc.list('global', {}, viewer);
    const card = out.items[0];
    expect(card.stats.reactions).toBe(7);
    expect(card.stats.reactionsByKind).toEqual({ UPVOTE: 5, INSIGHTFUL: 2 });
    expect(card.viewer).toEqual({ reactions: ['UPVOTE'], reposted: false, bookmarked: true });
  });
});
