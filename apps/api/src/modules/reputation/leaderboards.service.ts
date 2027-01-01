/**
 * Civic leaderboard engine — visible, motivating, privacy-respecting.
 *
 * Doctrine:
 *  - Snapshot-first: boards are computed into `leaderboard_entries` and
 *    served from cache — no read path aggregates from scratch. A closed
 *    window's rows are final; an open window lazily refreshes after
 *    `OPEN_TTL_MS` (eventual consistency, advertised in the response).
 *  - Membership comes from contribution jurisdiction snapshots written
 *    server-side at action time — never client-supplied location IDs.
 *  - Ranking is versioned (`v1`): score = windowed qualifying points,
 *    never raw submission volume. Integrity gate: users whose latest
 *    trust assessment is not leaderboard-eligible are excluded.
 *  - Privacy: opt-out removes a user from public boards entirely;
 *    identity modes render HANDLE | ALIAS (displayName) | ANONYMOUS —
 *    boards never carry coordinates, reports, or evidence.
 */
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type LeaderboardCategory,
  type LeaderboardPeriod,
  type LeaderboardScope,
  type User,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { leaderboardPeriodsRule, visibilityRule } from './reputation.service';

type Tx = Prisma.TransactionClient;

const ALGORITHM = 'v1';
/** Open-window snapshots refresh at most this often. */
const OPEN_TTL_MS = 15 * 60_000;
const ALL_TIME_START = new Date('2020-01-01T00:00:00Z');

export interface BoardQuery {
  category: LeaderboardCategory;
  period: LeaderboardPeriod;
  scope: LeaderboardScope;
  scopeId?: string;
  page?: number;
  pageSize?: number;
}

interface Scorer {
  points: number;
  qualifying: number;
  earliest: Date;
}

/** The configurable ranking rule — overridable via `leaderboard:algorithm`. */
interface RankingRule {
  tieBreakers: Array<'qualifying' | 'earliest' | 'handle'>;
  qualityWeight: number;
}

const DEFAULT_RANKING: RankingRule = {
  tieBreakers: ['qualifying', 'earliest', 'handle'],
  qualityWeight: 1.5, // quality-marked contributions weigh more, not more often
};

const QUALITY_BONUS = new Set(['VALIDATED', 'CORROBORATED', 'CONFIRMED_USEFUL']);
/** Rank ≤ this notifies once per board per window. */
const TOP_TIER = 3;
const COMMUNITY_TYPES = new Set([
  'COMMUNITY_CONTRIBUTION',
  'CIVIC_MISSION_COMPLETED',
  'COMMUNITY_MILESTONE',
]);

@Injectable()
export class LeaderboardsService {
  constructor(private readonly prisma: PrismaService) {}

  // ---- windows ---------------------------------------------------------------

