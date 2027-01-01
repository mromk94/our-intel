import { Injectable } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

const LIVE: Prisma.IntelReportWhereInput = {
  deletedAt: null,
  visibility: 'PUBLIC',
  lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
};

const WEEK_MS = 7 * 864e5;

interface AchievementDef {
  key: string;
  icon: string;
  title: string;
  blurb: string;
  target: number;
}

/** Milestones celebrate constructive contribution — never raw volume. */
const ACHIEVEMENTS: AchievementDef[] = [
  { key: 'first_report', icon: '📝', title: 'First Report', blurb: 'You published your first report.', target: 1 },
  { key: 'first_evidence', icon: '📷', title: 'First Evidence', blurb: 'A photo or video you added was accepted as evidence.', target: 1 },
  { key: 'community_observer', icon: '👁', title: 'Community Observer', blurb: 'You confirmed what you saw on five reports.', target: 5 },
  { key: 'helpful_neighbour', icon: '🤝', title: 'Helpful Neighbour', blurb: 'You added three updates that helped keep reports current.', target: 3 },
  { key: 'location_explorer', icon: '🧭', title: 'Location Explorer', blurb: 'You reported from three different areas.', target: 3 },
  { key: 'consistent_contributor', icon: '🗓', title: 'Consistent Contributor', blurb: 'You published reports across four different weeks.', target: 4 },
  { key: 'community_researcher', icon: '✅', title: 'Community Researcher', blurb: 'Three of your reports passed verification review.', target: 3 },
];

@Injectable()
export class CommunityService {
  constructor(private readonly prisma: PrismaService) {}

  private missionWhere(m: { categoryId: string | null; countryId: string | null; adminAreaId: string | null; startsAt: Date; endsAt: Date }) {
    return {
      ...LIVE,
      publishedAt: { gte: m.startsAt, lte: m.endsAt },
      ...(m.categoryId ? { categoryId: m.categoryId } : {}),
      ...(m.adminAreaId ? { adminAreaId: m.adminAreaId }
        : m.countryId ? { countryId: m.countryId } : {}),
    } satisfies Prisma.IntelReportWhereInput;
  }

  /** Active missions with community progress + the viewer's own count. */
  async missions(userId: string) {
    const now = new Date();
    const rows = await this.prisma.communityMission.findMany({
      where: { startsAt: { lte: now }, endsAt: { gte: now } },
      include: {
        category: { select: { key: true, label: true } },
        country: { select: { iso2: true, name: true } },
        adminArea: { select: { name: true } },
      },
      orderBy: { endsAt: 'asc' },
    });
    return {
      items: await Promise.all(rows.map(async (m) => {
        const where = this.missionWhere(m);
        const [totalReports, myReports] = await Promise.all([
          this.prisma.intelReport.count({ where }),
          this.prisma.intelReport.count({ where: { ...where, authorId: userId } }),
        ]);
        return {
          id: m.id,
          title: m.title,
          summary: m.summary,
          category: m.category,
          place: m.adminArea?.name ?? m.country?.name ?? 'Everywhere',
          iso2: m.country?.iso2 ?? null,
          goal: m.goal,
          reports: totalReports,
          mine: myReports,
          endsAt: m.endsAt,
        };
      })),
    };
  }

  /** Computed milestones — progress measured against the def's target. */
  async achievements(userId: string) {
    const [reports, verified, evidence, confirmations, updates, areaRows, weekRows] =
      await Promise.all([
        this.prisma.intelReport.count({ where: { ...LIVE, authorId: userId } }),
        this.prisma.intelReport.count({
          where: { ...LIVE, authorId: userId, verificationStatus: 'VERIFIED' },
        }),
        this.prisma.intelEvidence.count({
          where: { submitterId: userId, status: 'ACCEPTED' },
        }),
        this.prisma.intelConfirmation.count({ where: { userId } }),
        this.prisma.intelUpdate.count({ where: { authorId: userId } }),
        this.prisma.intelReport.groupBy({
          by: ['adminAreaId'],
          where: { ...LIVE, authorId: userId, adminAreaId: { not: null } },
        }),
        this.prisma.$queryRaw<Array<{ weeks: bigint }>>`
          SELECT COUNT(DISTINCT date_trunc('week', published_at)) AS weeks
          FROM intel_reports
          WHERE author_id = ${userId}::uuid AND deleted_at IS NULL
            AND published_at IS NOT NULL`,
      ]);
    const progress: Record<string, number> = {
      first_report: reports,
      first_evidence: evidence,
      community_observer: confirmations,
      helpful_neighbour: updates,
      location_explorer: areaRows.length,
      consistent_contributor: Number(weekRows[0]?.weeks ?? 0),
      community_researcher: verified,
    };
    return {
      items: ACHIEVEMENTS.map((a) => ({
        ...a,
        progress: Math.min(progress[a.key] ?? 0, a.target),
        unlocked: (progress[a.key] ?? 0) >= a.target,
      })),
    };
  }

