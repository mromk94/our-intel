import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ContentReportReason,
  ReactionKind,
  TargetType,
  type ReportProvenance,
  type User,
} from '@prisma/client';
import { idOrPublicRef } from '../../common/identifiers';
import { assertNotRestricted } from '../../common/restrictions';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';
import { recordReputation } from '../../common/reputation';
import { contributionKey, recordContribution } from '../../common/ledger';
import { PrismaService } from '../../prisma/prisma.service';

const AUTHOR_MINI = {
  id: true, handle: true,
  profile: { select: { displayName: true, avatarUrl: true, isVerified: true } },
} as const;

const AGENT_MINI = {
  id: true, clientId: true, name: true, provider: true, agentType: true,
} as const;

/**
 * CONNECT-15 — server-side provenance facts. Callers pass WHO the
 * executor was (agent identity comes from the authenticated context,
 * never request input); the category is derived here so an agent can
 * never label its own output human-authored.
 */
export interface ActionProvenance {
  agentId?: string;
  approved?: boolean;
  scheduled?: boolean;
}

export const provenanceStamp = (p?: ActionProvenance): {
  authoredVia: ReportProvenance; authorAgentId: string | null;
} => {
  if (!p?.agentId) return { authoredVia: 'HUMAN', authorAgentId: null };
  const authoredVia: ReportProvenance = p.scheduled
    ? 'AGENT_SCHEDULED'
    : p.approved ? 'AI_PREPARED_HUMAN_APPROVED' : 'AGENT_SUBMITTED';
  return { authoredVia, authorAgentId: p.agentId };
};

@Injectable()
export class InteractionsService {
  constructor(private readonly prisma: PrismaService) {}

