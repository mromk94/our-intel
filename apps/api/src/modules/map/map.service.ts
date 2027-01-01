import { Injectable } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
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

export type AroundMode = 'AROUND' | 'NEIGHBOURHOOD' | 'CITY' | 'REGION' | 'CUSTOM';

export interface AroundQuery {
  /** Explicit anchor point — takes precedence over the signed-in home locality. */
  lat?: number;
  lng?: number;
  /** Entity anchors — win over lat/lng when present. */
  localityId?: string;
  adminAreaId?: string;
  mode?: AroundMode;
  /** Custom radius in km (mode=CUSTOM, 2–500). */
  radius?: number;
  categoryId?: string;
}

/** Discovery ring per mode — kilometres. */
const AROUND_RADIUS_KM: Record<Exclude<AroundMode, 'CUSTOM'>, number> = {
  AROUND: 6,
  NEIGHBOURHOOD: 15,
  CITY: 45,
  REGION: 160,
};

export interface AroundAnchor {
  kind: 'LOCALITY' | 'ADMIN_AREA' | 'POINT';
  /** How the anchor was chosen — the client labels it honestly. */
  source: 'picked' | 'coords' | 'home' | 'popular' | 'none';
  name: string;
  path: string[];
  lng: number;
  lat: number;
  localityId: string | null;
  adminAreaId: string | null;
  countryId: string | null;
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
    private readonly redis: RedisService,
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

  /* ------------------------------------------------------------------
   * AROUND YOU — Prompt 15: location-aware discovery.
   * Reads only public_location; restricted_location is never touched.
   * ------------------------------------------------------------------ */

