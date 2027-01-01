/**
 * Civic identity — aggregation, public presentation prefs, benefits.
 */
import { BadRequestException } from '@nestjs/common';
import { CivicIdentityService } from './identity.service';
import { BadgesService } from './badges.service';
import { ChampionsService } from './champions.service';

const D = (s: string) => new Date(s);

function makePrisma(over: {
  account?: Record<string, unknown>;
  rankHoldings?: Array<Record<string, unknown>>;
  badgeAwards?: Array<Record<string, unknown>>;
  terms?: Array<Record<string, unknown>>;
  entries?: Array<Record<string, unknown>>;
  contributions?: Array<Record<string, unknown>>;
  assessment?: Record<string, unknown> | null;
  userCreatedAt?: Date;
}) {
  const account = {
    userId: 'u-1', lifetimeEarned: 120, availablePoints: 95, trustScore: 42,
    trustLabel: 'Established', trustProvisional: false,
    rankId: 'r-2', rankSince: D('2026-12-15'),
    qualifyingReports: 9, validatedReports: 6, confirmedValidations: 4,
    acceptedCorrections: 2, currentStreak: 5,
    leaderboardOptOut: false, leaderboardIdentity: 'HANDLE',
    showPoints: true, showBadges: true, showStats: true,
    showDistinctions: true, showBoardPositions: true,
    hiddenBadgeKeys: [], selectedFrame: null,
    rank: {
      key: 'observer', name: 'Observer', description: 'd', position: 2,
      icon: 'icons/observer', artwork: 'art/observer', accent: '#2a6',
      benefits: {
        rankEmblem: 'emblems/observer', profileFrame: 'frames/bronze',
        achievementShowcase: true, publicPortfolio: true, historicalArchive: true,
      },
    },
    ...over.account,
  };
  const prisma: Record<string, Record<string, jest.Mock>> = {
    reputationAccount: {
      upsert: jest.fn(async () => account),
      findUnique: jest.fn(async () => account),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...account, ...data })),
    },
    user: { findUnique: jest.fn(async () => ({ createdAt: over.userCreatedAt ?? D('2026-01-01') })) },
    civicContribution: {
      findMany: jest.fn(async () => over.contributions ?? [
        { contributionType: 'REPORT_SUBMITTED' },
        { contributionType: 'REPORT_VALIDATED' },
      ]),
      findFirst: jest.fn(async () =>
        ({ createdAt: D('2026-06-01'), contributionType: 'REPORT_SUBMITTED' })),
      count: jest.fn(async () => 3),
    },
    trustAssessment: {
      findFirst: jest.fn(async () => over.assessment === undefined
        ? { label: 'Established' } : over.assessment),
    },
    badgeAward: {
      findMany: jest.fn(async () => over.badgeAwards ?? []),
    },
    championTerm: {
      findMany: jest.fn(async () => over.terms ?? []),
    },
    leaderboardEntry: {
      findMany: jest.fn(async () => over.entries ?? []),
    },
    rankHolding: {
      findMany: jest.fn(async () => over.rankHoldings ?? []),
    },
  };
  return prisma;
}

const svc = (prisma: ReturnType<typeof makePrisma>) =>
  new CivicIdentityService(
    prisma as never,
    new BadgesService(prisma as never),
    new ChampionsService(prisma as never),
  );

const badge = (key: string, name: string, over: Record<string, unknown> = {}) => ({
  id: `ba-${key}`, userId: 'u-1', badgeId: `b-${key}`, status: 'ACTIVE',
  reason: 'earned', issuedAt: D('2026-10-01'), expiresAt: null, endedAt: null,
  revokeReason: 'private', countryId: null,
  badge: {
    key, name, description: 'd', category: 'CONTRIBUTION', artwork: {},
    issuingAuthority: 'platform', uniqueTitle: false, publicVisible: true, version: 1,
  },
  ...over,
});

