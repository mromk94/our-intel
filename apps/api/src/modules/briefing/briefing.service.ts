import { Injectable } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DiplomaticService } from '../diplomatic/diplomatic.service';

export type BriefingKind = 'MORNING' | 'EVENING' | 'WEEKLY' | 'MANUAL';
export const BRIEFING_KINDS: BriefingKind[] = ['MORNING', 'EVENING', 'WEEKLY', 'MANUAL'];

/** Look-back window per kind — morning covers overnight, evening the day. */
const WINDOW_HOURS: Record<BriefingKind, number> = {
  MORNING: 14,
  EVENING: 14,
  WEEKLY: 168,
  MANUAL: 24,
};

const LIVE: Prisma.IntelReportWhereInput = {
  deletedAt: null,
  visibility: 'PUBLIC',
  lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
};

export interface BriefingPrefs {
  enabled: { morning: boolean; evening: boolean; weekly: boolean };
  /** Local wall-clock times (24h "HH:MM") in `tz`; weekly fires on `weeklyDay`. */
  times: { morning: string; evening: string; weeklyHour: string };
  weeklyDay: number; // 0 = Sunday … 6 = Saturday
  tz: string;
  include: {
    countryIds: string[];
    adminAreaIds: string[];
    localityIds: string[];
    categoryIds: string[];
  };
  /** Scheduler bookkeeping — { at, bucket } per scheduled kind. */
  lastSent?: Partial<Record<'MORNING' | 'EVENING' | 'WEEKLY', unknown>>;
}

const DEFAULT_PREFS: BriefingPrefs = {
  enabled: { morning: true, evening: false, weekly: false },
  times: { morning: '07:00', evening: '18:00', weeklyHour: '08:00' },
  weeklyDay: 1,
  tz: 'UTC',
  include: { countryIds: [], adminAreaIds: [], localityIds: [], categoryIds: [] },
};

const REPORT_SELECT = {
  id: true, publicRef: true, title: true, description: true,
  verificationStatus: true, publishedAt: true, eventAt: true,
  category: { select: { key: true, label: true } },
  country: { select: { name: true, iso2: true } },
  adminArea: { select: { name: true } },
  locality: { select: { name: true } },
  _count: { select: { confirmations: true, comments: true, evidence: true } },
} satisfies Prisma.IntelReportSelect;

type BriefReport = Prisma.IntelReportGetPayload<{ select: typeof REPORT_SELECT }>;

