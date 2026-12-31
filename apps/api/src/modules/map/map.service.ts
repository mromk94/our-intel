import { Injectable } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DiplomaticService } from '../diplomatic/diplomatic.service';

export interface MarkerQuery {
  minLng: string;
  minLat: string;
  maxLng: string;
  maxLat: string;
  zoom?: number;
  categoryId?: string;
  /** ISO timestamp — only reports published after this. */
  since?: string;
  /** Verification status filter, e.g. VERIFIED. */
  verification?: string;
  /** Incident status filter, e.g. DEVELOPING. */
  incidentStatus?: string;
  /** Hotspot row cap (1–50). */
  limit?: number;
}

const LIVE = (r: string) => `${r}.lifecycle IN ('PUBLISHED', 'UPDATED', 'CORRECTED')
        AND ${r}.visibility = 'PUBLIC' AND ${r}.deleted_at IS NULL`;

/**
 * Map queries — reads ONLY public_location. restricted_location is never
 * selected; it exists for privileged verification flows.
 *
 * Clustering is server-side: below ZOOM_DETAIL the viewport is split into a
 * snap-to-grid cell lattice and each cell returns a count + centroid +
 * dominant category — the client renders far fewer nodes than reports.
 */
@Injectable()
export class MapService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
  ) {}

  private bbox({ minLng, minLat, maxLng, maxLat }: Pick<MarkerQuery, 'minLng' | 'minLat' | 'maxLng' | 'maxLat'>) {
    return `POLYGON((${minLng} ${minLat}, ${maxLng} ${minLat}, ${maxLng} ${maxLat}, ${minLng} ${maxLat}, ${minLng} ${minLat}))`;
  }

  /**
   * Viewport filter — geography rejects edges ≥180° (antipodal), so a
   * near-worldwide bbox (fully zoomed out) skips the spatial test entirely.
   */
  private bboxFilter(q: MarkerQuery) {
    const span = Number(q.maxLng) - Number(q.minLng);
    if (!Number.isFinite(span) || span >= 179.9) return Prisma.empty;
    return Prisma.sql`AND ST_Intersects(r.public_location, ST_GeogFromText(${this.bbox(q)}))`;
  }

  /** WHERE fragment — `alias` lets the dominant-category subquery reuse it. */
  private filters(q: MarkerQuery, restricted: string[], alias = 'r') {
    const a = Prisma.raw(alias);
    return Prisma.sql`
      ${Prisma.raw(LIVE(alias))}
      ${restricted.length ? Prisma.sql`AND ${a}.country_id <> ALL(${restricted}::uuid[])` : Prisma.empty}
      ${q.categoryId ? Prisma.sql`AND ${a}.category_id = ${q.categoryId}::uuid` : Prisma.empty}
      ${q.since ? Prisma.sql`AND ${a}.published_at >= ${new Date(q.since)}::timestamptz` : Prisma.empty}
      ${q.verification ? Prisma.sql`AND ${a}.verification_status = ${q.verification}::"VerificationStatus"` : Prisma.empty}
      ${q.incidentStatus ? Prisma.sql`AND ${a}.incident_status = ${q.incidentStatus}::"IncidentStatus"` : Prisma.empty}`;
  }

  /**
   * Grid cell size in degrees — chosen so a zoomed-out viewport holds
   * ~a few dozen cells, not hundreds of markers.
   */
  private cellFor(zoom: number): number | null {
    if (zoom >= 10) return null; // detail view → raw markers
    if (zoom >= 7) return 0.15;
    if (zoom >= 5) return 0.6;
    if (zoom >= 3) return 2.0;
    return 4.0;
  }

  async markers(q: MarkerQuery, viewer?: User | null) {
    const restricted = await this.diplomatic.restrictedCountryIds(viewer ?? null);
    const cell = this.cellFor(q.zoom ?? 0);
    const where = this.filters(q, restricted);

    if (cell === null) {
      return { type: 'markers', items: await this.rawMarkers(q, where) };
    }
    return { type: 'clusters', items: await this.clustered(q, where, cell, restricted) };
  }

  /** Individual markers — detail zoom only, capped so the map stays readable. */
  private async rawMarkers(q: MarkerQuery, where: Prisma.Sql) {
    return this.prisma.$queryRaw<
      Array<{
        id: string; public_ref: string; title: string | null;
        description: string; verification_status: string; incident_status: string | null;
        category_key: string | null; category_label: string | null;
        country_iso2: string | null; area_name: string | null; locality_name: string | null;
        country_id: string | null; admin_area_id: string | null; locality_id: string | null;
        lng: number; lat: number; published_at: Date | null;
      }>
    >`
      SELECT r.id, r.public_ref, r.title, left(r.description, 200) AS description,
             r.verification_status, r.incident_status,
             c.key AS category_key, c.label AS category_label,
             co.iso2 AS country_iso2, a.name AS area_name, l.name AS locality_name,
             r.country_id, r.admin_area_id, r.locality_id,
             ST_X(r.public_location::geometry) AS lng,
             ST_Y(r.public_location::geometry) AS lat,
             r.published_at
      FROM intel_reports r
      LEFT JOIN intel_categories c ON c.id = r.category_id
      LEFT JOIN countries co ON co.id = r.country_id
      LEFT JOIN administrative_areas a ON a.id = r.admin_area_id
      LEFT JOIN localities l ON l.id = r.locality_id
      WHERE ${where}
        ${this.bboxFilter(q)}
      ORDER BY r.published_at DESC
      LIMIT 400`;
  }

  /** Clustered — count + centroid + dominant category + verified share per cell. */
  private async clustered(q: MarkerQuery, where: Prisma.Sql, cell: number, restricted: string[]) {
    return this.prisma.$queryRaw<
      Array<{
        cell_lng: number; cell_lat: number; count: number;
        verified_count: number; developing_count: number;
        top_category_key: string | null;
      }>
    >`
      SELECT ST_X(ST_Centroid(ST_Collect(g.public_location::geometry))) AS cell_lng,
             ST_Y(ST_Centroid(ST_Collect(g.public_location::geometry))) AS cell_lat,
             count(*)::int AS count,
             count(*) FILTER (WHERE g.verification_status = 'VERIFIED')::int AS verified_count,
             count(*) FILTER (WHERE g.incident_status IN ('DEVELOPING','ACTIVE'))::int AS developing_count,
             (SELECT c2.key FROM intel_reports r2
               JOIN intel_categories c2 ON c2.id = r2.category_id
              WHERE ${this.filters(q, restricted, 'r2')}
                AND ST_SnapToGrid(r2.public_location::geometry, ${cell}) = g.cell
              GROUP BY c2.key ORDER BY count(*) DESC LIMIT 1) AS top_category_key
      FROM (SELECT r.*, ST_SnapToGrid(r.public_location::geometry, ${cell}) AS cell
            FROM intel_reports r
            WHERE ${where}
              ${this.bboxFilter(q)}) g
      GROUP BY g.cell
      ORDER BY count DESC
      LIMIT 400`;
  }

  /**
   * Density heatmap cells — report VOLUME only. The client shades by count;
   * severity is a separate signal (see hotspots) and never fused into it.
   */
  async density(q: MarkerQuery, viewer?: User | null) {
    const restricted = await this.diplomatic.restrictedCountryIds(viewer ?? null);
    const cell = this.cellFor(q.zoom ?? 0) ?? 0.1;
    const where = this.filters(q, restricted);
    return this.prisma.$queryRaw<
      Array<{ cell_lng: number; cell_lat: number; count: number; cell: number }>
    >`
      SELECT ST_X(ST_Centroid(ST_Collect(r.public_location::geometry))) AS cell_lng,
             ST_Y(ST_Centroid(ST_Collect(r.public_location::geometry))) AS cell_lat,
             count(*)::int AS count, ${cell}::float AS cell
      FROM intel_reports r
      WHERE ${where}
        ${this.bboxFilter(q)}
      GROUP BY ST_SnapToGrid(r.public_location::geometry, ${cell})
      ORDER BY count DESC
      LIMIT 600`;
  }

  /**
   * Hotspots — volume AND confidence kept as separate numbers. A hotspot is
   * "many reports in a cell"; it is NOT labelled an emergency — confirmed
   * severity rides alongside as confirmations/verifiedShare and developing
   * incident share so readers see the distinction explicitly.
   */
  async hotspots(q: MarkerQuery, viewer?: User | null) {
    const restricted = await this.diplomatic.restrictedCountryIds(viewer ?? null);
    const cell = this.cellFor(q.zoom ?? 0) ?? 0.3;
    const where = this.filters(q, restricted);
    return this.prisma.$queryRaw<
      Array<{
        cell_lng: number; cell_lat: number; report_count: number;
        confirmed_count: number; verified_count: number; developing_count: number;
        top_category_key: string | null; country_iso2: string | null;
        area_name: string | null;
      }>
    >`
      SELECT ST_X(ST_Centroid(ST_Collect(g.public_location::geometry))) AS cell_lng,
             ST_Y(ST_Centroid(ST_Collect(g.public_location::geometry))) AS cell_lat,
             count(*)::int AS report_count,
             coalesce(sum(ic.c), 0)::int AS confirmed_count,
             count(*) FILTER (WHERE g.verification_status = 'VERIFIED')::int AS verified_count,
             count(*) FILTER (WHERE g.incident_status IN ('DEVELOPING','ACTIVE'))::int AS developing_count,
             (SELECT c2.key FROM intel_reports r2
               JOIN intel_categories c2 ON c2.id = r2.category_id
              WHERE ${this.filters(q, restricted, 'r2')}
                AND ST_SnapToGrid(r2.public_location::geometry, ${cell}) = g.cell
              GROUP BY c2.key ORDER BY count(*) DESC LIMIT 1) AS top_category_key,
             max(co.iso2) AS country_iso2,
             max(a.name) AS area_name
      FROM (SELECT r.*, ST_SnapToGrid(r.public_location::geometry, ${cell}) AS cell
            FROM intel_reports r
            WHERE ${where}
              ${this.bboxFilter(q)}) g
      LEFT JOIN (SELECT report_id, count(*) AS c FROM intel_confirmations GROUP BY report_id) ic
        ON ic.report_id = g.id
      LEFT JOIN countries co ON co.id = g.country_id
      LEFT JOIN administrative_areas a ON a.id = g.admin_area_id
      GROUP BY g.cell
      HAVING count(*) >= 2
      ORDER BY report_count DESC
      LIMIT ${q.limit ?? 50}`;
  }
}
