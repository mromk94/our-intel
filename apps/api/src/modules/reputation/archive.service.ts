import { Injectable } from '@nestjs/common';
import { Prisma, type LeaderboardCategory, type LeaderboardPeriod, type LeaderboardScope } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { BadgesService } from './badges.service';
import { CampaignsService } from './campaigns.service';
import { ChampionsService } from './champions.service';
import { HeritageService } from './heritage.service';
import { LeaderboardsService } from './leaderboards.service';
import { RewardsService } from './rewards.service';
import { leaderboardPeriodsRule } from './reputation.service';

/**
 * Public civic recognition archive — the historical record of community
 * achievement, served read-only and composed from the authoritative stores
 * (badge awards, champion terms, ledger snapshots, milestone rows). Nothing
 * here is a second copy: archive reads delegate to the same services and
 * tables the live surfaces use, so the archive can never drift from the
 * authoritative record.
 *
 * Privacy doctrine:
 *  - Only public-safe fields leave — display names/handles, artwork refs,
 *    dates, scopes, scores. Never evidence, complaint bodies, validator
 *    internals, coordinates, moderation reasoning or account fields.
 *  - Board reads inherit opt-out + identity masking + integrity gates;
 *    public-surface gates (reputation:visibility) apply identically.
 *  - Sensitive internals (fraud thresholds, enforcement config) are never
 *    exposed — `explained()` describes the system without leaking tuning.
 */