  /** Personal contribution dashboard — honest counts, verified kept apart. */
  async contributions(userId: string) {
    const [reports, verifiedReports, evidence, confirmations, updates, comments, areaRows, missions] =
      await Promise.all([
        this.prisma.intelReport.count({ where: { ...LIVE, authorId: userId } }),
        this.prisma.intelReport.count({
          where: { ...LIVE, authorId: userId, verificationStatus: 'VERIFIED' },
        }),
        this.prisma.intelEvidence.count({
          where: { submitterId: userId, status: 'ACCEPTED' },
        }),
        this.prisma.intelConfirmation.count({ where: { userId } }),
        this.prisma.intelUpdate.count({ where: { authorId: userId } }),
        this.prisma.comment.count({ where: { authorId: userId, deletedAt: null } }),
        this.prisma.intelReport.groupBy({
          by: ['adminAreaId'],
          where: { ...LIVE, authorId: userId, adminAreaId: { not: null } },
          _count: { _all: true },
          orderBy: { _count: { adminAreaId: 'desc' } },
          take: 5,
        }),
        this.missions(userId),
      ]);
    const areas = await Promise.all(
      areaRows.map(async (r) => ({
        name:
          (await this.prisma.administrativeArea.findUnique({
            where: { id: r.adminAreaId! },
            select: { name: true },
          }))?.name ?? 'Unknown',
        reports: r._count._all,
      })),
    );
    return {
      reports,
      verifiedReports,
      evidence,
      confirmations,
      updates,
      comments,
      areas,
      missionsContributed: missions.items.filter((m) => m.mine > 0).length,
    };
  }

  /** Weekly community digest — popular vs verified clearly separated. */
  async digest(userId: string) {
    const prefs = await this.prisma.userPreferences.findUnique({
      where: { userId },
      select: { notifications: true },
    });
    const optedIn =
      ((prefs?.notifications as Record<string, unknown> | null)?.weeklyDigest as boolean) ?? false;

    const since = new Date(Date.now() - WEEK_MS);
    const [areaRows, verified, resolved, missions] = await Promise.all([
      this.prisma.intelReport.groupBy({
        by: ['adminAreaId'],
        where: { ...LIVE, publishedAt: { gte: since }, adminAreaId: { not: null } },
        _count: { _all: true },
        orderBy: { _count: { adminAreaId: 'desc' } },
        take: 5,
      }),
      this.prisma.intelReport.findMany({
        where: { ...LIVE, publishedAt: { gte: since }, verificationStatus: 'VERIFIED' },
        select: {
          id: true, publicRef: true, title: true, publishedAt: true,
          adminArea: { select: { name: true } },
          country: { select: { name: true, iso2: true } },
        },
        orderBy: { publishedAt: 'desc' },
        take: 5,
      }),
      this.prisma.intelReport.findMany({
        where: { ...LIVE, incidentStatus: 'RESOLVED', updatedAt: { gte: since } },
        select: {
          id: true, publicRef: true, title: true, updatedAt: true,
          adminArea: { select: { name: true } },
          country: { select: { name: true, iso2: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 5,
      }),
      this.missions(userId),
    ]);
    const mostReported = await Promise.all(
      areaRows.map(async (r) => {
        const area = await this.prisma.administrativeArea.findUnique({
          where: { id: r.adminAreaId! },
          select: { name: true, country: { select: { iso2: true } } },
        });
        return {
          name: area?.name ?? 'Unknown',
          iso2: area?.country?.iso2 ?? null,
          reports: r._count._all,
        };
      }),
    );
    return {
      optedIn,
      since,
      // Most-reported = volume only; never imply it means verified.
      mostReported,
      verified,
      recentlyResolved: resolved,
      missions: missions.items.slice(0, 4),
    };
  }

  async setDigestOptIn(userId: string, enabled: boolean) {
    const prefs = await this.prisma.userPreferences.findUnique({ where: { userId } });
    const notifications = { ...((prefs?.notifications as object) ?? {}), weeklyDigest: enabled };
    await this.prisma.userPreferences.upsert({
      where: { userId },
      create: { userId, notifications },
      update: { notifications },
    });
    return { optedIn: enabled };
  }
}