  private async reportUuid(idOrRef: string) {
    const r = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(idOrRef), deletedAt: null },
      select: { id: true },
    });
    if (!r) throw new NotFoundException('Report not found');
    return r.id;
  }

  private async incidentUuid(idOrRef: string) {
    const i = await this.prisma.incident.findFirst({
      where: { ...idOrPublicRef(idOrRef), deletedAt: null },
      select: { id: true },
    });
    if (!i) throw new NotFoundException('Incident not found');
    return i.id;
  }

  /** Community-restriction scoping — the geo a comment/reaction lands in. */
  private async reportGeo(reportId: string) {
    const r = await this.prisma.intelReport.findUnique({
      where: { id: reportId },
      select: { countryId: true, adminAreaId: true, localityId: true },
    });
    return r ?? undefined;
  }

  private async incidentGeo(incidentId: string) {
    const i = await this.prisma.incident.findUnique({
      where: { id: incidentId },
      select: { countryId: true, adminAreaId: true },
    });
    return i ?? undefined;
  }

  // ---- comments ------------------------------------------------------------

  /** Top-level comments, each carrying reply count + first 2 replies. */
  async comments(idOrRef: string, q: CursorQueryDto, viewer?: User) {
    const reportId = await this.reportUuid(idOrRef);
    const page = await paginateById(this.prisma.comment, q, {
      where: { reportId, parentId: null, status: 'VISIBLE', deletedAt: null },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, body: true, createdAt: true, updatedAt: true, authoredVia: true,
        author: { select: AUTHOR_MINI },
        authorAgent: { select: AGENT_MINI },
        _count: { select: { replies: { where: { status: 'VISIBLE', deletedAt: null } } } },
        replies: {
          where: { status: 'VISIBLE', deletedAt: null },
          orderBy: { createdAt: 'asc' },
          take: 2,
          select: {
            id: true, body: true, createdAt: true, authoredVia: true,
            author: { select: AUTHOR_MINI },
            authorAgent: { select: AGENT_MINI },
          },
        },
      },
    });
    const items = await this.decorateComments(page.items, viewer?.id);
    return { items, meta: { nextCursor: page.nextCursor } };
  }

  /**
   * Attach per-kind reaction counts + the viewer's own reaction kinds to a
   * comment tree. Reactions are polymorphic (no FK relation), so aggregates
   * come from a single groupBy + one viewer lookup — no N+1.
   */
  private async decorateComments<T extends { id: string; replies?: unknown[]; _count?: { replies: number } }>(
    items: T[], viewerId?: string,
  ) {
    const ids: string[] = [];
    const collect = (c: { id: string; replies?: unknown[] }) => {
      ids.push(c.id);
      (c.replies as { id: string }[] | undefined)?.forEach(collect);
    };
    items.forEach(collect);
    if (!ids.length) return items;

    const [counts, mine] = await Promise.all([
      this.prisma.reaction.groupBy({
        by: ['targetId', 'kind'],
        where: { targetType: 'COMMENT', targetId: { in: ids } },
        _count: { _all: true },
      }),
      viewerId
        ? this.prisma.reaction.findMany({
            where: { userId: viewerId, targetType: 'COMMENT', targetId: { in: ids } },
            select: { targetId: true, kind: true },
          })
        : Promise.resolve([]),
    ]);

    const countMap = new Map<string, Record<string, number>>();
    for (const r of counts) {
      const m = countMap.get(r.targetId) ?? {};
      m[r.kind] = r._count._all;
      countMap.set(r.targetId, m);
    }
    const mineMap = new Map<string, string[]>();
    for (const r of mine) {
      const arr = mineMap.get(r.targetId) ?? [];
      arr.push(r.kind);
      mineMap.set(r.targetId, arr);
    }

    const apply = (c: { id: string; replies?: unknown[]; _count?: { replies: number } }): Record<string, unknown> => ({
      ...c,
      reactionCounts: countMap.get(c.id) ?? {},
      viewerReactions: mineMap.get(c.id) ?? [],
      replyCount: c._count?.replies ?? 0,
      replies: (c.replies as { id: string }[] | undefined)?.map(apply),
    });
    return items.map((c) => apply(c) as T & {
      reactionCounts: Record<string, number>; viewerReactions: string[]; replyCount: number;
    });
  }

  async replies(commentId: string, q: CursorQueryDto, viewer?: User) {
    const page = await paginateById(this.prisma.comment, q, {
      where: { parentId: commentId, status: 'VISIBLE', deletedAt: null },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true, body: true, createdAt: true, updatedAt: true, authoredVia: true,
        author: { select: AUTHOR_MINI },
        authorAgent: { select: AGENT_MINI },
        _count: { select: { replies: { where: { status: 'VISIBLE', deletedAt: null } } } },
      },
    });
    const items = await this.decorateComments(page.items, viewer?.id);
    return { items, meta: { nextCursor: page.nextCursor } };
  }

  async addComment(idOrRef: string, user: User, dto: { body: string; parentId?: string }, provenance?: ActionProvenance) {
    const reportId = await this.reportUuid(idOrRef);
    await assertNotRestricted(this.prisma, user.id, 'COMMENT', await this.reportGeo(reportId));
    if (dto.parentId) {
      const parent = await this.prisma.comment.findFirst({
        where: { id: dto.parentId, reportId, status: 'VISIBLE', deletedAt: null },
        select: { id: true },
      });
      if (!parent) throw new BadRequestException('Parent comment not found on this report');
    }
    const comment = await this.prisma.comment.create({
      data: {
        reportId, parentId: dto.parentId ?? null, authorId: user.id, body: dto.body,
        ...provenanceStamp(provenance),
      },
      select: {
        id: true, body: true, createdAt: true, parentId: true, authoredVia: true,
        author: { select: AUTHOR_MINI },
        authorAgent: { select: AGENT_MINI },
      },
    });
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'INTEL_REPORT',
        aggregateId: reportId,
        eventType: 'intel.comment.added',
        payload: { commentId: comment.id, authorId: user.id, parentId: dto.parentId ?? null },
      },
    });
    return { ...comment, reactionCounts: {}, viewerReactions: [], replyCount: 0, replies: [] };
  }

  // ---- incident-room discussion (Prompt 16) --------------------------------

  /** Same thread shape as report comments, scoped to the incident. */
  async incidentComments(idOrRef: string, q: CursorQueryDto, viewer?: User) {
    const incidentId = await this.incidentUuid(idOrRef);
    const page = await paginateById(this.prisma.comment, q, {
      where: { incidentId, parentId: null, status: 'VISIBLE', deletedAt: null },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, body: true, createdAt: true, updatedAt: true, authoredVia: true,
        author: { select: AUTHOR_MINI },
        authorAgent: { select: AGENT_MINI },
        _count: { select: { replies: { where: { status: 'VISIBLE', deletedAt: null } } } },
        replies: {
          where: { status: 'VISIBLE', deletedAt: null },
          orderBy: { createdAt: 'asc' },
          take: 2,
          select: {
            id: true, body: true, createdAt: true, authoredVia: true,
            author: { select: AUTHOR_MINI },
            authorAgent: { select: AGENT_MINI },
          },
        },
      },
    });
    const items = await this.decorateComments(page.items, viewer?.id);
    return { items, meta: { nextCursor: page.nextCursor } };
  }

  async addIncidentComment(idOrRef: string, user: User, dto: { body: string; parentId?: string }, provenance?: ActionProvenance) {
    const incidentId = await this.incidentUuid(idOrRef);
    await assertNotRestricted(this.prisma, user.id, 'COMMENT', await this.incidentGeo(incidentId));
    if (dto.parentId) {
      const parent = await this.prisma.comment.findFirst({
        where: { id: dto.parentId, incidentId, status: 'VISIBLE', deletedAt: null },
        select: { id: true },
      });
      if (!parent) throw new BadRequestException('Parent comment not found in this room');
    }
    const comment = await this.prisma.comment.create({
      data: {
        incidentId, parentId: dto.parentId ?? null, authorId: user.id, body: dto.body,
        ...provenanceStamp(provenance),
      },
      select: {
        id: true, body: true, createdAt: true, parentId: true, authoredVia: true,
        author: { select: AUTHOR_MINI },
        authorAgent: { select: AGENT_MINI },
      },
    });
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'INCIDENT',
        aggregateId: incidentId,
        eventType: 'incident.comment.added',
        payload: { commentId: comment.id, authorId: user.id, parentId: dto.parentId ?? null },
      },
    });
    return { ...comment, reactionCounts: {}, viewerReactions: [], replyCount: 0, replies: [] };
  }

  async editComment(commentId: string, user: User, body: string) {
    const c = await this.prisma.comment.findUnique({ where: { id: commentId } });
    if (!c || c.deletedAt) throw new NotFoundException('Comment not found');
    if (c.authorId !== user.id) throw new ForbiddenException('Only the author can edit');
    return this.prisma.comment.update({ where: { id: c.id }, data: { body } });
  }

  async deleteComment(commentId: string, user: User) {
    const c = await this.prisma.comment.findUnique({ where: { id: commentId } });
    if (!c || c.deletedAt) throw new NotFoundException('Comment not found');
    const isStaff = user.role === 'PLATFORM_ADMIN' || user.role === 'MODERATOR';
    if (c.authorId !== user.id && !isStaff) {
      throw new ForbiddenException('Only the author or moderators can delete');
    }
    await this.prisma.comment.update({
      where: { id: c.id },
      data: { deletedAt: new Date(), status: 'REMOVED' },
    });
    return { id: c.id, deleted: true };
  }

  // ---- reactions -------------------------------------------------------------

  async react(targetType: TargetType, targetIdOrRef: string, kind: ReactionKind, user: User, provenance?: ActionProvenance) {
    if (!Object.values(ReactionKind).includes(kind)) {
      throw new BadRequestException(`Unknown reaction kind '${kind}'`);
    }
    const targetId =
      targetType === 'REPORT' ? await this.reportUuid(targetIdOrRef) : targetIdOrRef;
    await assertNotRestricted(
      this.prisma, user.id, 'REACT',
      targetType === 'REPORT' ? await this.reportGeo(targetId) : undefined,
    );
    // Idempotent — unique(userId, targetType, targetId, kind).
    await this.prisma.reaction.upsert({
      where: {
        userId_targetType_targetId_kind: { userId: user.id, targetType, targetId, kind },
      },
      create: { userId: user.id, targetType, targetId, kind, ...provenanceStamp(provenance) },
      update: {},
    });
    if (targetType === 'REPORT') {
      await this.prisma.outboxEvent.create({
        data: {
          aggregateType: 'INTEL_REPORT',
          aggregateId: targetId,
          eventType: 'intel.reaction.added',
          payload: { targetType, targetId, kind, actorId: user.id },
        },
      });
    }
    return { targetType, targetId, kind, active: true };
  }

  async unreact(targetType: TargetType, targetIdOrRef: string, kind: ReactionKind, user: User) {
    const targetId =
      targetType === 'REPORT' ? await this.reportUuid(targetIdOrRef) : targetIdOrRef;
    await this.prisma.reaction.deleteMany({
      where: { userId: user.id, targetType, targetId, kind },
    });
    return { targetType, targetId, kind, active: false };
  }

  // ---- reposts -----------------------------------------------------------------

  async repost(idOrRef: string, user: User) {
    const reportId = await this.reportUuid(idOrRef);
    const report = await this.prisma.intelReport.findUnique({
      where: { id: reportId },
      select: {
        authorId: true, lifecycle: true,
        countryId: true, adminAreaId: true, localityId: true,
      },
    });
    if (!report || !['PUBLISHED', 'UPDATED', 'CORRECTED'].includes(report.lifecycle)) {
      throw new BadRequestException('Only published reports can be reposted');
    }
    await this.prisma.repost.upsert({
      where: { userId_reportId: { userId: user.id, reportId } },
      create: { userId: user.id, reportId },
      update: {},
    });
    await recordReputation(this.prisma, {
      userId: report.authorId ?? user.id,
      kind: 'CORROBORATED_REPORT',
      subjectType: 'intel_report',
      subjectId: reportId,
      note: 'repost',
    });
    // Corroboration is a once-per-report milestone (rule: maxPerSource 1 +
    // a source-scoped idempotency key) — the first independent corroboration
    // credits the author; later reposts are ledger-no-ops.
    await recordContribution(this.prisma, {
      userId: report.authorId ?? user.id,
      contributionType: 'REPORT_CORROBORATED',
      sourceType: 'intel_report', sourceId: reportId,
      countryId: report.countryId, adminAreaId: report.adminAreaId,
      localityId: report.localityId,
      quality: 'CORROBORATED',
      idempotencyKey: contributionKey('REPORT_CORROBORATED', 'intel_report', reportId),
      metadata: { via: 'repost', corroboratorId: user.id },
    });
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'INTEL_REPORT',
        aggregateId: reportId,
        eventType: 'intel.repost.added',
        payload: { reportId, actorId: user.id },
      },
    });
    return { reportId, reposted: true };
  }

  async unrepost(idOrRef: string, user: User) {
    const reportId = await this.reportUuid(idOrRef);
    await this.prisma.repost.deleteMany({ where: { userId: user.id, reportId } });
    return { reportId, reposted: false };
  }

  // ---- bookmarks -----------------------------------------------------------------

  async bookmark(idOrRef: string, user: User, provenance?: ActionProvenance) {
    const reportId = await this.reportUuid(idOrRef);
    await this.prisma.bookmark.upsert({
      where: { userId_reportId: { userId: user.id, reportId } },
      create: { userId: user.id, reportId, ...provenanceStamp(provenance) },
      update: {},
    });
    return { reportId, bookmarked: true };
  }

  async unbookmark(idOrRef: string, user: User) {
    const reportId = await this.reportUuid(idOrRef);
    await this.prisma.bookmark.deleteMany({ where: { userId: user.id, reportId } });
    return { reportId, bookmarked: false };
  }

  async myBookmarks(user: User, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.bookmark, q, {
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      select: {
        createdAt: true,
        report: {
          select: {
            id: true, publicRef: true, title: true, description: true,
            verificationStatus: true, incidentStatus: true, publishedAt: true,
            country: { select: { iso2: true, name: true } },
            adminArea: { select: { name: true } },
            category: { select: { key: true, label: true } },
          },
        },
      },
    });
    return {
      items: (page.items as unknown as Array<{ createdAt: Date; report: unknown }>).map((b) => ({
        since: b.createdAt,
        report: b.report,
      })),
      meta: { nextCursor: page.nextCursor },
    };
  }

  // ---- content reports ------------------------------------------------------------

  async reportContent(
    targetType: TargetType,
    idOrRef: string,
    dto: { reason: ContentReportReason; detail?: string },
    user: User,
  ) {
    const targetId = targetType === 'REPORT' ? await this.reportUuid(idOrRef) : idOrRef;
    const row = await this.prisma.contentReport.create({
      data: {
        reporterId: user.id, targetType, targetId,
        reason: dto.reason, detail: dto.detail ?? null,
      },
    });
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'CONTENT_REPORT',
        aggregateId: row.id,
        eventType: 'moderation.content_reported',
        payload: { targetType, targetId, reason: dto.reason },
      },
    });
    return { id: row.id, status: 'OPEN' };
  }

  /**
   * The viewer's own interaction state on a report — drives optimistic UI.
   */
  async viewerState(reportId: string, user: User) {
    const [reactions, repost, bookmark, confirmation] = await Promise.all([
      this.prisma.reaction.findMany({
        where: { userId: user.id, targetType: 'REPORT', targetId: reportId },
        select: { kind: true },
      }),
      this.prisma.repost.findUnique({
        where: { userId_reportId: { userId: user.id, reportId } },
      }),
      this.prisma.bookmark.findUnique({
        where: { userId_reportId: { userId: user.id, reportId } },
      }),
      this.prisma.intelConfirmation.findUnique({
        where: { reportId_userId: { reportId, userId: user.id } },
      }),
    ]);
    return {
      reactions: reactions.map((r) => r.kind),
      reposted: !!repost,
      bookmarked: !!bookmark,
      confirmed: !!confirmation,
    };
  }
}
