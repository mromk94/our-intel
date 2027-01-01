import { Injectable } from '@nestjs/common';
import { Prisma, type IntelReport } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById } from '../../common/pagination/cursor';

/**
 * Commercial data layer (PROMPT 19.C/D) — every intelligence surface an
 * organization or API key can read flows through here.
 *
 * PRIVACY CONTRACT — hard guarantees, enforced by the SELECT shape:
 *   • contributor identity is NEVER selected (no authorId, handle, profile)
 *   • precise coordinates are NEVER selected — geo is names only
 *     (country / adminArea / locality), never the geography column
 *   • raw evidence/media URLs are NEVER selected — a mediaCount only
 *   • only PUBLIC + published lifecycle rows are reachable
 * Aggregates additionally never return per-author breakdowns. Individual
 * eyewitness information is not sellable by construction, not by policy.
 */

export interface ProReportFilter {
  countryId?: string;
  adminAreaId?: string;
  localityId?: string;
  categoryKey?: string;
  verification?: string[];
  keywords?: string;
  from?: Date;
  to?: Date;
}

const LIFECYCLE = ['PUBLISHED', 'UPDATED', 'CORRECTED'] as const;

/// The anonymized report projection — no author*, no lat/lng, no media.
const COMMERCIAL_SELECT = {
  publicRef: true,
  title: true,
  description: true,
  reportType: true,
  verificationStatus: true,
  publishedAt: true,
  updatedAt: true,
  viewCount: true,
  category: { select: { key: true, label: true } },
  subcategory: { select: { key: true } },
  country: { select: { name: true, iso2: true } },
  adminArea: { select: { name: true } },
  locality: { select: { name: true } },
  _count: { select: { media: true, confirmations: true } },
} as const;

function present(row: {
  publicRef: string; title: string | null; description: string;
  reportType: string; verificationStatus: string;
  publishedAt: Date | null; updatedAt: Date; viewCount: number;
  category: { key: string; label: string } | null;
  subcategory: { key: string } | null;
  country: { name: string; iso2: string } | null;
  adminArea: { name: string } | null; locality: { name: string } | null;
  _count: { media: number; confirmations: number };
}) {
  return {
    ref: row.publicRef,
    title: row.title,
    excerpt: row.description.slice(0, 400),
    type: row.reportType,
    verificationStatus: row.verificationStatus,
    category: row.category ? { key: row.category.key, label: row.category.label } : null,
    subcategory: row.subcategory?.key ?? null,
    geo: {
      country: row.country ? { name: row.country.name, iso2: row.country.iso2 } : null,
      adminArea: row.adminArea?.name ?? null,
      locality: row.locality?.name ?? null,
    },
    mediaCount: row._count.media,
    confirmations: row._count.confirmations,
    views: row.viewCount,
    publishedAt: row.publishedAt,
    updatedAt: row.updatedAt,
  };
}

function where(f: ProReportFilter) {
  return {
    deletedAt: null,
    visibility: 'PUBLIC' as const,
    lifecycle: { in: [...LIFECYCLE] as never },
    ...(f.countryId ? { countryId: f.countryId } : {}),
    ...(f.adminAreaId ? { adminAreaId: f.adminAreaId } : {}),
    ...(f.localityId ? { localityId: f.localityId } : {}),
    ...(f.categoryKey ? { category: { key: f.categoryKey } } : {}),
    ...(f.verification?.length ? { verificationStatus: { in: f.verification } as never } : {}),
    ...(f.from ? { publishedAt: { gte: f.from, ...(f.to ? { lte: f.to } : {}) } } : {}),
    ...(f.keywords ? {
      OR: [
        { title: { contains: f.keywords, mode: 'insensitive' as const } },
        { description: { contains: f.keywords, mode: 'insensitive' as const } },
      ],
    } : {}),
  };
}

@Injectable()
export class ProDataService {
  constructor(private readonly prisma: PrismaService) {}

  /** Public-intel discovery feed — anonymized, cursor-paginated. */
  async intelFeed(f: ProReportFilter, cursor?: string, limit = 25) {
    const page = await paginateById<IntelReport>(
      this.prisma.intelReport, { cursor, limit: Math.min(limit, 100) },
      { where: where(f), select: { ...COMMERCIAL_SELECT, id: true } },
    );
    // The select narrows the runtime shape to the anonymized projection —
    // `present` never touches fields outside it.
    return { items: page.items.map((r) => present(r as never)), nextCursor: page.nextCursor };
  }

  /** Aggregated geographic summary — counts by verification + category
   *  for a scope. No rows, no identities. */
  async geoSummary(f: ProReportFilter) {
    const w = where(f);
    const [byStatus, byCategory, byArea, total] = await Promise.all([
      this.prisma.intelReport.groupBy({ by: ['verificationStatus'], where: w, _count: { _all: true } }),
      this.prisma.intelReport.groupBy({ by: ['categoryId'], where: w, _count: { _all: true } }),
      this.prisma.intelReport.groupBy({ by: ['adminAreaId'], where: w, _count: { _all: true } }),
      this.prisma.intelReport.count({ where: w }),
    ]);
    const cats = await this.prisma.intelCategory.findMany({ select: { id: true, key: true, label: true } });
    const areas = await this.prisma.administrativeArea.findMany({
      where: { id: { in: byArea.map((a) => a.adminAreaId).filter((x): x is string => !!x) } },
      select: { id: true, name: true },
    });
    const catName = new Map(cats.map((c) => [c.id, c]));
    const areaName = new Map(areas.map((a) => [a.id, a.name]));
    return {
      total,
      byVerification: Object.fromEntries(byStatus.map((s) => [s.verificationStatus, s._count._all])),
      byCategory: byCategory.map((c) => ({
        key: catName.get(c.categoryId ?? '')?.key ?? 'uncategorized',
        label: catName.get(c.categoryId ?? '')?.label ?? 'Uncategorized',
        count: c._count._all,
      })),
      byArea: byArea.map((a) => ({
        name: areaName.get(a.adminAreaId ?? '') ?? null,
        count: a._count._all,
      })).filter((a) => a.name),
    };
  }