const term = (status: string, over: Record<string, unknown> = {}) => ({
  id: 't-1', userId: 'u-1', status,
  jurisdiction: { country: 'Anguilla' },
  periodStart: D('2027-01-01'), periodEnd: D('2027-02-01'),
  termStart: D('2027-01-01'), termEnd: D('2027-02-01'),
  evidence: {}, revokeReason: 'private',
  title: { key: 'community-champion', name: 'Community Champion', artwork: {} },
  ...over,
});

describe('CivicIdentityService', () => {
  it('assembles the full identity — rank, points, trust, stats, badges, distinctions, positions, timeline, benefits', async () => {
    const prisma = makePrisma({
      badgeAwards: [badge('first-verified', 'First Verified')],
      terms: [term('ACTIVE'), term('HISTORICAL', { id: 't-0', periodStart: D('2026-11-01'), periodEnd: D('2026-12-01') })],
      entries: [
        { category: 'OVERALL', period: 'MONTHLY', scope: 'COUNTRY', scopeId: 'c-1', rank: 1, score: 42, windowStart: D('2027-01-01'), windowEnd: D('2027-02-01'), computedAt: D('2027-01-02') },
        { category: 'OVERALL', period: 'MONTHLY', scope: 'COUNTRY', scopeId: 'c-1', rank: 3, score: 20, windowStart: D('2026-12-01'), windowEnd: D('2027-01-01'), computedAt: D('2026-12-02') },
      ],
      rankHoldings: [
        { earnedAt: D('2026-12-15'), status: 'ACTIVE', supersededAt: null, revokedAt: null, rank: { name: 'Observer', key: 'observer', accent: '#2a6', icon: 'i' } },
        { earnedAt: D('2026-08-01'), status: 'SUPERSEDED', supersededAt: D('2026-12-15'), revokedAt: null, rank: { name: 'Witness', key: 'witness', accent: '#888', icon: 'i' } },
      ],
    });
    const out = await svc(prisma).mine('u-1');
    expect(out.rank!.key).toBe('observer');
    expect(out.rank!.accent).toBe('#2a6');
    expect(out.points).toEqual({ available: 95, lifetime: 120 });
    expect(out.trust).toEqual({ score: 42, label: 'Established', provisional: false });
    expect(out.stats.qualifyingReports).toBe(9);
    expect(out.badges).toHaveLength(1);
    expect(out.distinctions.active).toHaveLength(1);
    expect(out.distinctions.historical).toHaveLength(1);
    // Latest window per board wins
    expect(out.positions).toHaveLength(1);
    expect(out.positions[0].rank).toBe(1);
    expect(out.rankHistory).toHaveLength(2);
    expect(out.rankHistory[1].endedAt).toEqual(D('2026-12-15'));
    // Timeline newest-first, all kinds present
    expect(out.timeline[0].kind).toBe('CHAMPION');
    expect(out.timeline.map((t) => t.kind)).toEqual(
      expect.arrayContaining(['FIRST_CONTRIBUTION', 'RANK', 'BADGE', 'CHAMPION']),
    );
    expect(out.timeline.some((t) => t.title === 'Rank achieved: Observer')).toBe(true);
    // Benefits — rank flags + dynamic champion placement
    expect(out.benefits.rankEmblem).toBe('emblems/observer');
    expect(out.benefits.profileFrame).toBe('frames/bronze');
    expect(out.benefits.championPlacement).toBe(true);
    expect(out.benefits.featuredEligible).toBe(false);
  });

  it('public presentation honors every display pref', async () => {
    const prisma = makePrisma({
      account: {
        showPoints: false, showStats: false, showDistinctions: false,
        showBoardPositions: false, hiddenBadgeKeys: ['secret-badge'],
      },
      badgeAwards: [badge('first-verified', 'First Verified'), badge('secret-badge', 'Secret Badge')],
      terms: [term('ACTIVE')],
      entries: [{ category: 'OVERALL', period: 'MONTHLY', scope: 'GLOBAL', scopeId: null, rank: 9, score: 1, windowStart: D('2027-01-01'), windowEnd: D('2027-02-01'), computedAt: D('2027-01-02') }],
      rankHoldings: [{ earnedAt: D('2026-12-15'), status: 'ACTIVE', supersededAt: null, revokedAt: null, rank: { name: 'Observer', key: 'observer', accent: '#2a6', icon: 'i' } }],
    });
    const out = await svc(prisma).present('u-1') as Record<string, unknown>;
    expect(out.points).toBeUndefined();
    expect(out.stats).toBeUndefined();
    expect(out.distinctions).toBeUndefined();
    expect(out.rankHistory).toBeUndefined();
    expect(out.positions).toBeUndefined();
    expect((out.badges as unknown[])).toHaveLength(1);
    expect((out.badges as Array<{ badge: { key: string } }>)[0].badge.key).toBe('first-verified');
    // Rank + trust label + benefits + timeline always ride the public DTO
    expect(out.rank).toBeDefined();
    expect(out.trust).toBeDefined();
    expect(out.benefits).toBeDefined();
    // Private fields never leak
    expect(JSON.stringify(out)).not.toContain('private');
    expect(JSON.stringify(out)).not.toContain('revokeReason');
  });

  it('badge visibility off hides the whole shelf', async () => {
    const prisma = makePrisma({ account: { showBadges: false }, badgeAwards: [badge('x', 'X')] });
    const out = await svc(prisma).present('u-1') as Record<string, unknown>;
    expect(out.badges).toBeUndefined();
  });

  it('selectedFrame applies only when unlocked by rank benefits', async () => {
    const prisma = makePrisma({ account: { selectedFrame: 'frames/bronze' } });
    const identity = svc(prisma);
    const out = await identity.mine('u-1');
    expect(out.benefits.profileFrame).toBe('frames/bronze');
    // Locked frame falls back to the rank default rather than erroring reads
    prisma.reputationAccount.upsert.mockResolvedValue({
      ...((await prisma.reputationAccount.upsert()) as Record<string, unknown>),
      selectedFrame: 'frames/diamond',
    });
    const out2 = await svc(prisma).mine('u-1');
    expect(out2.benefits.profileFrame).toBe('frames/bronze');
  });

  it('setPrefs whitelists fields, clamps hiddenBadgeKeys to owned, rejects locked frames', async () => {
    const prisma = makePrisma({ badgeAwards: [badge('first-verified', 'First Verified')] });
    const identity = svc(prisma);
    await expect(identity.setPrefs('u-1', { bogus: true })).rejects.toThrow(BadRequestException);
    await expect(identity.setPrefs('u-1', { selectedFrame: 'frames/diamond' })).rejects.toThrow(BadRequestException);
    const out = await identity.setPrefs('u-1', {
      showPoints: false,
      hiddenBadgeKeys: ['first-verified', 'not-owned'],
      selectedFrame: 'frames/bronze',
    });
    expect(prisma.reputationAccount.update).toHaveBeenCalledWith({
      where: { userId: 'u-1' },
      data: expect.objectContaining({
        showPoints: false,
        hiddenBadgeKeys: ['first-verified'],
        selectedFrame: 'frames/bronze',
      }),
    });
    expect(out.showPoints).toBe(false);
  });

  it('benefits are cosmetic-only — no authority fields anywhere in the payload', async () => {
    const prisma = makePrisma({ terms: [term('ACTIVE')] });
    const out = await svc(prisma).mine('u-1');
    const keys = Object.keys(out.benefits).sort();
    expect(keys).toEqual([
      'achievementShowcase', 'availableFrames', 'championPlacement',
      'featuredEligible', 'historicalArchive', 'profileFrame',
      'publicPortfolio', 'rankEmblem', 'spotlightEligible',
    ]);
    const blob = JSON.stringify(out);
    for (const forbidden of ['role', 'permission', 'sheriff', 'moderat', 'election', 'credibility']) {
      expect(blob.toLowerCase()).not.toContain(forbidden);
    }
  });
});
