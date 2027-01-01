/**
 * Civic Identity — the aggregated, user-facing reputation portrait.
 *
 * One read model composed of every recognition surface built so far:
 * rank, points, trust, standing stats, badges, distinctions, board
 * positions, achievement timeline and recognition benefits.
 *
 * Doctrine:
 *  - Display prefs shape ONLY the public DTO. Internal integrity,
 *    audit and moderation reads always see the full record — hidden
 *    badges/points remain queryable by authorised systems.
 *  - Benefits are cosmetics: emblem/frame keys, eligibility flags.
 *    They can never override moderation, boost credibility, affect
 *    elections, grant Sheriff powers, or expose confidential data.
 *    This module returns display metadata — it writes no permissions.
 */
import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, type CivicRank, type ReputationAccount } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildStanding } from '../../common/standing';
import { BadgesService } from './badges.service';
import { ChampionsService } from './champions.service';

/** Configurable recognition benefits — all display-only. */
export interface IdentityBenefits {
  rankEmblem: string | null;
  profileFrame: string | null;
  /** Frame options the member's rank unlocks — they pick one. */
  availableFrames: string[];
  featuredEligible: boolean;
  spotlightEligible: boolean;
  achievementShowcase: boolean;
  publicPortfolio: boolean;
  historicalArchive: boolean;
  /** Holding an ACTIVE/UPCOMING champion term — dynamic, not rank-bound. */
  championPlacement: boolean;
}

export interface IdentityPrefs {
  showPoints: boolean;
  showBadges: boolean;
  showStats: boolean;
  showDistinctions: boolean;
  showBoardPositions: boolean;
  hiddenBadgeKeys: string[];
  selectedFrame: string | null;
}

const PREF_DEFAULTS: IdentityPrefs = {
  showPoints: true,
  showBadges: true,
  showStats: true,
  showDistinctions: true,
  showBoardPositions: true,
  hiddenBadgeKeys: [],
  selectedFrame: null,
};

const PREF_FIELDS = [
  'showPoints', 'showBadges', 'showStats', 'showDistinctions',
  'showBoardPositions', 'hiddenBadgeKeys', 'selectedFrame',
] as const;

export interface TimelineEntry {
  at: Date;
  kind: 'FIRST_CONTRIBUTION' | 'RANK' | 'BADGE' | 'CHAMPION';
  title: string;
  detail?: string;
}

