import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type AppealStatus, type PrivilegedResource, type RestrictionKind, type UserRole, type UserStatus, type Visibility } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PLATFORM, ROLE_RANK } from '../../common/auth/staff-roles';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';
import { NotificationDispatchService } from '../notifications/dispatch.service';

const rank = (r: UserRole) => ROLE_RANK.indexOf(r);

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatch: NotificationDispatchService,
  ) {}

  // ------------------------------------------------------------------
  // Overview + users
  // ------------------------------------------------------------------

  async overview() {
    const [users, suspended, reports, published24h, openCases, pendingReviews,
      openIncidents, openAppeals, recentAudit] = await Promise.all([
      this.prisma.user.count({ where: { deletedAt: null } }),
      this.prisma.user.count({ where: { status: 'SUSPENDED' } }),
      this.prisma.intelReport.count({ where: { deletedAt: null } }),
      this.prisma.intelReport.count({
        where: { publishedAt: { gte: new Date(Date.now() - 86_400_000) }, deletedAt: null },
      }),
      this.prisma.moderationCase.count({ where: { status: { in: ['OPEN', 'TRIAGED'] } } }),
      this.prisma.verificationReview.count({ where: { status: 'PENDING' } }),
      this.prisma.incident.count({ where: { status: { in: ['UNKNOWN', 'DEVELOPING', 'ACTIVE'] } } }),
      this.prisma.appeal.count({ where: { status: 'OPEN' } }),
      this.prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' }, take: 8,
        include: { actor: { select: { handle: true } } },
      }),
    ]);
    return {
      users, suspendedUsers: suspended, reports, published24h,
      openModerationCases: openCases, pendingVerificationReviews: pendingReviews,
      openIncidents, openAppeals, recentAudit,
    };
  }

  async users(q: CursorQueryDto & { q?: string; role?: UserRole; status?: UserStatus }) {
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(q.role ? { role: q.role } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? {
        OR: [
          { handle: { contains: q.q, mode: 'insensitive' } },
          { email: { contains: q.q, mode: 'insensitive' } },
          { profile: { displayName: { contains: q.q, mode: 'insensitive' } } },
        ],
      } : {}),
    };
    const page = await paginateById(this.prisma.user, q, {
      where,
      include: {
        profile: { select: { displayName: true, avatarUrl: true } },
        _count: { select: { reports: true, sessions: true } },
        restrictions: { where: { liftedAt: null }, select: { kind: true, reason: true } },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async userDetail(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: {
        profile: true,
        restrictions: {
          orderBy: { createdAt: 'desc' },
          include: {
            createdBy: { select: { handle: true } },
            liftedBy: { select: { handle: true } },
          },
        },
        appeals: { orderBy: { createdAt: 'desc' }, take: 10 },
        _count: { select: { reports: true, comments: true, sessions: true, devices: true } },
      },
    });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  /** Status change + audit log atomically. */
  async setUserStatus(actorId: string, userId: string, status: UserStatus) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({ where: { id: userId }, data: { status } });
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'admin.user_status_changed',
          targetType: 'USER',
          targetId: userId,
          metadata: { from: user.status, to: status },
        },
      });
      return updated;
    });
  }

  /**
   * Role grant — hierarchical: you can't grant a role at/above your own
   * rank, and you can't modify someone at/above your rank. Role assignment
   * is a PLATFORM-tier permission; service-level guard keeps it that way
   * even if a route is ever mis-guarded (ELECTORAL_ADMIN can never mint
   * staff roles).
   */
  async setUserRole(actor: { id: string; role: UserRole }, userId: string, role: UserRole) {
    if (actor.role !== 'SUPER_ADMIN' && !PLATFORM.includes(actor.role)) {
      throw new ForbiddenException('Role assignment requires platform administration');
    }
    const target = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!target) throw new NotFoundException('User not found');
    if (rank(role) >= rank(actor.role) && actor.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Cannot grant a role at or above your own rank');
    }
    if (rank(target.role) >= rank(actor.role) && actor.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Cannot modify a user at or above your own rank');
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({ where: { id: userId }, data: { role } });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'security.user_role_changed',
          targetType: 'USER',
          targetId: userId,
          metadata: { from: target.role, to: role },
        },
      });
      return { id: updated.id, handle: updated.handle, role: updated.role };
    });
  }

  // ------------------------------------------------------------------
  // Restrictions + appeals
  // ------------------------------------------------------------------

  async addRestriction(actorId: string, userId: string, dto: { kind: RestrictionKind; reason?: string; expiresAt?: string }) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new NotFoundException('User not found');
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.userRestriction.create({
        data: {
          userId, kind: dto.kind, reason: dto.reason ?? null, createdById: actorId,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        },
      });
      await tx.auditLog.create({
        data: { actorId, action: 'moderation.account_restriction', targetType: 'USER', targetId: userId, metadata: { kind: dto.kind, reason: dto.reason ?? null } },
      });
      return r;
    });
  }

  async liftRestriction(actorId: string, restrictionId: string) {
    const r = await this.prisma.userRestriction.findUnique({ where: { id: restrictionId } });
    if (!r || r.liftedAt) throw new NotFoundException('Active restriction not found');
    return this.prisma.$transaction(async (tx) => {
      const lifted = await tx.userRestriction.update({
        where: { id: restrictionId },
        data: { liftedAt: new Date(), liftedById: actorId },
      });
      await tx.auditLog.create({
        data: { actorId, action: 'moderation.restriction_lifted', targetType: 'USER', targetId: r.userId, metadata: { restrictionId, kind: r.kind } },
      });
      return lifted;
    });
  }

  async appeals(q: CursorQueryDto & { status?: AppealStatus }) {
    const page = await paginateById(this.prisma.appeal, q, {
      where: q.status ? { status: q.status } : {},
      include: {
        user: { select: { handle: true } },
        action: {
          select: {
            kind: true, reason: true, policyKeys: true,
            moderator: { select: { handle: true } },
            sheriffAction: { select: { commissionId: true } },
          },
        },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /**
   * Independent appeal decision — the five outcomes:
   *   UPHELD              → the action stands; nothing is lifted
   *   OVERTURNED          → existing mechanisms unwind it: platform
   *                         restrictions lifted, community restrictions
   *                         revoked, account reactivated, the sheriff link
   *                         marked reversed (the original record stays intact)
   *   MODIFIED            → partial relief — only the community restrictions
   *                         this case imposed are revoked; the record stands
   *   RETURNED_FOR_REVIEW → the moderation case reopens for the queue
   *   ESCALATED           → bumped to staff priority for platform-tier review
   *
   * Independence is structural: the officer who took the appealed action —
   * staff or sheriff — can never decide its appeal, and nobody decides
   * their own. The appellant is notified and the audit trail records the
   * outcome against the appeal's public reference.
   */
  async decideAppeal(
    actorId: string,
    appealId: string,
    outcome: 'UPHELD' | 'OVERTURNED' | 'MODIFIED' | 'RETURNED_FOR_REVIEW' | 'ESCALATED',
    note?: string,
  ) {
    const appeal = await this.prisma.appeal.findUnique({
      where: { id: appealId },
      include: { action: { select: { moderatorId: true, caseId: true } } },
    });
    if (!appeal) throw new NotFoundException('Appeal not found');
    if (appeal.status !== 'OPEN') throw new BadRequestException('Appeal already decided');
    if (appeal.userId === actorId) {
      throw new ForbiddenException('You cannot decide your own appeal');
    }
    if (appeal.action?.moderatorId === actorId) {
      throw new ForbiddenException('The officer who took this action cannot decide its appeal — an independent reviewer is required');
    }
    const decided = await this.prisma.$transaction(async (tx) => {
      const row = await tx.appeal.update({
        where: { id: appealId },
        data: {
          status: outcome,
          decisionById: actorId, decisionNote: note ?? null, decidedAt: new Date(),
        },
      });
      const caseId = appeal.action?.caseId ?? null;
      if (outcome === 'OVERTURNED') {
        await tx.userRestriction.updateMany({
          where: { userId: appeal.userId, liftedAt: null },
          data: { liftedAt: new Date(), liftedById: actorId },
        });
        await tx.communityRestriction.updateMany({
          where: { userId: appeal.userId, revokedAt: null },
          data: { revokedAt: new Date(), revokedById: actorId },
        });
        await tx.user.updateMany({
          where: { id: appeal.userId, status: 'SUSPENDED' },
          data: { status: 'ACTIVE' },
        });
        // The sheriff-originated link is marked reversed — annotation only,
        // the original ModerationAction row is never touched.
        if (appeal.actionId) {
          await tx.sheriffAction.updateMany({
            where: { actionId: appeal.actionId, reversedAt: null },
            data: { reversedAt: new Date(), reversedById: actorId },
          });
        }
      } else if (outcome === 'MODIFIED' && caseId) {
        await tx.communityRestriction.updateMany({
          where: { caseId, userId: appeal.userId, revokedAt: null },
          data: { revokedAt: new Date(), revokedById: actorId },
        });
      } else if (outcome === 'RETURNED_FOR_REVIEW' && caseId) {
        await tx.moderationCase.update({
          where: { id: caseId },
          data: { status: 'OPEN', resolvedAt: null },
        });
      } else if (outcome === 'ESCALATED' && caseId) {
        await tx.moderationCase.update({
          where: { id: caseId },
          data: { status: 'TRIAGED', resolvedAt: null, priority: { increment: 25 } },
        });
      }
      await tx.auditLog.create({
        data: {
          actorId, action: 'moderation.appeal_decided',
          targetType: 'USER', targetId: appeal.userId,
          metadata: {
            appealId, appealRef: appeal.appealRef, outcome,
            actionId: appeal.actionId, caseId, note: note ?? null,
          },
        },
      });
      return row;
    });
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'GOVERNANCE', aggregateId: appealId,
        eventType: 'governance.appeal_decided',
        payload: {
          audience: 'users', userIds: [appeal.userId],
          title: `Appeal ${appeal.appealRef} — ${outcome.toLowerCase().replace(/_/g, ' ')}`,
          body: note ?? `Your appeal was ${outcome.toLowerCase().replace(/_/g, ' ')}.`,
          key: 'gov:appeal-decided', targetType: 'USER', targetId: appeal.userId,
        } as Prisma.InputJsonValue,
      },
    }).catch(() => undefined);
    return decided;
  }

  // ------------------------------------------------------------------
  // Intel administration + sensitive reveals
  // ------------------------------------------------------------------

  async intel(q: CursorQueryDto & {
    status?: 'DRAFT' | 'PUBLISHED' | 'UPDATED' | 'CORRECTED' | 'RETRACTED' | 'REMOVED';
    verification?: string;
    sensitive?: string; countryId?: string; q?: string;
  }) {
    const where: Prisma.IntelReportWhereInput = {
      deletedAt: null,
      ...(q.status ? { lifecycle: q.status } : {}),
      ...(q.verification ? { verificationStatus: q.verification as never } : {}),
      ...(q.sensitive ? { sensitiveTags: { has: q.sensitive as never } } : {}),
      ...(q.countryId ? { countryId: q.countryId } : {}),
      ...(q.q ? {
        OR: [
          { title: { contains: q.q, mode: 'insensitive' } },
          { description: { contains: q.q, mode: 'insensitive' } },
          { publicRef: { contains: q.q, mode: 'insensitive' } },
        ],
      } : {}),
    };
    const page = await paginateById(this.prisma.intelReport, q, {
      where,
      select: {
        id: true, publicRef: true, title: true, lifecycle: true, visibility: true,
        verificationStatus: true, incidentStatus: true, sensitiveTags: true,
        anonymousDisplay: true, createdAt: true, publishedAt: true,
        author: { select: { handle: true } },
        category: { select: { key: true, label: true } },
        country: { select: { iso2: true, name: true } },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async setIntelVisibility(actorId: string, reportId: string, visibility: Visibility) {
    const r = await this.prisma.intelReport.findFirst({ where: { id: reportId, deletedAt: null } });
    if (!r) throw new NotFoundException('Report not found');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.intelReport.update({ where: { id: reportId }, data: { visibility } });
      await tx.auditLog.create({
        data: { actorId, action: 'admin.intel_visibility', targetType: 'REPORT', targetId: reportId, metadata: { from: r.visibility, to: visibility } },
      });
      return { id: updated.id, visibility: updated.visibility };
    });
  }

  async setIntelSensitivity(actorId: string, reportId: string, tags: string[]) {
    const r = await this.prisma.intelReport.findFirst({ where: { id: reportId, deletedAt: null } });
    if (!r) throw new NotFoundException('Report not found');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.intelReport.update({
        where: { id: reportId },
        data: { sensitiveTags: tags as never },
      });
      await tx.auditLog.create({
        data: { actorId, action: 'admin.intel_sensitivity', targetType: 'REPORT', targetId: reportId, metadata: { from: r.sensitiveTags, to: tags } },
      });
      return { id: updated.id, sensitiveTags: updated.sensitiveTags };
    });
  }

  /**
   * Privileged reveal — justification is mandatory and the access is logged
   * to privileged_access_logs AND the general audit trail.
   */
  async privilegedReveal(
    actorId: string, resource: PrivilegedResource, reportId: string, justification?: string,
  ) {
    if (!justification || justification.trim().length < 10) {
      throw new BadRequestException('A justification of at least 10 characters is required');
    }
    const report = await this.prisma.intelReport.findFirst({
      where: { id: reportId, deletedAt: null },
      select: {
        id: true, anonymousDisplay: true, authorId: true,
        author: { select: { handle: true, profile: { select: { displayName: true } } } },
      },
    });
    if (!report) throw new NotFoundException('Report not found');
    await this.prisma.$transaction([
      this.prisma.privilegedAccessLog.create({
        data: { actorId, resource, resourceId: reportId, justification: justification.trim() },
      }),
      this.prisma.auditLog.create({
        data: {
          actorId, action: `privileged.${resource.toLowerCase()}`,
          targetType: 'REPORT', targetId: reportId,
          metadata: { justification: justification.trim() },
        },
      }),
    ]);
    if (resource === 'EXACT_COORDINATES') {
      const [row] = await this.prisma.$queryRaw<{ lng: number | null; lat: number | null }[]>`
        SELECT ST_X(restricted_location::geometry) AS lng,
               ST_Y(restricted_location::geometry) AS lat
        FROM intel_reports WHERE id = ${reportId}::uuid`;
      return { restrictedLat: row?.lat ?? null, restrictedLng: row?.lng ?? null };
    }
    return { author: report.author, anonymousDisplay: report.anonymousDisplay };
  }

  // ------------------------------------------------------------------
  // Media + geographic data + analytics
  // ------------------------------------------------------------------

  async media(q: CursorQueryDto & { status?: string }) {
    const page = await paginateById(this.prisma.intelMedia, q, {
      where: q.status ? { processingStatus: q.status as never } : {},
      select: {
        id: true, kind: true, url: true, thumbnailUrl: true, mimeType: true,
        processingStatus: true, sha256: true, createdAt: true,
        report: { select: { id: true, publicRef: true, title: true } },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async geoList(type: 'countries' | 'areas' | 'localities' | 'landmarks', q: CursorQueryDto & { countryId?: string }) {
    if (type === 'countries') {
      const page = await paginateById(this.prisma.country, q, {});
      return { items: page.items, meta: { nextCursor: page.nextCursor } };
    }
    if (type === 'areas') {
      const page = await paginateById(this.prisma.administrativeArea, q, {
        where: q.countryId ? { countryId: q.countryId } : {},
        include: { country: { select: { iso2: true, name: true } } },
      });
      return { items: page.items, meta: { nextCursor: page.nextCursor } };
    }
    if (type === 'localities') {
      const page = await paginateById(this.prisma.locality, q, {
        where: q.countryId ? { countryId: q.countryId } : {},
        include: { country: { select: { iso2: true, name: true } } },
      });
      return { items: page.items, meta: { nextCursor: page.nextCursor } };
    }
    const page = await paginateById(this.prisma.landmark, q, {});
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async createLocality(actorId: string, dto: { countryId: string; adminAreaId?: string; name: string; kind?: string }) {
    const loc = await this.prisma.locality.create({
      data: {
        countryId: dto.countryId, adminAreaId: dto.adminAreaId ?? null,
        name: dto.name, kind: (dto.kind as never) ?? 'CITY',
      },
    });
    await this.prisma.auditLog.create({
      data: { actorId, action: 'admin.geo_locality_created', targetType: 'LOCALITY', targetId: loc.id, metadata: { name: dto.name } },
    });
    return loc;
  }

  async analytics(days: number) {
    const since = new Date(Date.now() - days * 86_400_000);
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const [reports, users, decisions] = await Promise.all([
      this.prisma.intelReport.findMany({
        where: { createdAt: { gte: since }, deletedAt: null },
        select: { createdAt: true, category: { select: { key: true } } },
      }),
      this.prisma.user.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }),
      this.prisma.verificationDecision.findMany({
        where: { createdAt: { gte: since } }, select: { createdAt: true, toStatus: true },
      }),
    ]);
    const bucket = <T>(rows: T[], get: (r: T) => Date) => {
      const m = new Map<string, number>();
      for (const r of rows) m.set(day(get(r)), (m.get(day(get(r))) ?? 0) + 1);
      return [...m.entries()].map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date));
    };
    const byCategory = new Map<string, number>();
    for (const r of reports) {
      const k = r.category?.key ?? 'uncategorized';
      byCategory.set(k, (byCategory.get(k) ?? 0) + 1);
    }
    return {
      days,
      reportsPerDay: bucket(reports, (r) => r.createdAt),
      signupsPerDay: bucket(users, (u) => u.createdAt),
      decisionsPerDay: bucket(decisions, (d) => d.createdAt),
      byCategory: [...byCategory.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count),
    };
  }

  // ------------------------------------------------------------------
  // Broadcast + security logs + config
  // ------------------------------------------------------------------

  /** SYSTEM broadcast to every active user — platform-admin only, audited. */
  async broadcast(actorId: string, dto: { title: string; body?: string }) {
    const users = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', deletedAt: null },
      select: { id: true },
    });
    let sent = 0;
    for (const u of users) {
      const n = await this.dispatch.notify({
        userId: u.id, kind: 'SYSTEM', title: dto.title, body: dto.body,
        dedupeKey: `broadcast:${actorId}:${dto.title}:${u.id}`,
      });
      if (n) sent += 1;
    }
    await this.prisma.auditLog.create({
      data: { actorId, action: 'admin.broadcast', metadata: { title: dto.title, recipients: sent } },
    });
    return { recipients: sent };
  }

  /** Security-relevant slice of the audit trail + privileged access log. */
  async securityLogs(q: CursorQueryDto) {
    const prefixes = ['security.', 'auth.', 'privileged.', 'admin.user_', 'moderation.account_'];
    const page = await paginateById(this.prisma.auditLog, q, {
      where: { OR: prefixes.map((p) => ({ action: { startsWith: p } })) },
      include: { actor: { select: { handle: true } } },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async privilegedAccessLogs(q: CursorQueryDto) {
    const page = await paginateById(this.prisma.privilegedAccessLog, q, {
      include: { actor: { select: { handle: true, role: true } } },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async auditLogs(q: CursorQueryDto) {
    const page = await paginateById(this.prisma.auditLog, q, {
      include: { actor: { select: { handle: true } } },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async config() {
    const rows = await this.prisma.platformConfig.findMany({ orderBy: { key: 'asc' } });
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  async setConfig(actorId: string, key: string, value: unknown) {
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.platformConfig.upsert({
        where: { key },
        create: { key, value: value as Prisma.InputJsonValue, updatedById: actorId },
        update: { value: value as Prisma.InputJsonValue, updatedById: actorId },
      });
      await tx.auditLog.create({
        data: { actorId, action: 'admin.config_updated', metadata: { key, value: value as Prisma.InputJsonValue } },
      });
      return r;
    });
    return row;
  }
}
