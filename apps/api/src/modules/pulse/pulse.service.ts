import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DiplomaticService } from '../diplomatic/diplomatic.service';

export interface PulseQuery {
  countryId?: string;
  adminAreaId?: string;
  localityId?: string;
}

/** Where clause fragment for the geographic scope — empty object = global. */
function scopeOf(q: PulseQuery) {
  return {
    ...(q.localityId ? { localityId: q.localityId } : {}),
    ...(q.adminAreaId && !q.localityId ? { adminAreaId: q.adminAreaId } : {}),
    ...(q.countryId && !q.adminAreaId && !q.localityId ? { countryId: q.countryId } : {}),
  };
}

const LIVE: Prisma.IntelReportWhereInput = {
  deletedAt: null,
  visibility: 'PUBLIC',
  lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
};

/**
 * Intel Pulse — hierarchical area intelligence: global → country →
 * state/region → city → locality. All numbers are real aggregate queries;
 * nothing is synthesized.
 */
@Injectable()
export class PulseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
  ) {}

  private async guard(q: PulseQuery, viewer: User | null) {
    const restricted = await this.diplomatic.restrictedCountryIds(viewer);
    if (q.countryId && restricted.includes(q.countryId)) {
      throw new NotFoundException('Area not found');
    }
    return restricted;
  }

  // ------------------------------------------------------------------
  // C. Area intelligence summary + drill-down
  // ------------------------------------------------------------------

  async pulse(q: PulseQuery, viewer?: User | null) {
    const restricted = await this.guard(q, viewer ?? null);
    const scope = { ...LIVE, ...scopeOf(q), ...(restricted.length ? { countryId: { notIn: restricted } } : {}) };
    const day = new Date(Date.now() - 86400_000);

    const [totals, byCategory, recent, statusChanges, children, label] = await Promise.all([
      this.prisma.intelReport.groupBy({
        by: ['verificationStatus'],
        where: scope,
        _count: true,
      }),
      this.prisma.intelReport.groupBy({
        by: ['categoryId'],
        where: scope,
        _count: true,
        orderBy: { _count: { categoryId: 'desc' } },
        take: 12,
      }),
      this.prisma.intelReport.groupBy({
        by: ['incidentStatus'],
        where: { ...scope, publishedAt: { gte: day } },
        _count: true,
      }),
      this.prisma.verificationDecision.findMany({
        where: {
          createdAt: { gte: day },
          report: { ...scopeOf(q), deletedAt: null },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          toStatus: true, rationale: true, createdAt: true,
          report: { select: { publicRef: true } },
        },
      }),
      this.drillDown(q, restricted),
      this.scopeLabel(q),
    ]);

    const byStatus = Object.fromEntries(totals.map((t) => [t.verificationStatus, t._count]));
    const incident = Object.fromEntries(recent.map((t) => [t.incidentStatus, t._count]));
    const categoryIds = byCategory.map((c) => c.categoryId).filter(Boolean) as string[];
    const cats = categoryIds.length
      ? await this.prisma.intelCategory.findMany({
          where: { id: { in: categoryIds } },
          select: { id: true, key: true, label: true },
        })
      : [];
    const catName = new Map(cats.map((c) => [c.id, c]));

    return {
      scope: label,
      totals: {
        reports: totals.reduce((n, t) => n + t._count, 0),
        unverified: byStatus.UNVERIFIED ?? 0,
        corroborated: byStatus.CORROBORATED ?? 0,
        verified: byStatus.VERIFIED ?? 0,
        disputed: byStatus.DISPUTED ?? 0,
        falseOrRetracted: byStatus.FALSE_OR_RETRACTED ?? 0,
      },
      last24h: {
        reports: recent.reduce((n, t) => n + t._count, 0),
        developing: incident.DEVELOPING ?? 0,
        active: incident.ACTIVE ?? 0,
      },
      activeIncidents: await this.prisma.incident.count({
        where: {
          deletedAt: null,
          status: { in: ['DEVELOPING', 'ACTIVE'] },
          ...(q.countryId ? { countryId: q.countryId } : {}),
          ...(q.adminAreaId ? { adminAreaId: q.adminAreaId } : {}),
        },
      }),
      developingSituations: (incident.DEVELOPING ?? 0) + (incident.ACTIVE ?? 0),
      categories: byCategory.map((c) => ({
        categoryId: c.categoryId,
        key: catName.get(c.categoryId ?? '')?.key ?? 'general',
        label: catName.get(c.categoryId ?? '')?.label ?? 'General',
        count: c._count,
      })),
      recentChanges: statusChanges.map((d) => ({
        publicRef: d.report.publicRef, toStatus: d.toStatus,
        rationale: d.rationale, at: d.createdAt,
      })),
      children,
    };
  }

  /** Next level down with per-child report counts — the drill-down. */
  private async drillDown(q: PulseQuery, restricted: string[]) {
    const liveWhere = { ...LIVE, ...(restricted.length ? { countryId: { notIn: restricted } } : {}) };
    if (q.localityId) return [];
    if (q.adminAreaId) {
      const [areas, localities] = await Promise.all([
        this.prisma.administrativeArea.findMany({
          where: { parentId: q.adminAreaId },
          select: { id: true, name: true, level: true },
          orderBy: { name: 'asc' },
        }),
        this.prisma.locality.findMany({
          where: { adminAreaId: q.adminAreaId },
          select: { id: true, name: true, kind: true },
          orderBy: { name: 'asc' },
          take: 100,
        }),
      ]);
      const rows = [
        ...areas.map((a) => ({ type: 'adminArea' as const, ...a })),
        ...localities.map((l) => ({ type: 'locality' as const, ...l })),
      ];
      return this.withCounts(rows, liveWhere);
    }
    if (q.countryId) {
      const areas = await this.prisma.administrativeArea.findMany({
        where: { countryId: q.countryId, parentId: null },
        select: { id: true, name: true, level: true },
        orderBy: { name: 'asc' },
      });
      return this.withCounts(areas.map((a) => ({ type: 'adminArea' as const, ...a })), liveWhere);
    }
    // Global scope — only countries that actually have reports.
    const withReports = await this.prisma.intelReport.groupBy({
      by: ['countryId'],
      where: liveWhere,
      _count: true,
    });
    const ids = withReports.map((g) => g.countryId).filter((v): v is string => !!v);
    const countries = ids.length
      ? await this.prisma.country.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true, iso2: true },
        })
      : [];
    return withReports
      .map((g) => {
        const c = countries.find((x) => x.id === g.countryId);
        return c ? { type: 'country' as const, ...c, reports: g._count } : null;
      })
      .filter((c): c is NonNullable<typeof c> => !!c)
      .sort((a, b) => b.reports - a.reports);
  }

  /** Attach report counts to a child list — grouped, not row-per-child. */
  private async withCounts(
    rows: Array<{ type: 'country' | 'adminArea' | 'locality'; id: string; name?: string }>,
    liveWhere: Record<string, unknown>,
  ) {
    if (!rows.length) return rows.map((r) => ({ ...r, reports: 0 }));
    // rows can mix adminArea+locality types — group per type
    const byType = new Map<string, typeof rows>();
    for (const r of rows) {
      const arr = byType.get(r.type) ?? [];
      arr.push(r);
      byType.set(r.type, arr);
    }
    const counts = new Map<string, number>();
    for (const [type, list] of byType) {
      const ids = list.map((r) => r.id);
      if (type === 'country') {
        for (const g of await this.prisma.intelReport.groupBy({ by: ['countryId'], where: { ...liveWhere, countryId: { in: ids } }, _count: true })) {
          if (g.countryId) counts.set(g.countryId, g._count);
        }
      } else if (type === 'adminArea') {
        for (const g of await this.prisma.intelReport.groupBy({ by: ['adminAreaId'], where: { ...liveWhere, adminAreaId: { in: ids } }, _count: true })) {
          if (g.adminAreaId) counts.set(g.adminAreaId, g._count);
        }
      } else {
        for (const g of await this.prisma.intelReport.groupBy({ by: ['localityId'], where: { ...liveWhere, localityId: { in: ids } }, _count: true })) {
          if (g.localityId) counts.set(g.localityId, g._count);
        }
      }
    }
    return rows
      .map((r) => ({ ...r, reports: counts.get(r.id) ?? 0 }))
      .sort((a, b) => b.reports - a.reports);
  }

  private async scopeLabel(q: PulseQuery) {
    if (q.localityId) {
      const l = await this.prisma.locality.findUnique({
        where: { id: q.localityId },
        select: { name: true, kind: true, adminArea: { select: { name: true } }, country: { select: { name: true, iso2: true } } },
      });
      if (!l) throw new NotFoundException('Locality not found');
      return { level: 'locality' as const, name: l.name, path: [l.country?.name, l.adminArea?.name, l.name].filter(Boolean) };
    }
    if (q.adminAreaId) {
      const a = await this.prisma.administrativeArea.findUnique({
        where: { id: q.adminAreaId },
        select: { name: true, level: true, country: { select: { name: true, iso2: true } } },
      });
      if (!a) throw new NotFoundException('Area not found');
      return { level: 'adminArea' as const, name: a.name, path: [a.country?.name, a.name].filter(Boolean) };
    }
    if (q.countryId) {
      const c = await this.prisma.country.findUnique({
        where: { id: q.countryId },
        select: { name: true, iso2: true },
      });
      if (!c) throw new NotFoundException('Country not found');
      return { level: 'country' as const, name: c.name, path: [c.name] };
    }
    return { level: 'global' as const, name: 'Global', path: ['Global'] };
  }

  // ------------------------------------------------------------------
  // B. Trends — ranked topics with spam-resistant scoring
  // ------------------------------------------------------------------

  /**
   * Trending = recent volume × geographic concentration × contributor
   * independence × evidence quality × momentum. A single author spamming
   * one cell scores LOW — `distinct_authors` divides the frequency term.
   */
  async trends(q: PulseQuery & { windowHours?: number }, viewer?: User | null) {
    const restricted = await this.guard(q, viewer ?? null);
    const hours = Math.min(Math.max(q.windowHours ?? 24, 1), 168);
    const scope = scopeOf(q);
    const scopeFrag = Prisma.sql`
      ${restricted.length ? Prisma.sql`AND s.country_id <> ALL(${restricted}::uuid[])` : Prisma.empty}
      ${scope.countryId ? Prisma.sql`AND s.country_id = ${scope.countryId}::uuid` : Prisma.empty}
      ${scope.adminAreaId ? Prisma.sql`AND s.admin_area_id = ${scope.adminAreaId}::uuid` : Prisma.empty}
      ${scope.localityId ? Prisma.sql`AND s.locality_id = ${scope.localityId}::uuid` : Prisma.empty}`;

    // Joins multiply rows — every aggregate is DISTINCT on the right id.
    const rows = await this.prisma.$queryRaw<Array<{
      category_key: string | null;
      category_label: string | null;
      category_id: string | null;
      country_id: string | null;
      country_iso2: string | null;
      area_id: string | null;
      area_name: string | null;
      cell_lng: number;
      cell_lat: number;
      reports: bigint;
      distinct_authors: bigint;
      confirmations: bigint;
      accepted_evidence: bigint;
      fresh: bigint;
      score: number;
    }>>`
      SELECT t.*,
        (t.fresh::float / greatest(t.reports, 1))
        * ln(1 + t.distinct_authors)
        * ln(1 + t.reports)
        * (1 + t.confirmations * 0.2 + t.accepted_evidence * 0.4)
        AS score
      FROM (
        SELECT
          COALESCE(c.key, 'general') AS category_key,
          MAX(c.label) AS category_label,
          MAX(c.id::text)::uuid AS category_id,
          co.id AS country_id,
          co.iso2 AS country_iso2,
          a.id AS area_id,
          a.name AS area_name,
          ST_X(ST_SnapToGrid(s.public_location::geometry, 1.0)) AS cell_lng,
          ST_Y(ST_SnapToGrid(s.public_location::geometry, 1.0)) AS cell_lat,
          count(DISTINCT s.id) AS reports,
          count(DISTINCT s.author_id) AS distinct_authors,
          count(DISTINCT s.id) FILTER (
            WHERE s.published_at >= now() - make_interval(hours => ${hours}::int)) AS fresh,
          count(DISTINCT icf.id) AS confirmations,
          count(DISTINCT e.id) AS accepted_evidence
        FROM intel_reports s
        LEFT JOIN intel_categories c ON c.id = s.category_id
        LEFT JOIN countries co ON co.id = s.country_id
        LEFT JOIN administrative_areas a ON a.id = s.admin_area_id
        LEFT JOIN intel_confirmations icf ON icf.report_id = s.id AND icf.weight > 0
        LEFT JOIN intel_evidence e ON e.report_id = s.id AND e.status = 'ACCEPTED'
        WHERE s.lifecycle IN ('PUBLISHED','UPDATED','CORRECTED')
          AND s.visibility = 'PUBLIC' AND s.deleted_at IS NULL
          AND s.published_at >= now() - interval '7 days'
          AND s.public_location IS NOT NULL
          ${scopeFrag}
        GROUP BY 1, 4, 5, 6, 7, 8, 9
      ) t
      WHERE t.reports > 0
      ORDER BY score DESC
      LIMIT 25`;

    return {
      windowHours: hours,
      items: rows.map((r) => ({
        topic: r.category_label ?? 'General',
        categoryKey: r.category_key,
        categoryId: r.category_id,
        countryId: r.country_id,
        areaId: r.area_id,
        country: r.country_iso2,
        area: r.area_name,
        center: { lng: r.cell_lng, lat: r.cell_lat },
        reports: Number(r.reports),
        distinctAuthors: Number(r.distinct_authors),
        confirmations: Number(r.confirmations),
        acceptedEvidence: Number(r.accepted_evidence),
        freshReports: Number(r.fresh),
        score: Math.round(r.score * 100) / 100,
      })),
    };
  }

  // ------------------------------------------------------------------
  // D. Pulse summary — extractive, referenced, honest about gaps
  // ------------------------------------------------------------------

  /**
   * Deterministic summary assembled ONLY from retrieved rows — timestamps,
   * source refs and verified/unverified splits are literal; the prose is
   * templated so nothing can be invented.
   */
  async summary(q: PulseQuery, viewer?: User | null) {
    const restricted = await this.guard(q, viewer ?? null);
    const scope = { ...LIVE, ...scopeOf(q), ...(restricted.length ? { countryId: { notIn: restricted } } : {}) };
    const [label, reports] = await Promise.all([
      this.scopeLabel(q),
      this.prisma.intelReport.findMany({
        where: scope,
        orderBy: { publishedAt: 'desc' },
        take: 12,
        select: {
          id: true, publicRef: true, title: true, description: true,
          verificationStatus: true, incidentStatus: true,
          publishedAt: true,
          category: { select: { label: true } },
          _count: { select: { confirmations: true, evidence: true } },
        },
      }),
    ]);
    const total = await this.prisma.intelReport.count({ where: scope });
    const generatedAt = new Date();
    const freshest = reports[0]?.publishedAt ?? null;
    const verified = reports.filter((r) => r.verificationStatus === 'VERIFIED');
    const corroborated = reports.filter((r) => r.verificationStatus === 'CORROBORATED');
    const unverified = reports.filter((r) => r.verificationStatus === 'UNVERIFIED');
    const developing = reports.filter((r) => r.incidentStatus === 'DEVELOPING' || r.incidentStatus === 'ACTIVE');

    const parts: string[] = [];
    const limitations: string[] = [];

    if (reports.length === 0) {
      parts.push(`No published reports on record for ${label.name} in the current scope.`);
      limitations.push('No data — this summary cannot describe local conditions.');
    } else {
      parts.push(
        `${total} published report${total === 1 ? '' : 's'} on record for ${label.name} — `
        + `${verified.length} verified, ${corroborated.length} corroborated, ${unverified.length} unverified among the most recent ${reports.length}.`,
      );
      if (developing.length) {
        parts.push(`${developing.length} developing/active situation${developing.length === 1 ? '' : 's'}: `
          + developing.slice(0, 3).map((r) => r.title ?? r.description.slice(0, 80)).join('; ') + '.');
      }
      const catCounts = new Map<string, number>();
      for (const r of reports) {
        const k = r.category?.label ?? 'General';
        catCounts.set(k, (catCounts.get(k) ?? 0) + 1);
      }
      const topCats = [...catCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
      parts.push(`Most reported topics: ${topCats.map(([k, n]) => `${k} (${n})`).join(', ')}.`);
      if (unverified.length > verified.length + corroborated.length) {
        limitations.push('Most recent reports are still unverified — treat them as raw signals.');
      }
      if (total > reports.length) {
        limitations.push(`Summary covers the ${reports.length} most recent of ${total} reports — older context may be missing.`);
      }
      const evidenceLight = reports.filter((r) => r._count.evidence === 0).length;
      if (evidenceLight) {
        limitations.push(`${evidenceLight} of the ${reports.length} most recent reports carry no submitted evidence.`);
      }
    }

    return {
      scope: label,
      generatedAt,
      dataFreshness: freshest
        ? { newestReportAt: freshest, ageMinutes: Math.round((generatedAt.getTime() - freshest.getTime()) / 60000) }
        : null,
      summary: parts,
      verifiedVsUnverified: {
        verified: verified.length, corroborated: corroborated.length, unverified: unverified.length,
      },
      sources: reports.map((r) => ({
        id: r.id,
        publicRef: r.publicRef,
        title: r.title,
        verificationStatus: r.verificationStatus,
        publishedAt: r.publishedAt,
      })),
      limitations,
    };
  }
}