  /** Incident updates — active/recent incidents with anonymized report
   *  counts and status. */
  async incidents(f: { countryId?: string; status?: string[] }, limit = 25) {
    const rows = await this.prisma.incident.findMany({
      where: {
        ...(f.countryId ? { countryId: f.countryId } : {}),
        ...(f.status?.length ? { status: { in: f.status as never } } : { status: { in: ['DEVELOPING', 'ACTIVE'] } }),
      },
      orderBy: { updatedAt: 'desc' }, take: Math.min(limit, 100),
      select: {
        publicRef: true, title: true, summary: true, status: true,
        createdAt: true, updatedAt: true,
        country: { select: { name: true, iso2: true } },
        adminArea: { select: { name: true } },
        _count: { select: { reports: true } },
      },
    });
    return rows.map((i) => ({
      ref: i.publicRef, title: i.title, summary: i.summary?.slice(0, 300) ?? null,
      status: i.status,
      geo: { country: i.country?.name ?? null, adminArea: i.adminArea?.name ?? null },
      linkedReports: i._count.reports,
      createdAt: i.createdAt, updatedAt: i.updatedAt,
    }));
  }

  /** Category statistics — counts + verification mix per category over a window. */
  async categoryStats(f: ProReportFilter) {
    const w = where(f);
    const [byCat, byStatus] = await Promise.all([
      this.prisma.intelReport.groupBy({ by: ['categoryId'], where: w, _count: { _all: true } }),
      this.prisma.intelReport.groupBy({ by: ['categoryId', 'verificationStatus'], where: w, _count: { _all: true } }),
    ]);
    const cats = await this.prisma.intelCategory.findMany({ select: { id: true, key: true, label: true } });
    const name = new Map(cats.map((c) => [c.id, c]));
    return byCat.map((c) => {
      const statuses = byStatus.filter((s) => s.categoryId === c.categoryId);
      return {
        category: name.get(c.categoryId ?? '')?.key ?? 'uncategorized',
        label: name.get(c.categoryId ?? '')?.label ?? 'Uncategorized',
        total: c._count._all,
        verification: Object.fromEntries(statuses.map((s) => [s.verificationStatus, s._count._all])),
      };
    }).sort((a, b) => b.total - a.total);
  }

  /** Historical intelligence — day-bucketed counts for a scope, plus the
   *  anonymized feed for drill-down via `intelFeed`. */
  async history(f: ProReportFilter, days = 30) {
    const since = new Date(Date.now() - Math.min(days, 365) * 86400_000);
    const rows = await this.prisma.$queryRaw<Array<{ day: string; n: bigint; verified: bigint }>>`
      SELECT to_char(date_trunc('day', published_at), 'YYYY-MM-DD') AS day,
             count(*)::bigint AS n,
             count(*) FILTER (WHERE verification_status IN ('VERIFIED','CORROBORATED'))::bigint AS verified
      FROM intel_reports
      WHERE deleted_at IS NULL AND visibility = 'PUBLIC'
        AND lifecycle IN ('PUBLISHED','UPDATED','CORRECTED')
        AND published_at >= ${since}
        ${f.countryId ? Prisma.sql`AND country_id = ${f.countryId}::uuid` : Prisma.empty}
        ${f.adminAreaId ? Prisma.sql`AND admin_area_id = ${f.adminAreaId}::uuid` : Prisma.empty}
        ${f.localityId ? Prisma.sql`AND locality_id = ${f.localityId}::uuid` : Prisma.empty}
        ${f.categoryKey ? Prisma.sql`AND category_id = (SELECT id FROM intel_categories WHERE key = ${f.categoryKey})` : Prisma.empty}
      GROUP BY 1 ORDER BY 1 DESC`;
    return rows.map((r) => ({ day: r.day, reports: Number(r.n), verified: Number(r.verified) }));
  }

  /** Export — CSV or JSON of the anonymized projection (capped). */
  async export(f: ProReportFilter, format: 'csv' | 'json', limit = 500) {
    const rows = await this.prisma.intelReport.findMany({
      where: where(f), select: COMMERCIAL_SELECT,
      orderBy: { publishedAt: 'desc' }, take: Math.min(limit, 2000),
    });
    const items = rows.map(present);
    if (format === 'json') return { contentType: 'application/json', body: JSON.stringify({ exportedAt: new Date().toISOString(), count: items.length, items }, null, 1) };
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = 'ref,title,type,verificationStatus,category,subcategory,country,adminArea,locality,publishedAt,mediaCount,confirmations,views';
    const lines = items.map((i) => [
      i.ref, esc(i.title), i.type, i.verificationStatus, i.category?.key, i.subcategory,
      i.geo.country?.name, i.geo.adminArea, i.geo.locality,
      i.publishedAt ? new Date(i.publishedAt).toISOString() : '', i.mediaCount, i.confirmations, i.views,
    ].join(','));
    return { contentType: 'text/csv', body: [header, ...lines].join('\n') };
  }
}
