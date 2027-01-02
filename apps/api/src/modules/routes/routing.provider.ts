import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';

/** A geographic point — [lng, lat] ordering is used on the wire (GeoJSON). */
export interface RoutePoint {
  lat: number;
  lng: number;
  label?: string;
}

export interface AlternativeRoute {
  geometry: [number, number][];
  distanceM: number;
  durationS: number | null;
}

export interface ComputedRoute {
  /** Which engine produced the geometry — disclosed, never implied. */
  provider: 'osrm' | 'straight-line';
  /** [lng, lat] polyline. */
  geometry: [number, number][];
  distanceM: number;
  /** Null when the engine gave none — never estimated silently. */
  durationS: number | null;
  alternatives: AlternativeRoute[] | null;
  /** The platform integrates NO live-traffic provider today. */
  liveTraffic: false;
  /** True when a configured engine failed and geometry was estimated. */
  degraded?: boolean;
  note?: string;
}

export interface RoutingProvider {
  route(waypoints: RoutePoint[], timeoutMs: number): Promise<ComputedRoute>;
}

const haversineM = (a: RoutePoint, b: RoutePoint): number => {
  const R = 6_371_000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};

/**
 * Geometry fallback — subdivides each leg into ~5km steps so corridor
 * queries still sweep a plausible path. Honest by construction: the
 * response says it is NOT road geometry.
 */
export class StraightLineRoutingProvider implements RoutingProvider {
  route(waypoints: RoutePoint[]): Promise<ComputedRoute> {
    const geometry: [number, number][] = [];
    let distanceM = 0;
    for (let i = 0; i + 1 < waypoints.length; i++) {
      const a = waypoints[i];
      const b = waypoints[i + 1];
      const leg = haversineM(a, b);
      distanceM += leg;
      const steps = Math.max(1, Math.ceil(leg / 5000));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        geometry.push([a.lng + (b.lng - a.lng) * t, a.lat + (b.lat - a.lat) * t]);
      }
    }
    const last = waypoints[waypoints.length - 1];
    geometry.push([last.lng, last.lat]);
    return Promise.resolve({
      provider: 'straight-line',
      geometry,
      distanceM,
      durationS: null,
      alternatives: null,
      liveTraffic: false,
      note: 'Straight-line estimate — no routing engine is configured, so this is a corridor through the waypoints, not road geometry.',
    });
  }
}

interface OsrmRoute {
  distance?: number;
  duration?: number;
  geometry?: { coordinates?: [number, number][] };
}

/** OSRM-compatible engine — public demo server or self-hosted. */
export class OsrmRoutingProvider implements RoutingProvider {
  constructor(private readonly baseUrl: string) {}

  async route(waypoints: RoutePoint[], timeoutMs: number): Promise<ComputedRoute> {
    const coords = waypoints.map((w) => `${w.lng},${w.lat}`).join(';');
    const url =
      `${this.baseUrl.replace(/\/$/, '')}/route/v1/driving/${coords}` +
      `?overview=full&geometries=geojson&alternatives=true&steps=false`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`OSRM ${res.status}`);
      const body = (await res.json()) as { code?: string; routes?: OsrmRoute[] };
      const routes = body.routes ?? [];
      if (body.code !== 'Ok' || routes.length === 0) {
        throw new Error(`OSRM ${body.code ?? 'NoRoute'}`);
      }
      const [primary, ...alts] = routes;
      return {
        provider: 'osrm',
        geometry: primary.geometry?.coordinates ?? [],
        distanceM: primary.distance ?? 0,
        durationS: primary.duration ?? null,
        alternatives: alts.length
          ? alts.map((r) => ({
              geometry: r.geometry?.coordinates ?? [],
              distanceM: r.distance ?? 0,
              durationS: r.duration ?? null,
            }))
          : null,
        liveTraffic: false,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Provider selection — OSRM when configured, straight-line otherwise.
 * An OSRM failure degrades to the estimate (flagged) rather than failing
 * the analysis: the corridor findings are still worth having.
 */
@Injectable()
export class RoutingService {
  private readonly logger = new Logger(RoutingService.name);
  private readonly osrm: OsrmRoutingProvider | null;
  private readonly direct = new StraightLineRoutingProvider();
  readonly timeoutMs: number;

  constructor(config: ConfigService<AppConfig, true>) {
    const url = config.get('routing.osrmUrl', { infer: true });
    this.osrm = url ? new OsrmRoutingProvider(url) : null;
    this.timeoutMs = config.get('routing.timeoutMs', { infer: true });
  }

  async route(waypoints: RoutePoint[]): Promise<ComputedRoute> {
    if (!this.osrm) return this.direct.route(waypoints);
    try {
      return await this.osrm.route(waypoints, this.timeoutMs);
    } catch (err) {
      this.logger.warn(
        `routing engine failed (${err instanceof Error ? err.message : err}) — straight-line fallback`,
      );
      const fallback = await this.direct.route(waypoints);
      return { ...fallback, degraded: true, note: 'Routing engine unreachable — ' + (fallback.note ?? '') };
    }
  }
}