@Injectable()
export class BriefingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
  ) {}

  // ------------------------------------------------------------------
  // Preferences — merged into user_preferences.personalization.briefing
  // ------------------------------------------------------------------

  async getPrefs(userId: string): Promise<BriefingPrefs> {
    const prefs = await this.prisma.userPreferences.findUnique({
      where: { userId }, select: { personalization: true },
    });
    const stored = ((prefs?.personalization as Record<string, unknown> | null)
      ?.briefing ?? {}) as Partial<BriefingPrefs>;
    return {
      enabled: { ...DEFAULT_PREFS.enabled, ...(stored.enabled ?? {}) },
      times: { ...DEFAULT_PREFS.times, ...(stored.times ?? {}) },
      weeklyDay: stored.weeklyDay ?? DEFAULT_PREFS.weeklyDay,
      tz: stored.tz ?? DEFAULT_PREFS.tz,
      include: { ...DEFAULT_PREFS.include, ...(stored.include ?? {}) },
      lastSent: stored.lastSent ?? {},
    };
  }

  async putPrefs(userId: string, patch: Partial<BriefingPrefs>) {
    const current = await this.getPrefs(userId);
    const next: BriefingPrefs = {
      enabled: { ...current.enabled, ...(patch.enabled ?? {}) },
      times: { ...current.times, ...(patch.times ?? {}) },
      weeklyDay: patch.weeklyDay ?? current.weeklyDay,
      tz: patch.tz ?? current.tz,
      include: {
        countryIds: patch.include?.countryIds ?? current.include.countryIds,
        adminAreaIds: patch.include?.adminAreaIds ?? current.include.adminAreaIds,
        localityIds: patch.include?.localityIds ?? current.include.localityIds,
        categoryIds: patch.include?.categoryIds ?? current.include.categoryIds,
      },
      lastSent: current.lastSent,
    };
    // Deep-merge into personalization without clobbering sibling prefs.
    const row = await this.prisma.userPreferences.upsert({
      where: { userId },
      create: { userId, personalization: {} },
      update: {},
      select: { personalization: true },
    });
    const doc = { ...((row.personalization as object) ?? {}) };
    await this.prisma.userPreferences.update({
      where: { userId },
      data: { personalization: { ...doc, briefing: next } as unknown as Prisma.InputJsonValue },
    });
    return next;
  }

  // ------------------------------------------------------------------
  // Generation — every item traces to a real report/incident row.
  // ------------------------------------------------------------------

  async generate(user: User, kind: BriefingKind) {
    const prefs = await this.getPrefs(user.id);
    const since = new Date(Date.now() - WINDOW_HOURS[kind] * 36e5);
    const restricted = await this.diplomatic.restrictedCountryIds(user);
    const scope = await this.scopeFor(user.id, prefs);
    const where = this.reportWhere(since, scope, restricted);
    const incidentScope = this.incidentWhere(since, scope, restricted);

    const [developments, incidents, community, resolved, trending] =
      await Promise.all([
        // Important developments — corroboration-weighted, verified first.
        this.prisma.intelReport.findMany({
          where,
          select: REPORT_SELECT,
          orderBy: [{ publishedAt: 'desc' }],
          take: 14,
        }).then((rows) => rows.sort((a, b) => rank(a) - rank(b)).slice(0, 8)),
        // Significant changes on followed incidents.
        this.prisma.incident.findMany({
          where: {
            id: { in: scope.incidentIds },
            OR: [
              { updatedAt: { gte: since } },
              { updates: { some: { createdAt: { gte: since } } } },
              { reports: { some: { createdAt: { gte: since } } } },
            ],
          },
          select: {
            id: true, publicRef: true, title: true, status: true,
            summary: true, updatedAt: true,
            category: { select: { key: true, label: true } },
            country: { select: { name: true, iso2: true } },
            adminArea: { select: { name: true } },
            _count: { select: { reports: true, updates: true } },
            reports: {
              where: { createdAt: { gte: since } },
              select: {
                createdAt: true,
                report: {
                  select: { id: true, publicRef: true, title: true, verificationStatus: true },
                },
              },
              orderBy: { createdAt: 'desc' },
              take: 5,
            },
            updates: {
              where: { createdAt: { gte: since } },
              select: { id: true, body: true, createdAt: true },
              orderBy: { createdAt: 'desc' },
              take: 3,
            },
          },
          orderBy: { updatedAt: 'desc' },
          take: 8,
        }),
        // New community updates — announcements in the scoped geography.
        this.prisma.intelReport.findMany({
          where: { ...where, reportType: 'ANNOUNCEMENT' },
          select: REPORT_SELECT,
          orderBy: { publishedAt: 'desc' },
          take: 6,
        }),
        // Recently resolved situations — followed incidents or in-scope geo.
        this.prisma.incident.findMany({
          where: {
            status: 'RESOLVED',
            resolvedAt: { gte: since },
            OR: [
              { id: { in: scope.incidentIds } },
              incidentScope,
            ],
          },
          select: {
            id: true, publicRef: true, title: true, status: true,
            resolvedAt: true, summary: true,
            category: { select: { key: true, label: true } },
            country: { select: { name: true, iso2: true } },
            adminArea: { select: { name: true } },
            _count: { select: { reports: true } },
          },
          orderBy: { resolvedAt: 'desc' },
          take: 6,
        }),
        // Trending local subjects — category × area volume in the window.
        this.prisma.intelReport.groupBy({
          by: ['categoryId', 'adminAreaId'],
          where: { ...where, categoryId: { not: null } },
          _count: { _all: true },
          orderBy: { _count: { categoryId: 'desc' } },
          take: 6,
        }),
      ]);

    // Relevant reports = high-signal corroborated items, verified kept
    // visibly apart from unverified community submissions.
    const verified = developments.filter((r) => r.verificationStatus === 'VERIFIED');
    const unverified = developments.filter((r) => r.verificationStatus !== 'VERIFIED');

    const mapReports = [...verified, ...unverified, ...community].slice(0, 24);
    const mapPoints = mapReports.length
      ? await this.prisma.$queryRaw<Array<{ id: string; lng: number; lat: number }>>`
          SELECT id, ST_X(public_location::geometry) AS lng,
                 ST_Y(public_location::geometry) AS lat
          FROM intel_reports
          WHERE id = ANY(${mapReports.map((r) => r.id)}::uuid[])
            AND public_location IS NOT NULL`
      : [];

    return {
      kind,
      generatedAt: new Date(),
      windowHours: WINDOW_HOURS[kind],
      personalized: scope.personalized,
      scope: scope.label,
      sections: {
        developments: {
          verified: verified.map(decorate),
          unverified: unverified.map(decorate),
        },
        incidents: incidents.map((i) => ({
          id: i.id,
          publicRef: i.publicRef,
          title: i.title,
          status: i.status,
          place: placeOf(i),
          category: i.category,
          reportCount: i._count.reports,
          updateCount: i._count.updates,
          newReports: i.reports.map((l) => ({
            linkedAt: l.createdAt,
            report: l.report,
          })),
          newUpdates: i.updates,
          href: `/incidents/${i.publicRef ?? i.id}`,
        })),
        community: community.map(decorate),
        resolved: resolved.map((i) => ({
          id: i.id,
          publicRef: i.publicRef,
          title: i.title,
          place: placeOf(i),
          resolvedAt: i.resolvedAt,
          reportCount: i._count.reports,
          summary: i.summary,
          href: `/incidents/${i.publicRef ?? i.id}`,
        })),
        trending: trending.map((t) => ({
          categoryId: t.categoryId,
          adminAreaId: t.adminAreaId,
          reports: t._count._all,
        })),
      },
      mapPoints,
    };
  }

  /**
   * Followed geography + categories + incidents, merged with the explicit
   * include lists from briefing prefs. Empty follows fall back to the
   * viewer's home locality, then to global (marked personalized:false).
   */
  private async scopeFor(userId: string, prefs: BriefingPrefs) {
    const [geo, cats, incidents, profile] = await Promise.all([
      this.prisma.geoFollow.findMany({
        where: { userId },
        select: { countryId: true, adminAreaId: true, localityId: true, landmarkId: true },
      }),
      this.prisma.categoryFollow.findMany({
        where: { userId }, select: { categoryId: true },
      }),
      this.prisma.incidentFollow.findMany({
        where: { userId }, select: { incidentId: true },
      }),
      this.prisma.userProfile.findUnique({
        where: { userId },
        select: { homeLocalityId: true, countryId: true },
      }),
    ]);

    const countryIds = new Set([
      ...geo.map((g) => g.countryId).filter(Boolean) as string[],
      ...prefs.include.countryIds,
    ]);
    const adminAreaIds = new Set([
      ...geo.map((g) => g.adminAreaId).filter(Boolean) as string[],
      ...prefs.include.adminAreaIds,
    ]);
    const localityIds = new Set([
      ...geo.map((g) => g.localityId).filter(Boolean) as string[],
      ...prefs.include.localityIds,
    ]);
    const categoryIds = new Set([
      ...cats.map((c) => c.categoryId),
      ...prefs.include.categoryIds,
    ]);

    let personalized = geo.length > 0 || prefs.include.localityIds.length > 0
      || prefs.include.adminAreaIds.length > 0 || prefs.include.countryIds.length > 0;
    // Home-locality fallback keeps the briefing useful before the user
    // follows anywhere — clearly still "their" place, not a random feed.
    if (!personalized && profile?.homeLocalityId) {
      localityIds.add(profile.homeLocalityId);
      personalized = true;
    }

    const [localities, areas, countries] = await Promise.all([
      localityIds.size
        ? this.prisma.locality.findMany({ where: { id: { in: [...localityIds] } }, select: { name: true } })
        : Promise.resolve([]),
      adminAreaIds.size
        ? this.prisma.administrativeArea.findMany({ where: { id: { in: [...adminAreaIds] } }, select: { name: true } })
        : Promise.resolve([]),
      countryIds.size
        ? this.prisma.country.findMany({ where: { id: { in: [...countryIds] } }, select: { name: true } })
        : Promise.resolve([]),
    ]);
    const names = [...localities, ...areas, ...countries].map((n) => n.name);

    return {
      personalized,
      label: names.slice(0, 3).join(' · ') || 'Global',
      countryIds: [...countryIds],
      adminAreaIds: [...adminAreaIds],
      localityIds: [...localityIds],
      categoryIds: [...categoryIds],
      incidentIds: incidents.map((i) => i.incidentId),
    };
  }

  private reportWhere(
    since: Date,
    scope: { countryIds: string[]; adminAreaIds: string[]; localityIds: string[]; categoryIds: string[] },
    restricted: string[],
  ): Prisma.IntelReportWhereInput {
    const geoOr: Prisma.IntelReportWhereInput[] = [
      ...(scope.localityIds.length ? [{ localityId: { in: scope.localityIds } }] : []),
      ...(scope.adminAreaIds.length ? [{ adminAreaId: { in: scope.adminAreaIds } }] : []),
      ...(scope.countryIds.length ? [{ countryId: { in: scope.countryIds } }] : []),
    ];
    return {
      ...LIVE,
      publishedAt: { gte: since },
      ...(geoOr.length ? { OR: geoOr } : {}),
      ...(scope.categoryIds.length ? { categoryId: { in: scope.categoryIds } } : {}),
      ...(restricted.length ? { countryId: { notIn: restricted } } : {}),
    };
  }

  private incidentWhere(
    since: Date,
    scope: { countryIds: string[]; adminAreaIds: string[]; localityIds: string[] },
    restricted: string[],
  ): Prisma.IncidentWhereInput {
    // Incidents resolve geography at country/admin-area granularity — a
    // locality-scope incident is matched through its containing area.
    const geoOr: Prisma.IncidentWhereInput[] = [
      ...(scope.localityIds.length
        ? [{ adminArea: { localities: { some: { id: { in: scope.localityIds } } } } }]
        : []),
      ...(scope.adminAreaIds.length ? [{ adminAreaId: { in: scope.adminAreaIds } }] : []),
      ...(scope.countryIds.length ? [{ countryId: { in: scope.countryIds } }] : []),
    ];
    return {
      updatedAt: { gte: since },
      ...(geoOr.length ? { OR: geoOr } : {}),
      ...(restricted.length ? { countryId: { notIn: restricted } } : {}),
    };
  }
}

/** Corroboration weight — confirmations + evidence, verified bonus. */
function rank(r: BriefReport): number {
  return (
    (r._count.confirmations * 2 + r._count.evidence * 3 + r._count.comments)
    + (r.verificationStatus === 'VERIFIED' ? 50 : 0)
  ) * -1; // sort ascending = descending score
}

function placeOf(i: {
  locality?: { name: string } | null;
  adminArea?: { name: string } | null;
  country?: { name: string } | null;
}) {
  return [i.locality?.name ?? i.adminArea?.name, i.country?.name]
    .filter(Boolean).join(', ') || 'Global';
}

function decorate(r: BriefReport) {
  return {
    id: r.id,
    publicRef: r.publicRef,
    title: r.title ?? r.description.slice(0, 120),
    excerpt: r.description.slice(0, 200),
    verificationStatus: r.verificationStatus,
    publishedAt: r.publishedAt,
    eventAt: r.eventAt,
    place: placeOf(r),
    category: r.category,
    confirmations: r._count.confirmations,
    comments: r._count.comments,
    evidence: r._count.evidence,
    href: `/intel/${r.publicRef ?? r.id}`,
  };
}