@Injectable()
export class CivicIdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly badges: BadgesService,
    private readonly champions: ChampionsService,
  ) {}

  // ---- benefits ---------------------------------------------------------------

  /**
   * Resolve the member's recognition benefits — rank-configured flags
   * plus dynamic champion placement. Output is cosmetic metadata only.
   */
  resolveBenefits(
    rank: Pick<CivicRank, 'benefits'> | null,
    hasActiveTitle: boolean,
    selectedFrame?: string | null,
  ): IdentityBenefits {
    const cfg = (rank?.benefits ?? {}) as Record<string, unknown>;
    const rankFrame = typeof cfg['profileFrame'] === 'string' ? (cfg['profileFrame'] as string) : null;
    const availableFrames = [
      ...(Array.isArray(cfg['frames']) ? (cfg['frames'] as string[]) : []),
      ...(rankFrame ? [rankFrame] : []),
    ];
    return {
      rankEmblem: typeof cfg['rankEmblem'] === 'string' ? (cfg['rankEmblem'] as string) : null,
      profileFrame: selectedFrame && availableFrames.includes(selectedFrame)
        ? selectedFrame
        : rankFrame,
      availableFrames: [...new Set(availableFrames)],
      featuredEligible: cfg['featuredEligible'] === true,
      spotlightEligible: cfg['spotlightEligible'] === true,
      achievementShowcase: cfg['achievementShowcase'] !== false,
      publicPortfolio: cfg['publicPortfolio'] !== false,
      historicalArchive: cfg['historicalArchive'] !== false,
      championPlacement: hasActiveTitle,
    };
  }

  // ---- aggregation -------------------------------------------------------------

  /**
   * The complete civic identity — private/owner view and the base every
   * presentation shapes. Never gate this on display prefs.
   */
  async assemble(userId: string) {
    const account = await this.prisma.reputationAccount.upsert({
      where: { userId },
      create: { userId },
      update: {},
      include: { rank: true },
    });
    const standing = await buildStanding(userId, this.prisma);
    const [badges, distinctions, entries, firstContribution] = await Promise.all([
      this.badges.mine(userId),
      this.champions.mine(userId),
      this.prisma.leaderboardEntry.findMany({
        where: { userId },
        orderBy: [{ windowStart: 'desc' }, { computedAt: 'desc' }],
        take: 100,
      }),
      this.prisma.civicContribution.findFirst({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true, contributionType: true },
      }),
    ]);

    // Latest entry per (category, period, scope, scopeId) — the member's
    // current standing on each board they appear on.
    const positions = new Map<string, (typeof entries)[number]>();
    for (const e of entries) {
      const key = `${e.category}:${e.period}:${e.scope}:${e.scopeId ?? ''}`;
      if (!positions.has(key)) positions.set(key, e);
    }

    const rankHoldings = await this.prisma.rankHolding.findMany({
      where: { userId },
      include: { rank: { select: { key: true, name: true, accent: true, icon: true } } },
      orderBy: { earnedAt: 'desc' },
    });

    return {
      rank: account.rank
        ? {
            key: account.rank.key, name: account.rank.name,
            description: account.rank.description,
            icon: account.rank.icon, artwork: account.rank.artwork,
            accent: account.rank.accent, since: account.rankSince,
          }
        : null,
      rankHistory: rankHoldings.map((h) => ({
        rank: h.rank.name, key: h.rank.key, status: h.status,
        earnedAt: h.earnedAt, endedAt: h.supersededAt ?? h.revokedAt,
      })),
      points: { available: account.availablePoints, lifetime: account.lifetimeEarned },
      trust: {
        score: account.trustScore, label: account.trustLabel ?? 'New Record',
        provisional: account.trustProvisional,
      },
      stats: {
        qualifyingReports: account.qualifyingReports,
        validatedReports: account.validatedReports,
        confirmedValidations: account.confirmedValidations,
        acceptedCorrections: account.acceptedCorrections,
        corroborations: standing.minCorroborations,
        distinctTypes: standing.minDistinctTypes,
        streak: account.currentStreak,
        accountDays: standing.minAccountDays,
      },
      badges,
      distinctions: {
        active: distinctions.filter((d) => d.status === 'ACTIVE' || d.status === 'UPCOMING'),
        historical: distinctions.filter((d) => d.status !== 'ACTIVE' && d.status !== 'UPCOMING'),
      },
      positions: [...positions.values()].map((e) => ({
        category: e.category, period: e.period, scope: e.scope,
        scopeId: e.scopeId, rank: e.rank, score: e.score,
        window: { start: e.windowStart, end: e.windowEnd },
      })),
      timeline: this.timeline({ rankHoldings, badges, distinctions, firstContribution }),
      benefits: this.resolveBenefits(
        account.rank,
        distinctions.some((d) => d.status === 'ACTIVE' || d.status === 'UPCOMING'),
        account.selectedFrame,
      ),
      prefs: this.prefsOf(account),
    };
  }

  /** Owner view — the full aggregate. */
  async mine(userId: string) {
    return this.assemble(userId);
  }

  /**
   * Public civic identity — the DTO honors every display pref. Internal
   * records are untouched; only this serialization is shaped.
   */
  async present(userId: string) {
    const full = await this.assemble(userId);
    const p = full.prefs;
    const out: Record<string, unknown> = {
      rank: full.rank,
      trust: { label: full.trust.label, provisional: full.trust.provisional },
      benefits: full.benefits,
      timeline: full.timeline,
    };
    if (p.showPoints) out.points = full.points;
    if (p.showStats) out.stats = full.stats;
    if (p.showBadges) {
      out.badges = full.badges
        .filter(
          (b) => !p.hiddenBadgeKeys.includes((b as { badge?: { key?: string } }).badge?.key ?? ''),
        )
        .map((b) => {
          const { revokeReason: _r, ...rest } = b as Record<string, unknown>;
          return rest;
        });
    }
    if (p.showDistinctions) {
      // champions.mine is owner-shaped — strip the private revoke reason.
      const strip = (d: Record<string, unknown>) => {
        const { revokeReason: _r, ...rest } = d;
        return rest;
      };
      out.distinctions = {
        active: full.distinctions.active.map(strip),
        historical: full.distinctions.historical.map(strip),
      };
      out.rankHistory = full.rankHistory;
    }
    if (p.showBoardPositions) out.positions = full.positions;
    return out;
  }

  /**
   * Display-pref update — whitelisted fields only. `hiddenBadgeKeys` is
   * clamped to badges the member actually holds; `selectedFrame` must be
   * one the rank benefits unlock.
   */
  async setPrefs(userId: string, patch: Record<string, unknown>) {
    const clean: Record<string, unknown> = {};
    for (const key of PREF_FIELDS) {
      if (patch[key] === undefined) continue;
      clean[key] = patch[key];
    }
    for (const k of Object.keys(patch)) {
      if (!(PREF_FIELDS as readonly string[]).includes(k)) {
        throw new BadRequestException(`Unknown identity pref '${k}'`);
      }
    }
    const account = await this.prisma.reputationAccount.upsert({
      where: { userId }, create: { userId }, update: {}, include: { rank: true },
    });

    if (clean.hiddenBadgeKeys !== undefined) {
      if (!Array.isArray(clean.hiddenBadgeKeys)) {
        throw new BadRequestException('hiddenBadgeKeys must be an array of badge keys');
      }
      const owned = new Set(
        (await this.prisma.badgeAward.findMany({
          where: { userId },
          include: { badge: { select: { key: true } } },
        })).map((a) => a.badge.key),
      );
      clean.hiddenBadgeKeys = (clean.hiddenBadgeKeys as string[]).filter((k) => owned.has(k));
    }
    if (clean.selectedFrame !== undefined && clean.selectedFrame !== null) {
      const benefits = this.resolveBenefits(
        account.rank,
        false,
        null,
      );
      if (!benefits.availableFrames.includes(clean.selectedFrame as string)) {
        throw new BadRequestException('Frame is not unlocked by your current rank');
      }
    }

    const data: Prisma.ReputationAccountUpdateInput = {};
    if (clean.showPoints !== undefined) data.showPoints = clean.showPoints as boolean;
    if (clean.showBadges !== undefined) data.showBadges = clean.showBadges as boolean;
    if (clean.showStats !== undefined) data.showStats = clean.showStats as boolean;
    if (clean.showDistinctions !== undefined) data.showDistinctions = clean.showDistinctions as boolean;
    if (clean.showBoardPositions !== undefined) data.showBoardPositions = clean.showBoardPositions as boolean;
    if (clean.hiddenBadgeKeys !== undefined) data.hiddenBadgeKeys = clean.hiddenBadgeKeys as string[];
    if (clean.selectedFrame !== undefined) data.selectedFrame = clean.selectedFrame as string | null;

    const updated = await this.prisma.reputationAccount.update({
      where: { userId }, data,
    });
    return this.prefsOf(updated);
  }

  // ---- internals ----------------------------------------------------------------

  private prefsOf(account: ReputationAccount): IdentityPrefs {
    return {
      showPoints: account.showPoints,
      showBadges: account.showBadges,
      showStats: account.showStats,
      showDistinctions: account.showDistinctions,
      showBoardPositions: account.showBoardPositions,
      hiddenBadgeKeys: account.hiddenBadgeKeys ?? [],
      selectedFrame: account.selectedFrame ?? null,
    };
  }

  /** Earned milestones, newest first — the personal civic history. */
  private timeline(input: {
    rankHoldings: Array<{ earnedAt: Date; rank: { name: string }; status: string }>;
    badges: Array<{ badge?: { name?: string }; status?: string; issuedAt?: Date }>;
    distinctions: Array<{ title: { name: string }; status: string; period: { start: Date } }>;
    firstContribution: { createdAt: Date; contributionType: string } | null;
  }): TimelineEntry[] {
    const entries: TimelineEntry[] = [];
    if (input.firstContribution) {
      entries.push({
        at: input.firstContribution.createdAt,
        kind: 'FIRST_CONTRIBUTION',
        title: 'First civic contribution',
      });
    }
    for (const h of input.rankHoldings) {
      entries.push({
        at: h.earnedAt, kind: 'RANK',
        title: `Rank achieved: ${h.rank.name}`,
        detail: h.status === 'REVOKED' ? 'Later revoked after review' : undefined,
      });
    }
    for (const b of input.badges) {
      if (!b.issuedAt) continue;
      entries.push({
        at: b.issuedAt, kind: 'BADGE',
        title: `Badge earned: ${b.badge?.name ?? 'Badge'}`,
        detail: b.status === 'REVOKED' ? 'Revoked' : undefined,
      });
    }
    for (const d of input.distinctions) {
      entries.push({
        at: d.period.start, kind: 'CHAMPION',
        title: `${d.title.name}`,
        detail: `Recognition period ${new Date(d.period.start).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`,
      });
    }
    return entries.sort((a, b) => b.at.getTime() - a.at.getTime());
  }
}
