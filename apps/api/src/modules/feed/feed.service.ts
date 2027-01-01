import { Injectable } from '@nestjs/common';
import type { Prisma, ReactionKind, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';
import { DiplomaticService } from '../diplomatic/diplomatic.service';

type Segment = 'global' | 'local' | 'following' | 'for-you';
export type FeedSort = 'ranked' | 'new';

export interface FeedQuery extends CursorQueryDto {
  adminAreaId?: string;
  countryId?: string;
  categoryId?: string;
  sort?: FeedSort;
}

const CARD_SELECT = {
  id: true, publicRef: true, reportType: true, title: true, description: true,
  verificationStatus: true, incidentStatus: true, lifecycle: true,
  publishedAt: true, createdAt: true, eventAt: true, anonymousDisplay: true,
  category: { select: { key: true, label: true } },
  country: { select: { iso2: true, name: true } },
  adminArea: { select: { name: true } },
  locality: { select: { name: true } },
  author: {
    select: {
      id: true, handle: true,
      profile: { select: { displayName: true, avatarUrl: true, isVerified: true } },
    },
  },
  authorId: true,
  media: {
    where: { processingStatus: 'READY' },
    orderBy: { position: 'asc' },
    take: 1,
    select: { kind: true, url: true, thumbnailUrl: true, renditions: true, width: true, height: true },
  },
  _count: {
    select: { confirmations: true, comments: true, updates: true, reposts: true },
  },
} satisfies Prisma.IntelReportSelect;

type CardRow = Prisma.IntelReportGetPayload<{ select: typeof CARD_SELECT }>;

@Injectable()
export class FeedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
    private readonly redis: RedisService,
  ) {}

  /**
   * anonymousDisplay hides BOTH author fields in output — never in
   * queries. `authorId` alone deanonymizes; only the author themselves
   * keeps the linkage (staff reveal is the audited admin endpoint).
   */
  private present<T extends { anonymousDisplay: boolean; authorId?: string | null }>(
    row: T,
    viewer?: User,
  ): T {
    const r = row as Record<string, unknown>;
    if (row.anonymousDisplay && row.authorId !== viewer?.id) {
      r.author = null;
      r.authorId = null;
    }
    delete r.anonymousDisplay;
    return row;
  }

  /** Authors the viewer must never see: people they blocked/muted + people who blocked them. */
  private async excludedAuthorIds(viewer?: User): Promise<string[]> {
    if (!viewer) return [];
    const [blocked, blockedBy, muted] = await Promise.all([
      this.prisma.userBlock.findMany({ where: { blockerId: viewer.id }, select: { blockedId: true } }),
      this.prisma.userBlock.findMany({ where: { blockedId: viewer.id }, select: { blockerId: true } }),
      this.prisma.userMute.findMany({ where: { muterId: viewer.id }, select: { mutedId: true } }),
    ]);
    return [
      ...blocked.map((b) => b.blockedId),
      ...blockedBy.map((b) => b.blockerId),
      ...muted.map((m) => m.mutedId),
    ];
  }

  /** First-page cache — ranked feeds are per-viewer; 30s TTL. */
  private async cached<T>(key: string, compute: () => Promise<T>): Promise<T> {
    try {
      const client = this.redis.getClient();
      const hit = await client.get(key);
      if (hit) return JSON.parse(hit) as T;
      const value = await compute();
      await client.setex(key, 30, JSON.stringify(value));
      return value;
    } catch {
      return compute(); // Redis down → compute straight through
    }
  }

  async list(segment: Segment, q: FeedQuery, viewer?: User) {
    const cacheable = !q.cursor;
    const key = `feed:v1:${segment}:${q.sort ?? 'ranked'}:${viewer?.id ?? 'anon'}:` +
      `${q.countryId ?? ''}:${q.adminAreaId ?? ''}:${q.categoryId ?? ''}:${q.limit ?? 20}`;
    if (cacheable) return this.cached(key, () => this.compute(segment, q, viewer));
    return this.compute(segment, q, viewer);
  }

  private async compute(segment: Segment, q: FeedQuery, viewer?: User) {
    const restricted = await this.diplomatic.restrictedCountryIds(viewer);
    const excluded = await this.excludedAuthorIds(viewer);
    const where: Prisma.IntelReportWhereInput = {
      lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
      visibility: 'PUBLIC',
      deletedAt: null,
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      countryId: {
        ...(q.countryId ? { equals: q.countryId } : {}),
        ...(restricted.length ? { notIn: restricted } : {}),
      },
      ...(excluded.length ? { authorId: { notIn: excluded } } : {}),
    };

    if (segment === 'local') {
      if (q.adminAreaId) where.adminAreaId = q.adminAreaId;
      else if (viewer) {
        const followed = await this.prisma.areaFollow.findMany({
          where: { userId: viewer.id },
          select: { adminAreaId: true },
        });
        where.adminAreaId = { in: followed.map((f) => f.adminAreaId) };
      }
    }

    if (segment === 'following' && viewer) {
      const [users, areas] = await Promise.all([
        this.prisma.userFollow.findMany({ where: { followerId: viewer.id }, select: { followedId: true } }),
        this.prisma.areaFollow.findMany({ where: { userId: viewer.id }, select: { adminAreaId: true } }),
      ]);
      const followedIds = users.map((u) => u.followedId);
      where.OR = [
        { authorId: { in: followedIds } },
        { adminAreaId: { in: areas.map((a) => a.adminAreaId) } },
        // Reposts by followed accounts surface the original report —
        // one row, so reposts dedupe for free.
        { reposts: { some: { userId: { in: followedIds } } } },
      ];
    }

    // ---- ranked For-You: score-aware keyset cursor -------------------------
    // Only for-you ranks — other segments are intentionally chronological.
    // A ranked following feed would need its follow-scoping inside the SQL;
    // rather than duplicate the WHERE, for-you owns the ranking lane.
    if (segment === 'for-you' && q.sort !== 'new') {
      return this.rankedPage(q, viewer, restricted, excluded);
    }

    const page = await paginateById(this.prisma.intelReport, q, {
      where,
      select: CARD_SELECT,
    });
    const items = await this.hydrate(page.items as unknown as CardRow[], viewer);
    return { items, meta: { nextCursor: page.nextCursor } };
  }

  /**
   * For-You ranking — local relevance + global importance + freshness +
   * followed interests + credibility signals, scored in SQL and paginated
   * by a (score, id) keyset cursor so pages never overlap or drift.
   */
  private async rankedPage(
    q: FeedQuery,
    viewer: User | undefined,
    restricted: string[],
    excluded: string[],
  ) {
    const limit = q.limit ?? 20;
    const viewerId = viewer?.id ?? null;
    const viewerCountry = viewer
      ? (await this.prisma.userProfile.findUnique({
          where: { userId: viewer.id },
          select: { countryId: true },
        }))?.countryId ?? null
      : null;

    // Opaque keyset cursor: base64("score|id|evalTs"). evalTs pins the
    // freshness instant — without it now() drifts between page requests
    // and boundary rows decay below the cursor, repeating on page 2+.
    let cursorScore = 9e15;
    let cursorId = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
    let evalTs = Date.now();
    if (q.cursor) {
      try {
        const [s, i, t] = Buffer.from(q.cursor, 'base64').toString('utf8').split('|');
        const parsed = Number(s);
        const ts = Number(t);
        if (Number.isFinite(parsed) && i) {
          cursorScore = parsed;
          cursorId = i;
          if (Number.isFinite(ts) && ts > 0) evalTs = ts;
        }
      } catch {
        /* bad cursor → start from top */
      }
    }
    const evalAt = new Date(evalTs).toISOString();

    const restrictedArr = restricted.length ? restricted : null;
    const excludedArr = excluded.length ? excluded : null;

    const rows = await this.prisma.$queryRaw<Array<{ id: string; score: number }>>`
      WITH ranked AS (
        SELECT r.id,
          (
            -- freshness: 24h half-life — pinned instant, stable across pages
            exp(-extract(epoch from (${evalAt}::timestamptz - coalesce(r.published_at, r.created_at))) / 86400.0) * 3.0
            -- importance: confirmations + reposts + comments, log-damped
            + ln(1 + COALESCE(co.c, 0)) * 2.0
            + ln(1 + COALESCE(rp.c, 0)) * 1.5
            + ln(1 + COALESCE(cm.c, 0)) * 0.5
            -- verification credibility
            + CASE r.verification_status
                WHEN 'VERIFIED' THEN 2.0
                WHEN 'CORROBORATED' THEN 1.0
                WHEN 'DISPUTED' THEN -1.5
                WHEN 'FALSE_OR_RETRACTED' THEN -4.0
                ELSE 0 END
            -- followed interests
            + CASE WHEN fu.followed_id IS NOT NULL THEN 1.4 ELSE 0 END
            + CASE WHEN fa.admin_area_id IS NOT NULL THEN 1.0 ELSE 0 END
            -- explicit personalization (Prompt 13): followed topics (any
            -- subcategory level) + geo follows at every granularity. EXISTS —
            -- never duplicates rows the way a second JOIN could.
            + CASE WHEN EXISTS(
                SELECT 1 FROM category_follows cf
                WHERE cf.user_id = ${viewerId}::uuid AND cf.category_id = r.category_id)
              THEN 0.9 ELSE 0 END
            + CASE WHEN EXISTS(
                SELECT 1 FROM geo_follows gf
                WHERE gf.user_id = ${viewerId}::uuid
                  AND (gf.locality_id = r.locality_id
                       OR gf.admin_area_id = r.admin_area_id
                       OR gf.country_id = r.country_id))
              THEN 0.7 ELSE 0 END
            -- local relevance
            + CASE WHEN ${viewerCountry}::uuid IS NOT NULL AND r.country_id = ${viewerCountry}::uuid
                THEN 0.8 ELSE 0 END
            -- author credibility
            + CASE WHEN up.is_verified THEN 0.5 ELSE 0 END
            + CASE WHEN up.residency_verified THEN 0.3 ELSE 0 END
          ) AS score
        FROM intel_reports r
        LEFT JOIN (SELECT report_id, count(*) AS c FROM intel_confirmations GROUP BY report_id) co
          ON co.report_id = r.id
        LEFT JOIN (SELECT report_id, count(*) AS c FROM reposts GROUP BY report_id) rp
          ON rp.report_id = r.id
        LEFT JOIN (SELECT report_id, count(*) AS c
                   FROM comments WHERE status = 'VISIBLE' AND deleted_at IS NULL
                   GROUP BY report_id) cm
          ON cm.report_id = r.id
        LEFT JOIN user_follows fu
          ON fu.follower_id = ${viewerId}::uuid AND fu.followed_id = r.author_id
        LEFT JOIN area_follows fa
          ON fa.user_id = ${viewerId}::uuid AND fa.admin_area_id = r.admin_area_id
        LEFT JOIN user_profiles up ON up.user_id = r.author_id
        WHERE r.lifecycle IN ('PUBLISHED', 'UPDATED', 'CORRECTED')
          AND r.visibility = 'PUBLIC'
          AND r.deleted_at IS NULL
          AND (${restrictedArr}::uuid[] IS NULL OR r.country_id <> ALL(${restrictedArr}::uuid[]))
          AND (${excludedArr}::uuid[] IS NULL OR r.author_id <> ALL(${excludedArr}::uuid[]))
          AND (${q.categoryId ?? null}::uuid IS NULL OR r.category_id = ${q.categoryId ?? null}::uuid)
          AND (${q.countryId ?? null}::uuid IS NULL OR r.country_id = ${q.countryId ?? null}::uuid)
      )
      SELECT id, score FROM ranked
      WHERE (score, id) < (${cursorScore}::float8, ${cursorId}::uuid)
      ORDER BY score DESC, id DESC
      LIMIT ${limit + 1}`;

    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const ids = page.map((r) => r.id);
    if (!ids.length) return { items: [], meta: { nextCursor: null } };

    const items = await this.prisma.intelReport.findMany({
      where: { id: { in: ids } },
      select: CARD_SELECT,
    });
    const order = new Map(ids.map((id, i) => [id, i]));
    items.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

    const last = page[page.length - 1];
    const nextCursor = hasMore
      ? Buffer.from(`${last.score}|${last.id}|${evalTs}`).toString('base64')
      : null;

    return { items: await this.hydrate(items, viewer), meta: { nextCursor } };
  }

  private async hydrate(items: CardRow[], viewer?: User) {
    const ids = items.map((i) => i.id);
    if (!ids.length) return [];

    // Reaction tallies + viewer's own interaction state, batched per page.
    const [reactionCounts, viewerReactions, viewerReposts, viewerBookmarks] = await Promise.all([
      this.prisma.reaction.groupBy({
        by: ['targetId', 'kind'],
        where: { targetType: 'REPORT', targetId: { in: ids } },
        _count: { _all: true },
      }),
      viewer
        ? this.prisma.reaction.findMany({
            where: { userId: viewer.id, targetType: 'REPORT', targetId: { in: ids } },
            select: { targetId: true, kind: true },
          })
        : Promise.resolve([]),
      viewer
        ? this.prisma.repost.findMany({
            where: { userId: viewer.id, reportId: { in: ids } },
            select: { reportId: true },
          })
        : Promise.resolve([]),
      viewer
        ? this.prisma.bookmark.findMany({
            where: { userId: viewer.id, reportId: { in: ids } },
            select: { reportId: true },
          })
        : Promise.resolve([]),
    ]);

    const countMap = new Map<string, Partial<Record<ReactionKind, number>>>();
    for (const r of reactionCounts) {
      const m = countMap.get(r.targetId) ?? {};
      m[r.kind] = r._count._all;
      countMap.set(r.targetId, m);
    }
    const myReacts = new Map<string, string[]>();
    for (const r of viewerReactions) {
      myReacts.set(r.targetId, [...(myReacts.get(r.targetId) ?? []), r.kind]);
    }
    const myReposts = new Set(viewerReposts.map((r) => r.reportId));
    const myBookmarks = new Set(viewerBookmarks.map((b) => b.reportId));

    return items.map((row) => {
      const counts = countMap.get(row.id) ?? {};
      const reactionTotal = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
      return {
        ...this.present(row, viewer),
        stats: {
          confirmations: row._count.confirmations,
          comments: row._count.comments,
          updates: row._count.updates,
          reposts: row._count.reposts,
          reactions: reactionTotal,
          reactionsByKind: counts,
        },
        viewer: viewer
          ? {
              reactions: myReacts.get(row.id) ?? [],
              reposted: myReposts.has(row.id),
              bookmarked: myBookmarks.has(row.id),
            }
          : undefined,
      };
    });
  }
}
