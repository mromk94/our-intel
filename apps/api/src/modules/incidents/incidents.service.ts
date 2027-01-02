import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { IncidentStatus, NotificationFrequency, User } from '@prisma/client';
import { idOrPublicRef } from '../../common/identifiers';
import { PrismaService } from '../../prisma/prisma.service';
import { DiplomaticService } from '../diplomatic/diplomatic.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';

const AUTHOR_MINI = {
  handle: true,
  profile: { select: { displayName: true, avatarUrl: true } },
} as const;

@Injectable()
export class IncidentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
  ) {}

  async list(q: CursorQueryDto) {
    const page = await paginateById(this.prisma.incident, q, {
      where: { deletedAt: null },
      select: {
        id: true, publicRef: true, title: true, summary: true, status: true,
        startedAt: true, resolvedAt: true, createdAt: true,
        country: { select: { iso2: true, name: true } },
        adminArea: { select: { name: true } },
        _count: { select: { reports: true } },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async findOne(id: string) {
    const incident = await this.prisma.incident.findFirst({
      where: { ...idOrPublicRef(id), deletedAt: null },
      include: {
        country: { select: { iso2: true, name: true } },
        adminArea: { select: { name: true } },
        updates: { orderBy: { createdAt: 'desc' }, take: 20 },
        locations: true,
        reports: {
          include: {
            report: {
              select: {
                id: true, publicRef: true, title: true, description: true,
                verificationStatus: true, publishedAt: true,
              },
            },
          },
        },
      },
    });
    if (!incident) throw new NotFoundException('Incident not found');
    return incident;
  }

  async create(dto: { title: string; summary?: string; countryId: string; adminAreaId?: string; categoryId?: string }) {
    const year = new Date().getUTCFullYear();
    const [{ n }] = await this.prisma.$queryRaw<[{ n: bigint }]>`
      SELECT count(*)::bigint AS n FROM incidents WHERE public_ref LIKE ${`INC-${year}-%`}`;
    return this.prisma.$transaction(async (tx) => {
      const incident = await tx.incident.create({
        data: {
          publicRef: `INC-${year}-${String(Number(n) + 1).padStart(4, '0')}`,
          ...dto,
        },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'INCIDENT', aggregateId: incident.id,
          eventType: 'incident.created',
          payload: {
            publicRef: incident.publicRef, title: incident.title,
            countryId: incident.countryId, adminAreaId: incident.adminAreaId,
            categoryId: incident.categoryId,
          },
        },
      });
      return incident;
    });
  }

  async linkReport(incidentId: string, reportId: string) {
    const [incident, report] = await Promise.all([
      this.prisma.incident.findFirst({
        where: idOrPublicRef(incidentId), select: { id: true, title: true },
      }),
      this.prisma.intelReport.findFirst({
        where: idOrPublicRef(reportId), select: { id: true, publicRef: true, title: true },
      }),
    ]);
    if (!incident) throw new NotFoundException('Incident not found');
    if (!report) throw new NotFoundException('Report not found');
    const link = await this.prisma.incidentReport.upsert({
      where: { incidentId_reportId: { incidentId: incident.id, reportId: report.id } },
      create: { incidentId: incident.id, reportId: report.id },
      update: {},
    });
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'INCIDENT', aggregateId: incident.id,
        eventType: 'incident.report_linked',
        payload: {
          title: incident.title,
          reportRef: report.publicRef,
          reportTitle: report.title,
        },
      },
    });
    return link;
  }

  /** Staff lifecycle transitions — RESOLVED/CLOSED fan out INCIDENT_RESOLVED alerts. */
  async updateStatus(idOrRef: string, status: IncidentStatus, staff: User) {
    const incident = await this.prisma.incident.findFirst({
      where: { ...idOrPublicRef(idOrRef), deletedAt: null },
      select: { id: true, status: true, title: true },
    });
    if (!incident) throw new NotFoundException('Incident not found');
    if (incident.status === status) return { id: incident.id, status };
    if (['RESOLVED', 'CLOSED'].includes(incident.status) && !['RESOLVED', 'CLOSED'].includes(status)) {
      throw new BadRequestException('Re-opening a resolved incident needs a new incident');
    }
    const terminal = status === 'RESOLVED' || status === 'CLOSED';
    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.incident.update({
        where: { id: incident.id },
        data: {
          status,
          ...(terminal ? { resolvedAt: new Date() } : {}),
        },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'INCIDENT',
          aggregateId: incident.id,
          eventType: terminal ? 'incident.resolved' : 'incident.status_changed',
          payload: { from: incident.status, to: status, by: staff.id },
        },
      });
      return u;
    });
    return { id: updated.id, status: updated.status };
  }

  // ------------------------------------------------------------------
  // Incident Room (Prompt 16) — the unified workspace payload
  // ------------------------------------------------------------------

  /**
   * Everything an incident room renders in one round-trip: header fields,
   * verification overview, original + related reports with evidence review
   * state, staff updates, a merged chronological timeline, and the viewer's
   * follow state. Diplomatic-gated countries flag `restricted` so the UI
   * can explain rather than silently show an empty room.
   */
  async room(idOrRef: string, viewer?: User) {
    const incident = await this.prisma.incident.findFirst({
      where: { ...idOrPublicRef(idOrRef), deletedAt: null },
      include: {
        category: { select: { key: true, label: true } },
        country: { select: { id: true, iso2: true, name: true } },
        adminArea: { select: { id: true, name: true } },
        locations: { orderBy: { createdAt: 'asc' } },
        updates: { orderBy: { createdAt: 'asc' } },
        reports: {
          orderBy: { createdAt: 'asc' },
          include: {
            report: {
              select: {
                id: true, publicRef: true, title: true, description: true,
                reportType: true, verificationStatus: true, incidentStatus: true,
                publishedAt: true, eventAt: true, anonymousDisplay: true,
                lifecycle: true, visibility: true, deletedAt: true,
                author: { select: AUTHOR_MINI },
                locality: { select: { name: true } },
                adminArea: { select: { name: true } },
                evidence: {
                  orderBy: { createdAt: 'asc' },
                  select: {
                    id: true, kind: true, url: true, note: true, status: true, createdAt: true,
                    submitter: { select: AUTHOR_MINI },
                    reviews: {
                      orderBy: { createdAt: 'desc' }, take: 1,
                      select: { toStatus: true, createdAt: true },
                    },
                  },
                },
                media: {
                  select: { id: true, kind: true, url: true, thumbnailUrl: true },
                  take: 12,
                },
                updates: {
                  orderBy: { createdAt: 'asc' },
                  select: {
                    id: true, body: true, createdAt: true,
                    author: { select: AUTHOR_MINI },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!incident) throw new NotFoundException('Incident not found');

    // Status transitions live in the outbox — fold them into the timeline
    // so the room reads as one chronological narrative.
    const statusEvents = await this.prisma.outboxEvent.findMany({
      where: {
        aggregateType: 'INCIDENT', aggregateId: incident.id,
        eventType: { in: ['incident.status_changed', 'incident.resolved'] },
        processedAt: { not: null },
      },
      orderBy: { occurredAt: 'asc' },
      select: { eventType: true, payload: true, occurredAt: true },
    });

    const linked = incident.reports
      .map((ir) => ir.report)
      .filter(
        (r) =>
          ['PUBLISHED', 'UPDATED', 'CORRECTED'].includes(r.lifecycle) &&
          r.visibility === 'PUBLIC' &&
          !r.deletedAt,
      );
    const reports = linked.map((r) => ({
      id: r.id, publicRef: r.publicRef, title: r.title,
      excerpt: r.description.slice(0, 240),
      reportType: r.reportType,
      verificationStatus: r.verificationStatus,
      incidentStatus: r.incidentStatus,
      publishedAt: r.publishedAt, eventAt: r.eventAt,
      contributor: r.anonymousDisplay
        ? null
        : r.author
          ? { handle: r.author.handle, displayName: r.author.profile?.displayName ?? null }
          : null,
      place: [r.locality?.name ?? r.adminArea?.name].filter(Boolean).join(', ') || null,
      evidence: r.evidence.map((e) => ({
        id: e.id, kind: e.kind, url: e.url, note: e.note, status: e.status,
        submittedAt: e.createdAt,
        submittedBy: e.submitter?.profile?.displayName ?? (e.submitter ? `@${e.submitter.handle}` : null),
        reviewStatus: e.reviews[0]?.toStatus ?? e.status,
      })),
      media: r.media,
      updates: r.updates.map((u) => ({
        id: u.id, body: u.body, createdAt: u.createdAt,
        by: u.author?.profile?.displayName ?? (u.author ? `@${u.author.handle}` : 'System'),
      })),
    }));

    const mix = { UNVERIFIED: 0, CORROBORATED: 0, VERIFIED: 0, DISPUTED: 0, FALSE_OR_RETRACTED: 0 } as Record<string, number>;
    for (const r of reports) mix[r.verificationStatus] = (mix[r.verificationStatus] ?? 0) + 1;
    const trusted = (mix.VERIFIED ?? 0) + (mix.CORROBORATED ?? 0);

    // Merged chronological timeline — report submissions, per-report
    // updates, staff updates and status transitions.
    type Entry = {
      kind: 'REPORT' | 'REPORT_UPDATE' | 'INCIDENT_UPDATE' | 'STATUS';
      at: Date | null; eventAt?: Date | null;
      contributor: string | null; title: string | null; body: string | null;
      reportRef?: string; verificationStatus?: string; reviewStatus?: string;
      attachments?: number; status?: { from?: string; to?: string };
    };
    const timeline: Entry[] = [];
    for (const r of reports) {
      timeline.push({
        kind: 'REPORT', at: r.publishedAt, eventAt: r.eventAt,
        contributor: r.contributor?.displayName ?? (r.contributor ? `@${r.contributor.handle}` : 'Anonymous'),
        title: r.title, body: r.excerpt, reportRef: r.publicRef,
        verificationStatus: r.verificationStatus,
        attachments: r.evidence.length + r.media.length,
        reviewStatus: r.verificationStatus,
      });
      for (const u of r.updates) {
        timeline.push({
          kind: 'REPORT_UPDATE', at: u.createdAt, contributor: u.by,
          title: null, body: u.body, reportRef: r.publicRef,
        });
      }
    }
    for (const u of incident.updates) {
      const authorName = u.authorId
        ? (await this.userName(u.authorId))
        : 'System';
      timeline.push({
        kind: 'INCIDENT_UPDATE', at: u.createdAt, contributor: authorName,
        title: null, body: u.body,
      });
    }
    for (const e of statusEvents) {
      const p = e.payload as { from?: string; to?: string };
      timeline.push({
        kind: 'STATUS', at: e.occurredAt, contributor: 'Verification desk',
        title: null, body: null, status: { from: p.from, to: p.to },
      });
    }
    timeline.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));

    const [followerCount, commentCount, viewerFollow] = await Promise.all([
      this.prisma.incidentFollow.count({ where: { incidentId: incident.id } }),
      this.prisma.comment.count({
        where: { incidentId: incident.id, status: 'VISIBLE', deletedAt: null },
      }),
      viewer
        ? this.prisma.incidentFollow.findUnique({
            where: { userId_incidentId: { userId: viewer.id, incidentId: incident.id } },
            select: { frequency: true },
          })
        : Promise.resolve(null),
    ]);

    const restricted = viewer
      ? !(await this.diplomatic.checkAccess(viewer, incident.countryId)).allowed
      : (await this.diplomatic.restrictedCountryIds(viewer)).includes(incident.countryId);

    return {
      incident: {
        id: incident.id, publicRef: incident.publicRef, title: incident.title,
        summary: incident.summary, status: incident.status,
        startedAt: incident.startedAt, resolvedAt: incident.resolvedAt,
        category: incident.category,
        place: [incident.adminArea?.name, incident.country?.name].filter(Boolean).join(', '),
        country: incident.country, adminArea: incident.adminArea,
        locations: incident.locations.map((l) => ({ id: l.id, label: l.label })),
      },
      stats: {
        reports: reports.length,
        contributors: new Set(reports.map((r) => r.contributor?.handle).filter(Boolean)).size,
        evidence: reports.reduce((n, r) => n + r.evidence.length, 0),
        updates: incident.updates.length + reports.reduce((n, r) => n + r.updates.length, 0),
        comments: commentCount,
        followers: followerCount,
        verifiedPct: reports.length ? Math.round((trusted / reports.length) * 100) : 0,
      },
      verification: { mix, verifiedPct: reports.length ? Math.round((trusted / reports.length) * 100) : 0 },
      originalReport: reports[0] ?? null,
      reports,
      updates: incident.updates.map((u) => ({
        id: u.id, body: u.body, createdAt: u.createdAt, authorId: u.authorId,
      })),
      timeline,
      viewer: { following: !!viewerFollow, frequency: viewerFollow?.frequency ?? null },
      restricted,
    };
  }

  private async userName(userId: string) {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { handle: true, profile: { select: { displayName: true } } },
    });
    return u?.profile?.displayName ?? `@${u?.handle ?? 'system'}`;
  }

  // ---- following ---------------------------------------------------------

  async follow(idOrRef: string, user: User, frequency: NotificationFrequency = 'INSTANT') {
    const incident = await this.prisma.incident.findFirst({
      where: { ...idOrPublicRef(idOrRef), deletedAt: null }, select: { id: true },
    });
    if (!incident) throw new NotFoundException('Incident not found');
    await this.prisma.incidentFollow.upsert({
      where: { userId_incidentId: { userId: user.id, incidentId: incident.id } },
      create: { userId: user.id, incidentId: incident.id, frequency },
      update: { frequency },
    });
    return { following: true, frequency };
  }

  async unfollow(idOrRef: string, user: User) {
    const incident = await this.prisma.incident.findFirst({
      where: { ...idOrPublicRef(idOrRef), deletedAt: null }, select: { id: true },
    });
    if (!incident) throw new NotFoundException('Incident not found');
    await this.prisma.incidentFollow.deleteMany({
      where: { userId: user.id, incidentId: incident.id },
    });
    return { following: false };
  }

  /** Staff-posted room update — notifies followers via the outbox relay. */
  async addUpdate(idOrRef: string, staff: User, body: string) {
    const incident = await this.prisma.incident.findFirst({
      where: { ...idOrPublicRef(idOrRef), deletedAt: null },
      select: { id: true, title: true },
    });
    if (!incident) throw new NotFoundException('Incident not found');
    const [update] = await this.prisma.$transaction([
      this.prisma.incidentUpdate.create({
        data: { incidentId: incident.id, authorId: staff.id, body },
      }),
      this.prisma.outboxEvent.create({
        data: {
          aggregateType: 'INCIDENT', aggregateId: incident.id,
          eventType: 'incident.update_posted',
          payload: { title: incident.title, by: staff.id, excerpt: body.slice(0, 140) },
        },
      }),
    ]);
    return update;
  }
}
