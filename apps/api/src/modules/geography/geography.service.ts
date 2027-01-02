import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';
import { scoreCandidates, type ResolvedCandidate } from './resolve.logic';

export type GeoEntityType = 'COUNTRY' | 'ADMIN_AREA' | 'LOCALITY' | 'LANDMARK';

export interface GeoSearchHit {
  type: GeoEntityType;
  id: string;
  name: string;
  /** Display hierarchy — e.g. "Nigeria · Lagos · Lekki". */
  path: string[];
  population?: number | null;
  score: number;
}

interface RawHit {
  type: GeoEntityType;
  id: string;
  name: string;
  population: number | null;
  score: number;
}

@Injectable()
export class GeographyService {
  /**
   * Path cache — geo hierarchies are effectively static, and search
   * resolves pathOf() per hit (an N+1 of ~2-4 sequential queries each).
   * Bounded LRU-style map keeps repeat hits at zero queries.
   */
  private readonly pathCache = new Map<string, string[]>();
  private static readonly PATH_CACHE_MAX = 2000;

  constructor(private readonly prisma: PrismaService) {}

  // ------------------------------------------------------------------
  // Progressive selector endpoints
  // ------------------------------------------------------------------

  listCountries() {
    return this.prisma.country.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: {
        id: true, iso2: true, iso3: true, name: true,
        continent: true, population: true, geonameId: true,
      },
    });
  }

  async listAdminAreas(countryId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.administrativeArea, q, {
      where: { countryId },
      select: {
        id: true, name: true, code: true, isoCode: true, level: true,
        parentId: true, createdAt: true,
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /** Children of an admin area — next level down, then localities if leaf. */
  async children(adminAreaId: string, q: CursorQueryDto) {
    const area = await this.prisma.administrativeArea.findUnique({
      where: { id: adminAreaId },
      select: { id: true },
    });
    if (!area) throw new NotFoundException('Administrative area not found');
    const childCount = await this.prisma.administrativeArea.count({
      where: { parentId: adminAreaId },
    });
    if (childCount > 0) {
      const page = await paginateById(this.prisma.administrativeArea, q, {
        where: { parentId: adminAreaId },
        select: {
          id: true, name: true, code: true, isoCode: true, level: true, createdAt: true,
        },
      });
      return { kind: 'ADMIN_AREA' as const, items: page.items, meta: { nextCursor: page.nextCursor } };
    }
    const page = await paginateById(this.prisma.locality, q, {
      where: { adminAreaId },
      select: {
        id: true, name: true, kind: true, featureCode: true,
        population: true, timezone: true, createdAt: true,
      },
    });
    return { kind: 'LOCALITY' as const, items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async listLocalities(adminAreaId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.locality, q, {
      where: { adminAreaId },
      select: {
        id: true, name: true, kind: true, adminAreaId: true,
        population: true, timezone: true, createdAt: true,
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  listLandmarks(localityId: string) {
    return this.prisma.landmark.findMany({
      where: { localityId },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, kind: true, featureCode: true },
    });
  }

  // ------------------------------------------------------------------
  // Hierarchy
  // ------------------------------------------------------------------

  /**
   * Full ancestor path for any geo entity, top-down:
   * [country, admin1, …, adminN, locality?].
   */
  async pathOf(type: GeoEntityType, id: string): Promise<string[]> {
    const key = `${type}:${id}`;
    const hit = this.pathCache.get(key);
    if (hit) {
      // Refresh recency (LRU touch) — delete+set moves it to the tail.
      this.pathCache.delete(key);
      this.pathCache.set(key, hit);
      return hit;
    }
    const path = await this.computePathOf(type, id);
    if (this.pathCache.size >= GeographyService.PATH_CACHE_MAX) {
      this.pathCache.delete(this.pathCache.keys().next().value!);
    }
    this.pathCache.set(key, path);
    return path;
  }

  private async computePathOf(type: GeoEntityType, id: string): Promise<string[]> {
    if (type === 'COUNTRY') {
      const c = await this.prisma.country.findUnique({ where: { id }, select: { name: true } });
      return c ? [c.name] : [];
    }
    if (type === 'LOCALITY') {
      const l = await this.prisma.locality.findUnique({
        where: { id },
        select: { name: true, adminAreaId: true, country: { select: { name: true } } },
      });
      if (!l) return [];
      const areaPath = l.adminAreaId ? await this.adminPath(l.adminAreaId) : [];
      return [l.country.name, ...areaPath, l.name];
    }
    if (type === 'LANDMARK') {
      const l = await this.prisma.landmark.findUnique({
        where: { id },
        select: {
          name: true, adminAreaId: true,
          locality: { select: { name: true, country: { select: { name: true } } } },
        },
      });
      if (!l) return [];
      const areaPath = l.adminAreaId ? await this.adminPath(l.adminAreaId) : [];
      return [
        ...(l.locality ? [l.locality.country.name, ...areaPath, l.locality.name] : areaPath),
        l.name,
      ];
    }
    // ADMIN_AREA
    const area = await this.prisma.administrativeArea.findUnique({
      where: { id },
      select: { country: { select: { name: true } } },
    });
    if (!area) return [];
    return [area.country.name, ...(await this.adminPath(id))];
  }

  /** Recursive CTE — walks admin-area parent chain, returns top-down names. */
  private async adminPath(id: string): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ name: string; depth: number }>>`
      WITH RECURSIVE chain AS (
        SELECT id, parent_id, name, 0 AS depth
        FROM administrative_areas WHERE id = ${id}::uuid
        UNION ALL
        SELECT a.id, a.parent_id, a.name, c.depth + 1
        FROM administrative_areas a
        JOIN chain c ON c.parent_id = a.id
      )
      SELECT name, depth FROM chain ORDER BY depth DESC`;
    return rows.map((r) => r.name);
  }

  // ------------------------------------------------------------------
  // Search + resolution
  // ------------------------------------------------------------------

  /**
   * Unified name search across every geo level — direct names and
   * aliases, ranked by match quality + population.
   */
  async search(q: string, limit = 15): Promise<GeoSearchHit[]> {
    const hits = await this.prisma.$queryRaw<RawHit[]>`
      SELECT t.* FROM (
        SELECT 'COUNTRY' AS type, c.id, c.name, c.population,
               similarity(c.name, ${q}) + 0.5 AS score
        FROM countries c
        WHERE c.is_active AND (c.name ILIKE ${'%' + q + '%'}
              OR c.iso2 ILIKE ${q} OR c.iso3 ILIKE ${q})
        UNION ALL
        SELECT 'ADMIN_AREA', a.id, a.name, a.population,
               similarity(a.name, ${q}) + 0.3
        FROM administrative_areas a
        WHERE a.name ILIKE ${'%' + q + '%'}
        UNION ALL
        SELECT 'LOCALITY', l.id, l.name, l.population,
               similarity(l.name, ${q}) + LEAST(COALESCE(l.population,0)/5000000.0, 0.4)
        FROM localities l
        WHERE l.name ILIKE ${'%' + q + '%'}
        UNION ALL
        SELECT 'LANDMARK', m.id, m.name, NULL::int, similarity(m.name, ${q})
        FROM landmarks m
        WHERE m.name ILIKE ${'%' + q + '%'}
        UNION ALL
        SELECT CASE ga.target_type::text WHEN 'COUNTRY' THEN 'COUNTRY'
               WHEN 'ADMIN_AREA' THEN 'ADMIN_AREA' ELSE 'LOCALITY' END,
               COALESCE(ga.country_id, ga.admin_area_id, ga.locality_id),
               ga.alias, NULL::int, similarity(ga.alias, ${q}) + 0.15
        FROM geographic_aliases ga
        WHERE ga.alias ILIKE ${'%' + q + '%'}
      ) t
      WHERE t.id IS NOT NULL
      ORDER BY score DESC
      LIMIT ${limit * 3}`;

    // Collapse duplicate entities reached via multiple aliases and
    // same-name rows (e.g. hand-seeded vs imported duplicates).
    const seen = new Set<string>();
    const unique: RawHit[] = [];
    for (const h of hits) {
      const key = `${h.type}:${h.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(h);
      if (unique.length >= limit) break;
    }

    const withPaths = await Promise.all(
      unique.map(async (h) => ({ ...h, path: await this.pathOf(h.type, h.id) })),
    );
    const displaySeen = new Set<string>();
    return withPaths.filter((h) => {
      const key = `${h.type}|${h.name}|${h.path.join('>')}`;
      if (displaySeen.has(key)) return false;
      displaySeen.add(key);
      return true;
    });
  }

  /**
   * Resolve free-text like "Lekki Phase One, Lagos" into ranked,
   * fully-pathed candidates. Ambiguous input returns multiple candidates
   * rather than guessing.
   */
  async resolve(text: string): Promise<{ resolved: ResolvedCandidate[]; ambiguous: boolean }> {
    const parts = text
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return { resolved: [], ambiguous: false };

    // The leftmost part is the most specific entity; wider parts provide
    // disambiguating ancestor context. If the full needle misses (e.g.
    // "Lekki Phase One"), drop trailing words until something matches.
    const needleWords = parts[0].split(/\s+/).filter(Boolean);
    let hits: GeoSearchHit[] = [];
    for (let len = needleWords.length; len >= 1 && hits.length === 0; len--) {
      hits = await this.search(needleWords.slice(0, len).join(' '), 8);
    }
    const scored = scoreCandidates(parts, hits);
    if (scored.length === 0) return { resolved: [], ambiguous: true };
    const ambiguous =
      scored.length > 1 && scored[0].score - scored[1].score < 15;
    return { resolved: scored.slice(0, 5), ambiguous };
  }

  // ------------------------------------------------------------------
  // Privacy — representative points
  // ------------------------------------------------------------------

  /**
   * Privacy-preserving location for a report: the centroid of the chosen
   * locality/area. Users never have to expose precise GPS.
   */
  async representativePoint(opts: {
    localityId?: string;
    adminAreaId?: string;
    countryId?: string;
    landmarkId?: string;
  }) {
    if (opts.countryId) {
      const [row] = await this.prisma.$queryRaw<
        Array<{ lng: number; lat: number }>
      >`SELECT ST_X(ST_Centroid(boundary::geometry)) AS lng,
               ST_Y(ST_Centroid(boundary::geometry)) AS lat
        FROM countries WHERE id = ${opts.countryId}::uuid
        AND boundary IS NOT NULL`;
      if (row) return { lng: row.lng, lat: row.lat, source: 'COUNTRY_CENTROID' };
      // Many countries have no imported boundary — fall back to the
      // centroid of their admin-area centres / locality points.
      const [fallback] = await this.prisma.$queryRaw<
        Array<{ lng: number; lat: number }>
      >`WITH pts AS (
          SELECT COALESCE(a.center::geometry,
                   ST_Centroid(a.boundary::geometry)) AS g
          FROM administrative_areas a
          WHERE a.country_id = ${opts.countryId}::uuid
            AND (a.center IS NOT NULL OR a.boundary IS NOT NULL)
          UNION ALL
          SELECT l.location::geometry FROM localities l
          WHERE l.country_id = ${opts.countryId}::uuid AND l.location IS NOT NULL
        )
        SELECT ST_X(ST_Centroid(ST_Collect(g))) AS lng,
               ST_Y(ST_Centroid(ST_Collect(g))) AS lat
        FROM pts`;
      if (fallback?.lng != null) {
        return { lng: fallback.lng, lat: fallback.lat, source: 'COUNTRY_CHILD_CENTROID' };
      }
      throw new NotFoundException('Country not found or has no geometry');
    }
    if (opts.landmarkId) {
      const [row] = await this.prisma.$queryRaw<
        Array<{ lng: number; lat: number }>
      >`SELECT ST_X(location::geometry) AS lng, ST_Y(location::geometry) AS lat
        FROM landmarks WHERE id = ${opts.landmarkId}::uuid AND location IS NOT NULL`;
      if (row) return { lng: row.lng, lat: row.lat, source: 'LANDMARK_POINT' };
      throw new NotFoundException('Landmark not found or has no location');
    }
    if (opts.localityId) {
      const [row] = await this.prisma.$queryRaw<
        Array<{ lng: number; lat: number }>
      >`SELECT ST_X(location::geometry) AS lng, ST_Y(location::geometry) AS lat
        FROM localities WHERE id = ${opts.localityId}::uuid AND location IS NOT NULL`;
      if (row) return { lng: row.lng, lat: row.lat, source: 'LOCALITY_CENTROID' };
      throw new NotFoundException('Locality not found or has no location');
    }
    if (opts.adminAreaId) {
      const [row] = await this.prisma.$queryRaw<
        Array<{ lng: number; lat: number }>
      >`SELECT ST_X(COALESCE(center::geometry,
             ST_Centroid(boundary::geometry))) AS lng,
               ST_Y(COALESCE(center::geometry,
             ST_Centroid(boundary::geometry))) AS lat
        FROM administrative_areas WHERE id = ${opts.adminAreaId}::uuid
        AND (center IS NOT NULL OR boundary IS NOT NULL)`;
      if (row) return { lng: row.lng, lat: row.lat, source: 'AREA_CENTROID' };
      throw new NotFoundException('Area not found or has no geometry');
    }
    throw new NotFoundException('Provide localityId, adminAreaId, countryId or landmarkId');
  }
}