  /**
   * Anchor resolution order: explicit entity → explicit coords → signed-in
   * home locality → globally popular locality (labelled, never assumed to
   * be the user's home). `none` when nothing can be resolved.
   */
  private async resolveAnchor(q: AroundQuery, viewer?: User | null): Promise<AroundAnchor | null> {
    if (q.localityId) {
      const rows = await this.prisma.$queryRaw<AnchorRow[]>`
        SELECT l.id::text AS locality_id, l.name, a.id::text AS admin_area_id, a.name AS area_name,
               co.id::text AS country_id, co.name AS country_name,
               ST_X(l.location::geometry) AS lng, ST_Y(l.location::geometry) AS lat
        FROM localities l
        LEFT JOIN administrative_areas a ON a.id = l.admin_area_id
        LEFT JOIN countries co ON co.id = l.country_id
        WHERE l.id = ${q.localityId}::uuid AND l.location IS NOT NULL`;
      const r = rows[0];
      if (r) return this.anchorFromLocality(r, 'picked');
    }
    if (q.adminAreaId) {
      const rows = await this.prisma.$queryRaw<AnchorRow[]>`
        SELECT NULL::text AS locality_id, a.name, a.id::text AS admin_area_id, a.name AS area_name,
               co.id::text AS country_id, co.name AS country_name,
               ST_X(a.center::geometry) AS lng, ST_Y(a.center::geometry) AS lat
        FROM administrative_areas a
        LEFT JOIN countries co ON co.id = a.country_id
        WHERE a.id = ${q.adminAreaId}::uuid AND a.center IS NOT NULL`;
      const r = rows[0];
      if (r) {
        return {
          kind: 'ADMIN_AREA', source: 'picked', name: r.name,
          path: [r.country_name, r.name].filter(Boolean) as string[],
          lng: r.lng, lat: r.lat,
          localityId: null, adminAreaId: r.admin_area_id, countryId: r.country_id,
        };
      }
    }
    if (q.lat != null && q.lng != null) {
      const point = `POINT(${q.lng} ${q.lat})`;
      const rows = await this.prisma.$queryRaw<AnchorRow[]>`
        SELECT l.id::text AS locality_id, l.name, a.id::text AS admin_area_id, a.name AS area_name,
               co.id::text AS country_id, co.name AS country_name,
               ST_X(l.location::geometry) AS lng, ST_Y(l.location::geometry) AS lat
        FROM localities l
        LEFT JOIN administrative_areas a ON a.id = l.admin_area_id
        LEFT JOIN countries co ON co.id = l.country_id
        WHERE l.location IS NOT NULL
        ORDER BY l.location <-> ST_GeogFromText(${point})
        LIMIT 1`;
      const r = rows[0];
      // Nearby locality names the place but the anchor stays the user's point.
      if (r) {
        const a = this.anchorFromLocality(r, 'coords');
        a.kind = 'POINT';
        a.lng = q.lng;
        a.lat = q.lat;
        return a;
      }
      return {
        kind: 'POINT', source: 'coords', name: 'Chosen point', path: [],
        lng: q.lng, lat: q.lat, localityId: null, adminAreaId: null, countryId: null,
      };
    }
    if (viewer) {
      const rows = await this.prisma.$queryRaw<AnchorRow[]>`
        SELECT l.id::text AS locality_id, l.name, a.id::text AS admin_area_id, a.name AS area_name,
               co.id::text AS country_id, co.name AS country_name,
               ST_X(l.location::geometry) AS lng, ST_Y(l.location::geometry) AS lat
        FROM user_profiles p
        JOIN localities l ON l.id = p.home_locality_id
        LEFT JOIN administrative_areas a ON a.id = l.admin_area_id
        LEFT JOIN countries co ON co.id = l.country_id
        WHERE p.user_id = ${viewer.id}::uuid AND l.location IS NOT NULL`;
      const r = rows[0];
      if (r) return this.anchorFromLocality(r, 'home');
    }
    // No context at all — fall back to the most-reported locality lately so
    // the screen still demonstrates itself; the client labels it "popular".
    // The count-per-locality scan is expensive, so the answer is cached.
    const cacheKey = 'around:popular-anchor';
    try {
      const hit = await this.redis.getClient().get(cacheKey);
      if (hit) {
        const r = JSON.parse(hit) as AnchorRow;
        return this.anchorFromLocality(r, 'popular');
      }
    } catch { /* cache optional — fall through to the query */ }
    const rows = await this.prisma.$queryRaw<AnchorRow[]>`
      SELECT l.id::text AS locality_id, l.name, a.id::text AS admin_area_id, a.name AS area_name,
             co.id::text AS country_id, co.name AS country_name,
             ST_X(l.location::geometry) AS lng, ST_Y(l.location::geometry) AS lat
      FROM localities l
      LEFT JOIN administrative_areas a ON a.id = l.admin_area_id
      LEFT JOIN countries co ON co.id = l.country_id
      WHERE l.location IS NOT NULL
      ORDER BY (SELECT count(*) FROM intel_reports r
                WHERE r.locality_id = l.id AND ${Prisma.raw(LIVE('r'))}
                  AND r.published_at >= now() - interval '30 days') DESC
      LIMIT 1`;
    const r = rows[0];
    if (r) {
      try { await this.redis.getClient().set(cacheKey, JSON.stringify(r), 'EX', 600); }
      catch { /* noop */ }
    }
    return r ? this.anchorFromLocality(r, 'popular') : null;
  }

  private anchorFromLocality(r: AnchorRow, source: AroundAnchor['source']): AroundAnchor {
    return {
      kind: 'LOCALITY', source, name: r.name,
      path: [r.country_name, r.area_name, r.name].filter(Boolean) as string[],
      lng: r.lng, lat: r.lat,
      localityId: r.locality_id, adminAreaId: r.admin_area_id, countryId: r.country_id,
    };
  }