@Injectable()
export class ArchiveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leaderboards: LeaderboardsService,
    private readonly champions: ChampionsService,
    private readonly campaigns: CampaignsService,
    private readonly badges: BadgesService,
    private readonly heritage: HeritageService,
    private readonly rewards: RewardsService,
  ) {}

  /** Jurisdictions that hold archived recognition — drives the scope picker. */
  async jurisdictions() {
    const [championCountries, campaignCountries] = await Promise.all([
      this.prisma.championTerm.findMany({
        where: { scope: 'COUNTRY' }, select: { scopeId: true }, distinct: ['scopeId'],
      }),
      this.prisma.campaign.findMany({
        where: { status: 'COMPLETED', scope: 'COUNTRY', countryId: { not: null } },
        select: { countryId: true }, distinct: ['countryId'],
      }),
    ]);
    const ids = [...new Set([
      ...championCountries.map((c) => c.scopeId),
      ...campaignCountries.map((c) => c.countryId!),
    ])];
    if (ids.length === 0) return [];
    return this.prisma.country.findMany({
      where: { id: { in: ids } },
      select: { id: true, iso2: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  /** Current + previous champions for a jurisdiction — visibility-gated. */
  championsFor(scope: LeaderboardScope, scopeId: string) {
    return this.champions.board(scope, scopeId);
  }

  /** A public board snapshot — masking, opt-out and visibility gates apply. */
  board(q: {
    category: LeaderboardCategory; period: LeaderboardPeriod;
    scope: LeaderboardScope; scopeId?: string; page?: number; pageSize?: number;
  }) {
    return this.leaderboards.board(q);
  }

  /**
   * One jurisdiction's community standing — champions, the local board
   * preview, milestones and an aggregate contribution summary. Counts are
   * jurisdiction-wide aggregates only: no individual rows, no evidence,
   * no identity beyond what the public surfaces already expose.
   */
  async community(scope: LeaderboardScope, scopeId: string) {
    // Resolve the enclosing country so milestone + contribution filters work
    // for nested scopes too.
    let countryId: string | null = null;
    if (scope === 'COUNTRY') countryId = scopeId;
    if (scope === 'ADMIN_AREA') {
      countryId = (await this.prisma.administrativeArea.findUnique({
        where: { id: scopeId }, select: { countryId: true },
      }))?.countryId ?? null;
    }
    if (scope === 'LOCALITY') {
      countryId = (await this.prisma.locality.findUnique({
        where: { id: scopeId }, select: { countryId: true },
      }))?.countryId ?? null;
    }

    const contribWhere: Prisma.CivicContributionWhereInput =
      scope === 'COUNTRY' ? { countryId: scopeId }
        : scope === 'ADMIN_AREA' ? { adminAreaId: scopeId }
        : { localityId: scopeId };

    const [champions, milestones, byStatus, last30d] = await Promise.all([
      this.champions.board(scope, scopeId).catch(() => null),
      this.prisma.communityMilestone.findMany({
        where: countryId
          ? { OR: [{ scope: 'GLOBAL' }, { scope: 'COUNTRY', countryId }] }
          : { scope: 'GLOBAL' },
        orderBy: [{ achievedAt: 'desc' }, { threshold: 'asc' }],
        take: 12,
      }),
      this.prisma.civicContribution.groupBy({
        by: ['status'], where: contribWhere, _count: { _all: true },
      }),
      this.prisma.civicContribution.count({
        where: {
          ...contribWhere, status: 'EVALUATED', awardedPoints: { gt: 0 },
          createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) },
        },
      }),
    ]);

    // Board preview — top 5 of the monthly OVERALL board; private/absent
    // surfaces degrade to null rather than failing the whole summary.
    const board = await this.leaderboards.board({
      category: 'OVERALL', period: 'MONTHLY', scope, scopeId, page: 1, pageSize: 5,
    }).catch(() => null);

    return {
      scope, scopeId, countryId,
      champions,
      topContributors: board?.entries ?? null,
      snapshotAt: board?.snapshotAt ?? null,
      milestones: milestones.map((m) => ({
        key: m.key, name: m.name, scope: m.scope,
        threshold: m.threshold, progress: m.progress, achievedAt: m.achievedAt,
      })),
      contributionSummary: {
        byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })),
        qualifyingLast30d: last30d,
      },
    };
  }

  /**
   * Civic rank distribution — aggregate counts only. Names, accents and
   * descriptions come from the catalogue; no individual rows are exposed.
   */
  async rankDistribution() {
    const [ranks, current, allTime] = await Promise.all([
      this.prisma.civicRank.findMany({
        where: { publicVisible: true },
        orderBy: { position: 'asc' },
        select: {
          key: true, name: true, description: true, position: true,
          icon: true, artwork: true, accent: true,
        },
      }),
      this.prisma.rankHolding.groupBy({
        by: ['rankId'], where: { supersededAt: null, revokedAt: null },
        _count: { _all: true },
      }),
      this.prisma.rankHolding.groupBy({ by: ['rankId'], _count: { _all: true } }),
    ]);
    const now = new Map(current.map((r) => [r.rankId, r._count._all]));
    const ever = new Map(allTime.map((r) => [r.rankId, r._count._all]));
    const idOf = new Map(
      (await this.prisma.civicRank.findMany({ select: { id: true, key: true } }))
        .map((r) => [r.key, r.id]),
    );
    return ranks.map((r) => ({
      ...r,
      currentMembers: now.get(idOf.get(r.key)!) ?? 0,
      allTimeAwards: ever.get(idOf.get(r.key)!) ?? 0,
    }));
  }

  /** Community milestones — achieved entries are permanent public record. */
  async milestones() {
    const rows = await this.prisma.communityMilestone.findMany({
      orderBy: [{ achievedAt: 'asc' }, { threshold: 'asc' }],
      include: { programme: { select: { key: true, name: true } } },
    });
    return rows.map((m) => ({
      key: m.key, name: m.name, description: m.description,
      scope: m.scope, threshold: m.threshold, progress: m.progress,
      achievedAt: m.achievedAt,
      programme: m.programme ? { key: m.programme.key, name: m.programme.name } : null,
    }));
  }

  /** Seasonal award winners — the immutable campaign archive. */
  seasonalWinners() {
    return this.campaigns.archive();
  }

  /** Cultural heritage achievements — spotlights + programme completions. */
  async heritageAchievements() {
    const [spotlights, completions] = await Promise.all([
      this.heritage.spotlights(24),
      this.prisma.missionCompletion.groupBy({
        by: ['missionId'], _count: { _all: true },
      }),
    ]);
    const missions = await this.prisma.programmeMission.findMany({
      where: { id: { in: completions.map((c) => c.missionId) } },
      select: { id: true, title: true, programme: { select: { key: true, name: true } } },
    });
    const mById = new Map(missions.map((m) => [m.id, m]));
    return {
      spotlights,
      missionCompletions: completions.map((c) => ({
        mission: mById.get(c.missionId)?.title ?? null,
        programme: mById.get(c.missionId)?.programme ?? null,
        completions: c._count._all,
      })).filter((c) => c.mission),
    };
  }

  /** Badge catalogue + holder history — issue dates are part of the record. */
  async badgeShelf() {
    const badges = await this.prisma.badge.findMany({
      where: { publicVisible: true, active: true },
      orderBy: [{ category: 'asc' }, { key: 'asc' }],
      select: {
        key: true, name: true, description: true, category: true,
        artwork: true, uniqueTitle: true, issuingAuthority: true,
      },
    });
    return badges;
  }

  badgeHolders(key: string) {
    return this.badges.holders(key);
  }

  /**
   * How the system works — transparency without leaking enforcement
   * internals. Reward rates and rank tiers are public information;
   * fraud-detector thresholds are deliberately never included.
   */
  async explained() {
    const [{ rules }, periods] = await Promise.all([
      this.rewards.listRules(),
      leaderboardPeriodsRule(this.prisma),
    ]);
    return {
      points: {
        summary:
          'Intel Points are earned for evaluated civic contributions — ' +
          'qualifying reports, confirmed validations, accepted corrections ' +
          'and corroborated information. Points post from a rule table ' +
          '(below); the ledger is append-only, so every award, reversal ' +
          'and adjustment stays on the record.',
        rates: rules.map((r) => ({
          event: r.eventType, basePoints: r.baseReward,
          dailyCap: r.dailyLimitPerUser ?? null, perSourceCap: r.maxPerSource ?? null,
        })),
      },
      ranks: {
        summary:
          'Ranks reflect sustained standing — qualifying contributions, ' +
          'confirmed validations, accepted corrections and trust — ' +
          'evaluated against configured criteria. Ranks recognise ' +
          'contribution only; they confer no authority.',
      },
      champions: {
        summary:
          'Community champions are selected for a recognition period from ' +
          'windowed qualifying contribution in a jurisdiction, behind the ' +
          'same trust and integrity gates as the leaderboards. Terms are ' +
          'immutable — a new champion never overwrites a former one.',
        periods: Object.keys(periods).filter((p) => periods[p as keyof typeof periods]),
      },
      history: {
        summary:
          'Badge awards, champion terms, campaign results and rank ' +
          'holdings are append-only records. Completed periods are final; ' +
          'the only change path is an explicit, audited correction.',
      },
      review: {
        summary:
          'If a decision affects your rewards or standing you can file an ' +
          'appeal from your integrity page. An independent reviewer ' +
          'decides it; overturned decisions restore points through a ' +
          'compensating entry — your history is kept whole.',
      },
      neverPublished: [
        'Report evidence, complaint bodies or confidential submissions',
        'Validator identities on specific reports',
        'Precise addresses or location traces',
        'Moderation reasoning or enforcement internals',
        'Private account or integrity details',
      ],
    };
  }
}
