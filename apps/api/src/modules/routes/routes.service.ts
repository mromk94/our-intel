import {
  BadRequestException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { User } from '@prisma/client';
import { Prisma } from '@prisma/client';
import type { AppConfig } from '../../config/configuration';
import { PrismaService } from '../../prisma/prisma.service';
import { DiplomaticService } from '../diplomatic/diplomatic.service';
import { RoutingService, type ComputedRoute, type RoutePoint } from './routing.provider';

/** An analysis endpoint — raw coordinates or a resolvable place/follow. */
export type RouteEndpoint =
  | { kind: 'point'; lat: number; lng: number; label?: string }
  | { kind: 'locality'; localityId: string }
  | { kind: 'adminArea'; adminAreaId: string }
  | { kind: 'landmark'; landmarkId: string }
  | { kind: 'geoFollow'; geoFollowId: string };

export interface AnalyzeInput {
  /** Analyze a saved route — overrides origin/destination/corridor. */
  routeId?: string;
  origin?: RouteEndpoint;
  destination?: RouteEndpoint;
  corridorKm?: number;
  /** Restrict findings to these category keys. */
  categoryKeys?: string[];
  /** Include OUTDATED/RESOLVED findings in the list (they never score). */
  includeStale?: boolean;
}

export interface AnalyzeOptions {
  /**
   * Caller may see full-precision geometry. First-party users always pass
   * true (it's their own route); agents only when the connection holds
   * locations:precise — otherwise geometry is snapped to ~100m.
   */
  precise: boolean;
}

interface ResolvedEndpoint extends RoutePoint {
  resolution: 'precise' | 'place';
}

interface FindingRow {
  id: string; public_ref: string; title: string | null; description: string;
  verification_status: string; incident_status: string | null;
  category_key: string | null; category_label: string | null;
  country_iso2: string | null; area_name: string | null; locality_name: string | null;
  lng: number; lat: number; distance_m: number;
  published_at: Date | null; updated_at: Date;
  confirmations: number; conflicting_accounts: number; contradicting_sources: number;
}

/**
 * Incident-kind detection — keyword heuristics over title+description
 * with the category as fallback. Deliberately conservative: a report we
 * can't classify is 'other', never a guessed severity claim.
 */
const KIND_RULES: { kind: string; severity: 'HIGH' | 'MEDIUM'; re: RegExp }[] = [
  { kind: 'flooding', severity: 'HIGH', re: /\bflood|waterlog|submerg|overflow/i },
  { kind: 'road_closure', severity: 'HIGH', re: /road closed|closure|blocked|blockade|shut (down|the road)|diversion/i },
  { kind: 'protest', severity: 'HIGH', re: /protest|demonstration|march|unrest|strike action|rally/i },
  { kind: 'accident', severity: 'HIGH', re: /accident|crash|collision|pile[- ]?up|overturn/i },
  { kind: 'security', severity: 'HIGH', re: /shoot|armed|kidnap|robber|attack|threat|gunmen|explosion/i },
  { kind: 'infrastructure', severity: 'MEDIUM', re: /power|transformer|outage|blackout|water main|bridge|roadwork|construction|sinkhole/i },
  { kind: 'traffic', severity: 'MEDIUM', re: /traffic|gridlock|congestion|gridlocked/i },
];

const CATEGORY_KIND: Record<string, { kind: string; severity: 'HIGH' | 'MEDIUM' | 'LOW' }> = {
  emergency: { kind: 'emergency', severity: 'HIGH' },
  security: { kind: 'security', severity: 'HIGH' },
  traffic: { kind: 'traffic', severity: 'MEDIUM' },
  weather: { kind: 'weather', severity: 'MEDIUM' },
  infrastructure: { kind: 'infrastructure', severity: 'MEDIUM' },
  public_activity: { kind: 'public_activity', severity: 'MEDIUM' },
  environment: { kind: 'environment', severity: 'LOW' },
};

const IMPACT_NOTES: Record<string, string> = {
  flooding: 'Possible flooding on or near the route — standing water risk',
  road_closure: 'Road closure or blockage reported on or near the route',
  protest: 'Protest or gathering reported — expect congestion or closures',
  accident: 'Accident reported — possible lane obstruction and delays',
  security: 'Security incident reported — consider avoiding the corridor',
  infrastructure: 'Infrastructure disruption — power, road or utility works',
  traffic: 'Heavy traffic conditions reported',
  emergency: 'Emergency situation reported near the route',
  weather: 'Weather conditions may affect travel',
  public_activity: 'Public event may affect traffic flow',
  environment: 'Environmental condition reported nearby',
  other: 'Relevant report inside the route corridor',
};

@Injectable()
export class RoutesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly routing: RoutingService,
    private readonly diplomatic: DiplomaticService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  /* ------------------------------------------------------------------
   * Saved routes — the user's own corridors.
   * ------------------------------------------------------------------ */
  async listSaved(userId: string) {
    const items = await this.prisma.savedRoute.findMany({
      where: { userId }, orderBy: { updatedAt: 'desc' },
      select: {
        id: true, name: true, originLabel: true, destLabel: true,
        originLat: true, originLng: true, destLat: true, destLng: true,
        corridorKm: true, waypoints: true, updatedAt: true,
      },
    });
    return { items };
  }

  async save(userId: string, input: {
    name: string; originLabel?: string; destLabel?: string;
    originLat: number; originLng: number; destLat: number; destLng: number;
    waypoints?: [number, number][]; corridorKm?: number;
  }) {
    this.assertCoord(input.originLat, input.originLng, 'origin');
    this.assertCoord(input.destLat, input.destLng, 'destination');
    const name = input.name.trim();
    if (name.length < 2 || name.length > 120) {
      throw new BadRequestException('Route name must be 2–120 characters');
    }
    const count = await this.prisma.savedRoute.count({ where: { userId } });
    if (count >= 50) throw new BadRequestException('Saved-route limit reached (50)');
    return this.prisma.savedRoute.create({
      data: {
        userId, name,
        originLabel: input.originLabel, destLabel: input.destLabel,
        originLat: input.originLat, originLng: input.originLng,
        destLat: input.destLat, destLng: input.destLng,
        waypoints: input.waypoints ?? Prisma.JsonNull,
        corridorKm: input.corridorKm ?? 2,
      },
    });
  }

  async remove(userId: string, routeId: string) {
    const row = await this.prisma.savedRoute.findUnique({ where: { id: routeId } });
    if (!row || row.userId !== userId) throw new NotFoundException('Saved route not found');
    await this.prisma.savedRoute.delete({ where: { id: routeId } });
    return { removed: true };
  }

  /* ------------------------------------------------------------------
   * Corridor intelligence.
   * ------------------------------------------------------------------ */

  /**
   * The full pipeline: resolve endpoints → compute route → sweep the
   * corridor → classify findings → disruption rollup. Every field the
   * response can't honestly provide says so (durationS null, provider
   * 'straight-line', alternatives null).
   */
  async analyze(user: User, input: AnalyzeInput, opts: AnalyzeOptions) {
    const cfg = this.config.get('routing', { infer: true });
    const { origin, destination, waypoints, corridorKm, inheritedFrom } =
      await this.resolveEndpoints(user, input);

    const corridor = Math.min(
      cfg.maxCorridorKm,
      Math.max(0.5, input.corridorKm ?? corridorKm ?? cfg.defaultCorridorKm),
    );
    const route = await this.routing.route([origin, destination, ...waypoints.slice(0, 24)]);
    const findings = await this.corridorFindings(user, route, corridor, input);

    const staleHours = cfg.staleHours;
    const now = Date.now();
    const classified = findings.map((f) => this.classify(f, now, staleHours));
    const active = classified.filter((f) => !f.stale && !f.resolved);
    const visible = input.includeStale ? classified : classified.filter((f) => !f.stale);

    const disruption = this.rollup(active);
    const geometry = opts.precise
      ? route.geometry
      : route.geometry.map(([lng, lat]) => [
          Math.round(lng * 1000) / 1000, Math.round(lat * 1000) / 1000,
        ] as [number, number]);

    return {
      route: {
        provider: route.provider,
        distanceM: Math.round(route.distanceM),
        durationS: route.durationS,
        geometry,
        generalized: !opts.precise,
        alternatives: (route.alternatives ?? []).map((a) => ({
          distanceM: Math.round(a.distanceM), durationS: a.durationS,
          geometry: opts.precise
            ? a.geometry
            : a.geometry.map(([lng, lat]) => [
                Math.round(lng * 1000) / 1000, Math.round(lat * 1000) / 1000,
              ] as [number, number]),
        })),
        liveTraffic: route.liveTraffic,
        degraded: route.degraded ?? false,
        note: route.note,
      },
      endpoints: {
        origin: { ...this.trimEndpoint(origin, opts.precise), resolution: origin.resolution },
        destination: { ...this.trimEndpoint(destination, opts.precise), resolution: destination.resolution },
        savedRouteId: inheritedFrom ?? null,
      },
      corridor: { radiusKm: corridor, findingsScanned: classified.length },
      summary: {
        disruption,
        activeFindings: active.length,
        bySeverity: {
          high: active.filter((f) => f.severity === 'HIGH').length,
          medium: active.filter((f) => f.severity === 'MEDIUM').length,
          low: active.filter((f) => f.severity === 'LOW').length,
        },
      },
      findings: visible,
      disclaimer:
        'Findings come from OUR INTEL reports — this is not live traffic data. ' +
        'Verification labels distinguish platform-confirmed, corroborated, unverified, resolved and conflicting reports.',
    };
  }

  private trimEndpoint(p: ResolvedEndpoint, precise: boolean) {
    return precise
      ? { lat: p.lat, lng: p.lng, label: p.label ?? null }
      : { lat: Math.round(p.lat * 1000) / 1000, lng: Math.round(p.lng * 1000) / 1000, label: p.label ?? null };
  }

  /* ---------- endpoint resolution ---------- */

  private async resolveEndpoints(user: User, input: AnalyzeInput) {
    if (input.routeId) {
      const saved = await this.prisma.savedRoute.findUnique({ where: { id: input.routeId } });
      if (!saved || saved.userId !== user.id) throw new NotFoundException('Saved route not found');
      return {
        origin: { lat: saved.originLat, lng: saved.originLng, label: saved.originLabel ?? undefined, resolution: 'precise' as const },
        destination: { lat: saved.destLat, lng: saved.destLng, label: saved.destLabel ?? undefined, resolution: 'precise' as const },
        waypoints: (saved.waypoints as [number, number][] | null ?? []).map(([lng, lat]) => ({ lat, lng, resolution: 'precise' as const })),
        corridorKm: saved.corridorKm,
        inheritedFrom: saved.id,
      };
    }
    if (!input.origin || !input.destination) {
      throw new BadRequestException('Provide routeId or both origin and destination');
    }
    const [origin, destination] = await Promise.all([
      this.resolveEndpoint(user, input.origin),
      this.resolveEndpoint(user, input.destination),
    ]);
    return { origin, destination, waypoints: [] as ResolvedEndpoint[], corridorKm: undefined, inheritedFrom: undefined };
  }

  private async resolveEndpoint(user: User, e: RouteEndpoint): Promise<ResolvedEndpoint> {
    if (e.kind === 'point') {
      this.assertCoord(e.lat, e.lng, 'point');
      return { lat: e.lat, lng: e.lng, label: e.label, resolution: 'precise' };
    }
    if (e.kind === 'locality' || e.kind === 'adminArea' || e.kind === 'landmark') {
      return this.placeCentroid(
        e.kind === 'locality' ? e.localityId : e.kind === 'adminArea' ? e.adminAreaId : e.landmarkId,
        e.kind,
      );
    }
    // geoFollow — the user's own saved/followed location
    const follow = await this.prisma.geoFollow.findUnique({ where: { id: e.geoFollowId } });
    if (!follow || follow.userId !== user.id) throw new NotFoundException('Saved location not found');
    const id = follow.localityId ?? follow.adminAreaId ?? follow.landmarkId;
    if (!id) throw new BadRequestException('Followed country is too coarse for a route endpoint');
    return this.placeCentroid(
      id,
      follow.localityId ? 'locality' : follow.adminAreaId ? 'adminArea' : 'landmark',
    );
  }

  private async placeCentroid(id: string, kind: 'locality' | 'adminArea' | 'landmark'): Promise<ResolvedEndpoint> {
    const sql = {
      locality: Prisma.sql`SELECT name, ST_X(location::geometry) AS lng, ST_Y(location::geometry) AS lat FROM localities WHERE id = ${id}::uuid`,
      adminArea: Prisma.sql`SELECT name, ST_X(center::geometry) AS lng, ST_Y(center::geometry) AS lat FROM administrative_areas WHERE id = ${id}::uuid`,
      landmark: Prisma.sql`SELECT name, ST_X(location::geometry) AS lng, ST_Y(location::geometry) AS lat FROM landmarks WHERE id = ${id}::uuid`,
    }[kind];
    const rows = await this.prisma.$queryRaw<{ name: string; lng: number | null; lat: number | null }[]>(sql);
    const row = rows[0];
    if (!row) throw new NotFoundException(`${kind} not found`);
    if (row.lat == null || row.lng == null) {
      throw new BadRequestException(`${kind} '${row.name}' has no centroid — enter coordinates instead`);
    }
    return { lat: row.lat, lng: row.lng, label: row.name, resolution: 'place' };
  }

  private assertCoord(lat: number, lng: number, which: string) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)
      || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw new BadRequestException(`${which} must be valid lat/lng`);
    }
  }

  /* ---------- corridor query ---------- */

  private async corridorFindings(
    user: User, route: ComputedRoute, corridorKm: number, input: AnalyzeInput,
  ): Promise<FindingRow[]> {
    if (route.geometry.length < 2) {
      throw new BadRequestException('Route produced no geometry to sweep');
    }
    const restricted = await this.diplomatic.restrictedCountryIds(user);
    const line = `LINESTRING(${route.geometry.map(([lng, lat]) => `${lng} ${lat}`).join(', ')})`;
    const corridorM = corridorKm * 1000;
    const categories = (input.categoryKeys ?? []).filter((k) => /^[a-z_]{1,40}$/.test(k));

    return this.prisma.$queryRaw<FindingRow[]>`
      SELECT r.id, r.public_ref, r.title, left(r.description, 240) AS description,
             r.verification_status, r.incident_status,
             c.key AS category_key, c.label AS category_label,
             co.iso2 AS country_iso2, a.name AS area_name, l.name AS locality_name,
             ST_X(r.public_location::geometry) AS lng,
             ST_Y(r.public_location::geometry) AS lat,
             ST_Distance(r.public_location, route.g)::float AS distance_m,
             r.published_at, r.updated_at,
             coalesce(cf.total, 0)::int AS confirmations,
             coalesce(cf.conflicting, 0)::int AS conflicting_accounts,
             coalesce(src.contradicts, 0)::int AS contradicting_sources
      FROM intel_reports r
      CROSS JOIN (SELECT ST_GeogFromText(${line}) AS g) route
      LEFT JOIN intel_categories c ON c.id = r.category_id
      LEFT JOIN countries co ON co.id = r.country_id
      LEFT JOIN administrative_areas a ON a.id = r.admin_area_id
      LEFT JOIN localities l ON l.id = r.locality_id
      LEFT JOIN (
        SELECT report_id, count(*) AS total,
               count(*) FILTER (WHERE type = 'CONFLICTING_ACCOUNT') AS conflicting
        FROM intel_confirmations GROUP BY report_id
      ) cf ON cf.report_id = r.id
      LEFT JOIN (
        SELECT report_id, count(*) AS contradicts
        FROM independent_sources WHERE relationship = 'CONTRADICTS' GROUP BY report_id
      ) src ON src.report_id = r.id
      WHERE r.lifecycle IN ('PUBLISHED', 'UPDATED', 'CORRECTED')
        AND r.deleted_at IS NULL
        AND ST_DWithin(r.public_location, route.g, ${corridorM})
        ${restricted.length ? Prisma.sql`AND r.country_id <> ALL(${restricted}::uuid[])` : Prisma.empty}
        ${categories.length ? Prisma.sql`AND c.key = ANY(${categories}::text[])` : Prisma.empty}
      ORDER BY distance_m ASC
      LIMIT 200`;
  }

  /* ---------- classification ---------- */

  private classify(f: FindingRow, now: number, staleHours: number) {
    const text = `${f.title ?? ''} ${f.description ?? ''}`;
    const rule = KIND_RULES.find((r) => r.re.test(text));
    const cat = CATEGORY_KIND[f.category_key ?? ''] ?? { kind: 'other', severity: 'LOW' as const };
    const kind = rule?.kind ?? cat.kind;
    const severity = rule?.severity ?? cat.severity;

    const ageHours = f.published_at ? (now - f.published_at.getTime()) / 3_600_000 : Infinity;
    const resolved = f.incident_status === 'RESOLVED' || f.incident_status === 'CLOSED';
    const stale = ageHours > staleHours;
    const conflicting = f.conflicting_accounts > 0 || f.contradicting_sources > 0;

    const signals: string[] = [f.verification_status];
    if (resolved) signals.push('RESOLVED');
    if (stale) signals.push('OUTDATED');
    if (conflicting) signals.push('CONFLICTING');

    const proximity = f.distance_m <= 250 ? 'ON_ROUTE' : f.distance_m <= 1000 ? 'ADJACENT' : 'NEARBY';

    return {
      reportId: f.id,
      publicRef: f.public_ref,
      title: f.title,
      excerpt: f.description,
      kind,
      category: f.category_key ? { key: f.category_key, label: f.category_label } : null,
      location: {
        lat: Math.round(f.lat * 10000) / 10000,
        lng: Math.round(f.lng * 10000) / 10000,
        area: f.area_name, locality: f.locality_name, country: f.country_iso2,
      },
      distanceFromRouteM: Math.round(f.distance_m),
      proximity,
      severity,
      verificationStatus: f.verification_status,
      incidentStatus: f.incident_status,
      signals,
      independentReports: f.confirmations,
      ageHours: Number.isFinite(ageHours) ? Math.round(ageHours * 10) / 10 : null,
      lastActivityAt: f.updated_at,
      resolved, stale, conflicting,
      impactNote: IMPACT_NOTES[kind] ?? IMPACT_NOTES.other,
    };
  }

  private rollup(active: ReturnType<RoutesService['classify']>[]) {
    const onRoute = active.filter((f) => f.proximity === 'ON_ROUTE');
    if (onRoute.some((f) => f.severity === 'HIGH')) return 'SEVERE' as const;
    if (active.some((f) => f.severity === 'HIGH')
      || active.filter((f) => f.severity === 'MEDIUM').length >= 2) return 'SIGNIFICANT' as const;
    if (active.length > 0) return 'MINOR' as const;
    return 'CLEAR' as const;
  }
}