  async around(q: AroundQuery, viewer?: User | null) {
    const mode: AroundMode = q.mode ?? 'AROUND';
    const radiusKm = mode === 'CUSTOM'
      ? Math.min(500, Math.max(2, q.radius ?? 30))
      : AROUND_RADIUS_KM[mode];
    const anchor = await this.resolveAnchor(q, viewer);
    if (!anchor) {
      return { anchor: null, scope: { mode, radiusKm }, stats: null,
        sections: { incidents: [], developing: [], community: [] },
        timeline: [], suggestions: { areas: [], categories: [] } };
    }

    const restricted = await this.diplomatic.restrictedCountryIds(viewer ?? null);
    const point = `POINT(${anchor.lng} ${anchor.lat})`;
    const geog = Prisma.sql`ST_GeogFromText(${point})`;
    const radiusM = radiusKm * 1000;
    const scopeWhere = Prisma.sql`
      ${Prisma.raw(LIVE('r'))}
      ${restricted.length ? Prisma.sql`AND r.country_id <> ALL(${restricted}::uuid[])` : Prisma.empty}
      ${q.categoryId ? Prisma.sql`AND r.category_id = ${q.categoryId}::uuid` : Prisma.empty}
      AND ST_DWithin(r.public_location, ${geog}, ${radiusM})`;

    const items = await this.prisma.$queryRaw<AroundItemRow[]>`
      SELECT r.id, r.public_ref, r.title, left(r.description, 220) AS description,
             r.verification_status, r.incident_status, r.report_type,
             c.key AS category_key, c.label AS category_label,
             co.iso2 AS country_iso2, a.name AS area_name, l.name AS locality_name,
             r.locality_id::text, r.admin_area_id::text,
             ST_X(r.public_location::geometry) AS lng,
             ST_Y(r.public_location::geometry) AS lat,
             ST_Distance(r.public_location, ${geog})::float AS distance_m,
             r.published_at,
             coalesce(cf.c, 0)::int AS confirmations,
             coalesce(cm.c, 0)::int AS comments
      FROM intel_reports r
      LEFT JOIN intel_categories c ON c.id = r.category_id
      LEFT JOIN countries co ON co.id = r.country_id
      LEFT JOIN administrative_areas a ON a.id = r.admin_area_id
      LEFT JOIN localities l ON l.id = r.locality_id
      LEFT JOIN (SELECT report_id, count(*) AS c FROM intel_confirmations GROUP BY report_id) cf
        ON cf.report_id = r.id
      LEFT JOIN (SELECT report_id, count(*) AS c FROM comments GROUP BY report_id) cm
        ON cm.report_id = r.id
      WHERE ${scopeWhere}
      ORDER BY r.published_at DESC
      LIMIT 160`;

    /* Honest empty state — when the anchor sits in a country the viewer's
       residency can't access, say so rather than showing a bare "0 reports". */
    const restrictedHere = anchor.countryId != null && restricted.includes(anchor.countryId);

    /* Three-tier hierarchy: active incidents first, then reports still
       developing (unverified, last 72h), then the community layer. */
    const fresh = Date.now() - 72 * 3600e3;
    const isIncident = (r: AroundItemRow) =>
      r.incident_status === 'ACTIVE' || r.incident_status === 'DEVELOPING';
    const isDeveloping = (r: AroundItemRow) =>
      !isIncident(r) && r.verification_status === 'UNVERIFIED'
      && r.published_at != null && new Date(r.published_at).getTime() >= fresh;
    const sections = {
      incidents: items.filter(isIncident).slice(0, 20),
      developing: items.filter(isDeveloping).slice(0, 30),
      community: items.filter((r) => !isIncident(r) && !isDeveloping(r)).slice(0, 60),
    };

    /* Recent-activity timeline — 72h window in 6-hour buckets. */
    const timelineRows = await this.prisma.$queryRaw<Array<{ bucket: Date; count: number; incidents: number }>>`
      SELECT date_trunc('hour', r.published_at) AS bucket,
             count(*)::int AS count,
             count(*) FILTER (WHERE r.incident_status IN ('DEVELOPING','ACTIVE'))::int AS incidents
      FROM intel_reports r
      WHERE ${scopeWhere}
        AND r.published_at >= now() - interval '72 hours'
      GROUP BY bucket
      ORDER BY bucket`;
    const timeline = Array.from({ length: 12 }, (_, i) => {
      const start = new Date(Math.floor((Date.now() - 72 * 3600e3) / (6 * 3600e3)) * 6 * 3600e3 + i * 6 * 3600e3);
      return { t: start.toISOString(), count: 0, incidents: 0 };
    });
    for (const row of timelineRows) {
      const idx = timeline.findIndex((b) =>
        new Date(b.t).getTime() <= new Date(row.bucket).getTime()
        && new Date(row.bucket).getTime() < new Date(b.t).getTime() + 6 * 3600e3);
      if (idx >= 0) {
        timeline[idx].count += row.count;
        timeline[idx].incidents += row.incidents;
      }
    }

    /* Suggestions — nearby localities (KNN over the gist index) and the
       categories actually present in this scope. Current anchor excluded. */
    const areas = await this.prisma.$queryRaw<Array<{
      id: string; name: string; area_name: string | null; country_iso2: string | null;
      distance_km: number; reports: number;
    }>>`
      SELECT l.id::text, l.name, a.name AS area_name, co.iso2 AS country_iso2,
             ST_Distance(l.location, ${geog}) / 1000.0 AS distance_km,
             (SELECT count(*)::int FROM intel_reports r2
              WHERE r2.locality_id = l.id AND ${Prisma.raw(LIVE('r2'))}) AS reports
      FROM localities l
      LEFT JOIN administrative_areas a ON a.id = l.admin_area_id
      LEFT JOIN countries co ON co.id = l.country_id
      WHERE l.location IS NOT NULL
        ${anchor.localityId ? Prisma.sql`AND l.id <> ${anchor.localityId}::uuid` : Prisma.empty}
      ORDER BY l.location <-> ${geog}
      LIMIT 8`;

    const categories = await this.prisma.$queryRaw<Array<{ id: string; key: string; label: string; count: number }>>`
      SELECT c.id::text, c.key, c.label, count(*)::int AS count
      FROM intel_reports r
      JOIN intel_categories c ON c.id = r.category_id
      WHERE ${scopeWhere}
      GROUP BY c.id, c.key, c.label
      ORDER BY count DESC
      LIMIT 6`;

    const day = Date.now() - 24 * 3600e3;
    return {
      anchor,
      scope: { mode, radiusKm },
      stats: {
        total: items.length,
        last24h: items.filter((r) => r.published_at && new Date(r.published_at).getTime() >= day).length,
        developing: sections.incidents.length + sections.developing.length,
        verified: items.filter((r) => r.verification_status === 'VERIFIED').length,
      },
      sections,
      timeline,
      suggestions: { areas, categories },
      restricted: restrictedHere,
      /* Subscription shortcut — which geo entity the follow button targets
         (GeoTargetType enum values, matches POST /v1/social/geo/:type/:id/follow). */
      follow: anchor.localityId
        ? { type: 'LOCALITY' as const, id: anchor.localityId }
        : anchor.adminAreaId ? { type: 'ADMIN_AREA' as const, id: anchor.adminAreaId } : null,
    };
  }
}

export interface AnchorRow {
  locality_id: string | null; name: string;
  admin_area_id: string | null; area_name: string | null;
  country_id: string | null; country_name: string | null;
  lng: number; lat: number;
}

export interface AroundItemRow {
  id: string; public_ref: string; title: string | null; description: string;
  verification_status: string; incident_status: string | null; report_type: string;
  category_key: string | null; category_label: string | null;
  country_iso2: string | null; area_name: string | null; locality_name: string | null;
  locality_id: string | null; admin_area_id: string | null;
  lng: number; lat: number; distance_m: number; published_at: Date | null;
  confirmations: number; comments: number;
}