  /** UTC window for a period at a point in time. ALL_TIME is unbounded. */
  windowFor(period: LeaderboardPeriod, at = new Date()): { start: Date; end: Date; closed: boolean } {
    const start = new Date(at);
    switch (period) {
      case 'DAILY':
        start.setUTCHours(0, 0, 0, 0);
        return { start, end: new Date(start.getTime() + 86_400_000), closed: false };
      case 'WEEKLY': {
        const day = (start.getUTCDay() + 6) % 7; // Monday-first ISO week
        start.setUTCHours(0, 0, 0, 0);
        start.setUTCDate(start.getUTCDate() - day);
        return { start, end: new Date(start.getTime() + 7 * 86_400_000), closed: false };
      }
      case 'MONTHLY':
        start.setUTCDate(1);
        start.setUTCHours(0, 0, 0, 0);
        return {
          start,
          end: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)),
          closed: false,
        };
      case 'QUARTERLY': {
        const q = Math.floor(start.getUTCMonth() / 3) * 3;
        start.setUTCMonth(q, 1);
        start.setUTCHours(0, 0, 0, 0);
        return {
          start,
          end: new Date(Date.UTC(start.getUTCFullYear(), q + 3, 1)),
          closed: false,
        };
      }
      case 'ANNUAL':
        start.setUTCMonth(0, 1);
        start.setUTCHours(0, 0, 0, 0);
        return {
          start,
          end: new Date(Date.UTC(start.getUTCFullYear() + 1, 0, 1)),
          closed: false,
        };
      case 'ALL_TIME':
        return { start: ALL_TIME_START, end: new Date(9999, 0, 1), closed: false };
    }
  }

  // ---- computation ------------------------------------------------------------

  /**
   * Materialize one board: gather the window's evaluated contributions
   * in scope, score each user per the category's versioned algorithm,
   * gate on integrity, rank with tie-breakers, upsert snapshot rows,
   * journal the run.
   */
  async compute(
    q: { category: LeaderboardCategory; period: LeaderboardPeriod; scope: LeaderboardScope; scopeId?: string },
    at = new Date(),
  ) {
    const started = Date.now();
    if (q.category === 'MONTHLY_CHAMPIONS' && q.period !== 'MONTHLY') {
      throw new BadRequestException('MONTHLY_CHAMPIONS only exists for the MONTHLY period');
    }
    if (!(await leaderboardPeriodsRule(this.prisma))[q.period]) {
      throw new BadRequestException(`The ${q.period} period is disabled by configuration`);
    }
    const rule = await this.rankingRule();
    const window = this.windowFor(q.period, at);
    const scopedWhere: Prisma.CivicContributionWhereInput = {
      status: 'EVALUATED',
      createdAt: { gte: window.start, lt: q.period === 'ALL_TIME' ? at : window.end },
      ...(q.scope === 'COUNTRY' ? { countryId: q.scopeId } : {}),
      ...(q.scope === 'ADMIN_AREA' ? { adminAreaId: q.scopeId } : {}),
      ...(q.scope === 'LOCALITY' ? { localityId: q.scopeId } : {}),
    };

    return this.prisma.$transaction(async (tx) => {
      const contributions = await tx.civicContribution.findMany({
        where: scopedWhere,
        select: {
          userId: true, contributionType: true, quality: true,
          awardedPoints: true, createdAt: true,
        },
      });
      // First-ever qualifying contribution per user — RISING membership test.
      const userIds = [...new Set(contributions.map((c) => c.userId))];
      const [firsts, accounts, assessments] = await Promise.all([
        tx.civicContribution.groupBy({
          by: ['userId'],
          where: { userId: { in: userIds }, status: 'EVALUATED' },
          _min: { createdAt: true },
        }),
        tx.reputationAccount.findMany({
          where: { userId: { in: userIds } },
          select: {
            userId: true, leaderboardOptOut: true, leaderboardIdentity: true,
            lifetimeEarned: true, qualifyingReports: true, validatedReports: true,
            confirmedValidations: true, acceptedCorrections: true,
          },
        }),
        tx.trustAssessment.findMany({
          where: { userId: { in: userIds } },
          orderBy: { computedAt: 'desc' },
          distinct: ['userId'],
          select: { userId: true, leaderboardEligible: true },
        }),
      ]);
      const firstAt = new Map(firsts.map((f) => [f.userId, f._min.createdAt!]));
      const accountOf = new Map(accounts.map((a) => [a.userId, a]));
      const eligible = new Map(assessments.map((a) => [a.userId, a.leaderboardEligible]));

      // Score each user for this category.
      const scorers = new Map<string, Scorer>();
      for (const c of contributions) {
        if (eligible.get(c.userId) === false) continue; // integrity gate
        if (accountOf.get(c.userId)?.leaderboardOptOut) continue; // privacy gate
        if (q.category === 'RISING' && !(firstAt.get(c.userId)! >= window.start && firstAt.get(c.userId)! < (q.period === 'ALL_TIME' ? at : window.end))) continue;
        const s = scorers.get(c.userId) ?? { points: 0, qualifying: 0, earliest: c.createdAt };
        if (c.awardedPoints > 0) {
          const quality = QUALITY_BONUS.has(c.quality) ? rule.qualityWeight : 1;
          switch (q.category) {
            case 'OVERALL':
            case 'MONTHLY_CHAMPIONS':
            case 'RISING':
              s.points += c.awardedPoints;
              s.qualifying += 1;
              break;
            case 'ALL_TIME': {
              const acc = accountOf.get(c.userId);
              s.points = acc?.lifetimeEarned ?? 0;
              s.qualifying = acc?.qualifyingReports ?? 0;
              break;
            }
            case 'MOST_VALIDATED':
              if (c.contributionType === 'REPORT_VALIDATED') { s.points += 1 * quality; s.qualifying += 1; }
              break;
            case 'TOP_VALIDATORS':
              if (c.contributionType === 'VALIDATION_CONFIRMED') { s.points += 1 * quality; s.qualifying += 1; }
              break;
            case 'COMMUNITY_IMPACT':
              if (COMMUNITY_TYPES.has(c.contributionType)) { s.points += c.awardedPoints * quality; s.qualifying += 1; }
              break;
          }
          if (c.createdAt < s.earliest) s.earliest = c.createdAt;
        }
        scorers.set(c.userId, s);
      }
      // ALL_TIME also admits users with lifetime points but no window rows.
      if (q.category === 'ALL_TIME') {
        for (const acc of accounts) {
          if (acc.lifetimeEarned > 0 && !scorers.has(acc.userId) && eligible.get(acc.userId) !== false && !acc.leaderboardOptOut) {
            scorers.set(acc.userId, {
              points: acc.lifetimeEarned,
              qualifying: acc.qualifyingReports,
              earliest: firstAt.get(acc.userId) ?? at,
            });
          }
        }
      }

      const handles = new Map(
        (await tx.user.findMany({
          where: { id: { in: [...scorers.keys()] } },
          select: { id: true, handle: true },
        })).map((u) => [u.id, u.handle]),
      );

      const rows = [...scorers.entries()]
        .filter(([, s]) => s.points > 0 || s.qualifying > 0)
        .sort((a, b) => {
          if (b[1].points !== a[1].points) return b[1].points - a[1].points;
          for (const tb of rule.tieBreakers) {
            if (tb === 'qualifying' && b[1].qualifying !== a[1].qualifying) return b[1].qualifying - a[1].qualifying;
            if (tb === 'earliest' && a[1].earliest.getTime() !== b[1].earliest.getTime()) return a[1].earliest.getTime() - b[1].earliest.getTime();
            if (tb === 'handle') {
              const cmp = (handles.get(a[0]) ?? '').localeCompare(handles.get(b[0]) ?? '');
              if (cmp !== 0) return cmp;
            }
          }
          return a[0].localeCompare(b[0]);
        });

      for (const [i, [userId, s]] of rows.entries()) {
        // Prisma's compound-unique where can't express NULL scopeId —
        // find+write instead; the @@unique key still guards duplicates.
        const existing = await tx.leaderboardEntry.findFirst({
          where: {
            category: q.category, period: q.period,
            windowStart: window.start, scope: q.scope,
            scopeId: q.scopeId ?? null, userId,
          },
        });
        const data = {
          score: s.points, rank: i + 1,
          periodPoints: s.points, qualifyingCount: s.qualifying,
          algorithm: ALGORITHM, computedAt: new Date(),
        };
        if (existing) {
          await tx.leaderboardEntry.update({ where: { id: existing.id }, data });
        } else {
          await tx.leaderboardEntry.create({
            data: {
              category: q.category, period: q.period,
              windowStart: window.start, windowEnd: window.end,
              scope: q.scope, scopeId: q.scopeId ?? null, userId,
              ...data,
            },
          });
        }
      }
      // Top-tier placements notify — dedupe key carries the window so a
      // member is told once per board per period, never on every refresh.
      const tier = rows.slice(0, TOP_TIER);
      if (tier.length) {
        const place = await this.scopeLabel(tx, q.scope, q.scopeId);
        const boardName = `${q.period === 'ALL_TIME' ? 'all-time' : q.period.toLowerCase()} ${place} board`;
        for (const [i, [userId]] of tier.entries()) {
          const rank = i + 1;
          await tx.outboxEvent.create({
            data: {
              aggregateType: 'REPUTATION',
              aggregateId: userId,
              eventType: 'reputation.leaderboard_placed',
              payload: {
                key: `board:${q.category}:${q.period}:${q.scope}:${q.scopeId ?? 'global'}:${window.start.toISOString()}:${userId}`,
                audience: 'users',
                userIds: [userId],
                title: `Leaderboard: #${rank}`,
                body: `You reached #${rank} on the ${boardName}.`,
                targetType: 'USER',
                targetId: userId,
              },
            },
          });
        }
      }
      // Users who dropped off the board entirely lose their stale row.
      await tx.leaderboardEntry.deleteMany({
        where: {
          category: q.category, period: q.period, windowStart: window.start,
          scope: q.scope, scopeId: q.scopeId ?? null,
          userId: { notIn: rows.map(([u]) => u) },
        },
      });
      await tx.leaderboardRun.create({
        data: {
          category: q.category, period: q.period,
          windowStart: window.start, windowEnd: window.end,
          scope: q.scope, scopeId: q.scopeId ?? null,
          algorithm: ALGORITHM,
          entriesWritten: rows.length,
          durationMs: Date.now() - started,
        },
      });
      return { entries: rows.length, window, durationMs: Date.now() - started };
    });
  }

  /** Display label for a scope — resolves the real geography name once. */
  private async scopeLabel(tx: Tx | PrismaService, scope: LeaderboardScope, scopeId?: string) {
    if (scope === 'GLOBAL' || !scopeId) return 'global';
    if (scope === 'COUNTRY') {
      const c = await tx.country.findUnique({ where: { id: scopeId }, select: { name: true } });
      return c?.name ?? 'country';
    }
    if (scope === 'ADMIN_AREA') {
      const a = await tx.administrativeArea.findUnique({ where: { id: scopeId }, select: { name: true } });
      return a?.name ?? 'region';
    }
    const l = await tx.locality.findUnique({ where: { id: scopeId }, select: { name: true } });
    return l?.name ?? 'locality';
  }

  /** Ensure a fresh-enough snapshot exists for an open window. */
  private async ensure(q: { category: LeaderboardCategory; period: LeaderboardPeriod; scope: LeaderboardScope; scopeId?: string }) {
    const window = this.windowFor(q.period);
    const latest = await this.prisma.leaderboardRun.findFirst({
      where: {
        category: q.category, period: q.period,
        windowStart: window.start, scope: q.scope, scopeId: q.scopeId ?? null,
      },
      orderBy: { computedAt: 'desc' },
    });
    const stale = !latest || Date.now() - latest.computedAt.getTime() > OPEN_TTL_MS;
    if (stale) await this.compute(q);
    return { window, computedAt: (latest && !stale ? latest : await this.prisma.leaderboardRun.findFirst({
      where: { category: q.category, period: q.period, windowStart: window.start, scope: q.scope, scopeId: q.scopeId ?? null },
      orderBy: { computedAt: 'desc' },
    }))?.computedAt };
  }

  // ---- reads -------------------------------------------------------------------

  /**
   * A snapshot page — paginated, privacy-presented. Rows carry a masked
   * identity, the score decomposition and the snapshot's freshness.
   */
  async board(q: BoardQuery) {
    if (!(await visibilityRule(this.prisma)).boards) {
      throw new NotFoundException('Leaderboards are currently private');
    }
    if (q.scope !== 'GLOBAL' && !q.scopeId) {
      throw new BadRequestException(`${q.scope} boards require a scopeId`);
    }
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 25));
    const { window, computedAt } = await this.ensure(q);

    const where = {
      category: q.category, period: q.period, windowStart: window.start,
      scope: q.scope, scopeId: q.scopeId ?? null,
    };
    const [entries, total] = await Promise.all([
      this.prisma.leaderboardEntry.findMany({
        where, orderBy: { rank: 'asc' },
        skip: (page - 1) * pageSize, take: pageSize,
        include: {
          user: {
            select: {
              id: true, handle: true,
              profile: { select: { displayName: true, avatarUrl: true } },
              reputationAccount: { select: { leaderboardOptOut: true, leaderboardIdentity: true } },
            },
          },
        },
      }),
      this.prisma.leaderboardEntry.count({ where }),
    ]);
    return {
      category: q.category, period: q.period, scope: q.scope, scopeId: q.scopeId ?? null,
      window: { start: window.start, end: window.end },
      snapshotAt: computedAt,
      algorithm: ALGORITHM,
      page, pageSize, total,
      entries: entries
        .filter((e) => !e.user.reputationAccount?.leaderboardOptOut)
        .map((e) => ({
          rank: e.rank,
          score: e.score,
          periodPoints: e.periodPoints,
          qualifyingCount: e.qualifyingCount,
          identity: this.identity(e.user),
        })),
    };
  }

  /** A user's own position on a board — even when mid-table. */
  async position(userId: string, q: Omit<BoardQuery, 'page' | 'pageSize'>) {
    if (q.scope !== 'GLOBAL' && !q.scopeId) {
      throw new BadRequestException(`${q.scope} boards require a scopeId`);
    }
    const { window } = await this.ensure(q);
    const entry = await this.prisma.leaderboardEntry.findFirst({
      where: {
        category: q.category, period: q.period, windowStart: window.start,
        scope: q.scope, scopeId: q.scopeId ?? null, userId,
      },
    });
    const account = await this.prisma.reputationAccount.findUnique({
      where: { userId },
      select: { leaderboardOptOut: true },
    });
    return {
      category: q.category, period: q.period, scope: q.scope, scopeId: q.scopeId ?? null,
      window: { start: window.start, end: window.end },
      optedOut: account?.leaderboardOptOut ?? false,
      position: entry ? { rank: entry.rank, score: entry.score, periodPoints: entry.periodPoints, qualifyingCount: entry.qualifyingCount } : null,
    };
  }

  /** Privacy prefs — opt out of public rankings / choose display identity. */
  async setPrefs(userId: string, prefs: { optOut?: boolean; identity?: string }) {
    if (prefs.identity && !['HANDLE', 'ALIAS', 'ANONYMOUS'].includes(prefs.identity)) {
      throw new BadRequestException('identity must be HANDLE, ALIAS or ANONYMOUS');
    }
    const account = await this.prisma.reputationAccount.upsert({
      where: { userId },
      create: {
        userId,
        leaderboardOptOut: prefs.optOut ?? false,
        leaderboardIdentity: prefs.identity ?? 'HANDLE',
      },
      update: {
        ...(prefs.optOut !== undefined ? { leaderboardOptOut: prefs.optOut } : {}),
        ...(prefs.identity !== undefined ? { leaderboardIdentity: prefs.identity } : {}),
      },
    });
    return {
      leaderboardOptOut: account.leaderboardOptOut,
      leaderboardIdentity: account.leaderboardIdentity,
    };
  }

  async getPrefs(userId: string) {
    const account = await this.prisma.reputationAccount.findUnique({ where: { userId } });
    return {
      leaderboardOptOut: account?.leaderboardOptOut ?? false,
      leaderboardIdentity: account?.leaderboardIdentity ?? 'HANDLE',
    };
  }

  /** Computation journal — ops observability + staleness audit. */
  runs(limit = 50) {
    return this.prisma.leaderboardRun.findMany({
      orderBy: { computedAt: 'desc' },
      take: limit,
    });
  }

  // ---- internals ----------------------------------------------------------------

  /** Masked identity per prefs — anonymous is a stable non-identifying tag. */
  private identity(user: {
    id: string; handle: string;
    profile?: { displayName: string; avatarUrl: string | null } | null;
    reputationAccount?: { leaderboardIdentity: string } | null;
  }) {
    const mode = user.reputationAccount?.leaderboardIdentity ?? 'HANDLE';
    if (mode === 'ANONYMOUS') {
      return { kind: 'ANONYMOUS' as const, label: `Contributor ${user.id.slice(0, 6)}`, avatarUrl: null, userId: null };
    }
    if (mode === 'ALIAS' && user.profile?.displayName) {
      return { kind: 'ALIAS' as const, label: user.profile.displayName, avatarUrl: user.profile.avatarUrl, userId: null };
    }
    return { kind: 'HANDLE' as const, label: user.handle, avatarUrl: user.profile?.avatarUrl ?? null, userId: user.id };
  }

  /** The versioned ranking rule — `leaderboard:algorithm` rule overrides. */
  private async rankingRule(): Promise<RankingRule> {
    const row = await this.prisma.reputationRule.findUnique({ where: { key: 'leaderboard:algorithm' } });
    const value = row?.value as unknown as Partial<RankingRule> | undefined;
    if (!value?.tieBreakers) return DEFAULT_RANKING;
    return { ...DEFAULT_RANKING, ...value };
  }
}
