import { BadRequestException, NotFoundException } from '@nestjs/common';
import { RoutesService } from './routes.service';
import { RoutingService, StraightLineRoutingProvider } from './routing.provider';

/**
 * CONNECT-09 — route intelligence. The corridor SQL is exercised live; this
 * suite pins the service contract: endpoint resolution and privacy gating,
 * routing provider honesty (never claims live traffic), classification
 * labels (VERIFIED/CORROBORATED/UNVERIFIED/RESOLVED/OUTDATED/CONFLICTING),
 * severity + proximity + disruption rollup.
 */
describe('RoutesService', () => {
  const USER: any = { id: 'u1', handle: 'user.one' };

  const cfg = (over: Record<string, unknown> = {}) => ({
    get: (key: string) =>
      key === 'routing'
        ? {
            osrmUrl: '', timeoutMs: 5000, maxCorridorKm: 15,
            defaultCorridorKm: 2, staleHours: 96, ...over,
          }
        : undefined,
  });

  const prisma: any = {
    savedRoute: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0), create: jest.fn(), delete: jest.fn() },
    geoFollow: { findUnique: jest.fn().mockResolvedValue(null) },
    $queryRaw: jest.fn(),
  };
  const routing: any = { route: jest.fn() };
  const diplomatic: any = { restrictedCountryIds: jest.fn().mockResolvedValue([]) };
  const svc = new RoutesService(prisma, routing, diplomatic, cfg() as any);

  const NOW = Date.now();
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'r1', public_ref: 'OI-1', title: 'Flash flood on Third Mainland Bridge',
    description: 'Road blocked by floodwater near Adeniji.', verification_status: 'UNVERIFIED',
    incident_status: 'DEVELOPING', category_key: 'traffic', category_label: 'Traffic',
    country_iso2: 'NG', area_name: 'Lagos Island', locality_name: 'Adeniji',
    lng: 3.42, lat: 6.49, distance_m: 120,
    published_at: new Date(NOW - 2 * 3_600_000), updated_at: new Date(NOW),
    confirmations: 0, conflicting_accounts: 0, contradicting_sources: 0,
    ...over,
  } as any);

  const LINE = { provider: 'straight-line', geometry: [[3.40, 6.45], [3.44, 6.50]] as [number, number][], distanceM: 5500, durationS: null, alternatives: null, liveTraffic: false as const, note: 'Straight-line estimate.' };

  beforeEach(() => {
    jest.clearAllMocks();
    diplomatic.restrictedCountryIds.mockResolvedValue([]);
    routing.route.mockResolvedValue(LINE);
    prisma.$queryRaw.mockResolvedValue([]);
  });

  const analyze = (input: any, opts: any = { precise: true }) => svc.analyze(USER, input, opts);
  const points = { origin: { kind: 'point', lat: 6.45, lng: 3.40 }, destination: { kind: 'point', lat: 6.50, lng: 3.44 } };

  describe('endpoint resolution', () => {
    it('requires routeId or both endpoints', async () => {
      await expect(analyze({})).rejects.toThrow(BadRequestException);
      await expect(analyze({ origin: points.origin })).rejects.toThrow(BadRequestException);
    });
    it('rejects impossible coordinates', async () => {
      await expect(analyze({ origin: { kind: 'point', lat: 91, lng: 0 }, destination: points.destination })).rejects.toThrow(BadRequestException);
    });
    it('resolves a saved route — inherited corridor + provenance', async () => {
      prisma.savedRoute.findUnique.mockResolvedValue({
        id: 'rt1', userId: 'u1', name: 'Commute', originLat: 6.45, originLng: 3.40,
        destLat: 6.50, destLng: 3.44, corridorKm: 3, waypoints: null,
      });
      const r = await analyze({ routeId: 'rt1' });
      expect(r.corridor.radiusKm).toBe(3);
      expect(r.endpoints.savedRouteId).toBe('rt1');
      expect(r.endpoints.origin.resolution).toBe('precise');
    });
    it('another user\'s saved route → not found', async () => {
      prisma.savedRoute.findUnique.mockResolvedValue({ id: 'rt1', userId: 'other' });
      await expect(analyze({ routeId: 'rt1' })).rejects.toThrow(NotFoundException);
    });
    it('geoFollow endpoint resolves through the place centroid', async () => {
      prisma.geoFollow.findUnique.mockResolvedValue({ id: 'gf1', userId: 'u1', localityId: 'loc-1', adminAreaId: null, landmarkId: null, countryId: null });
      prisma.$queryRaw.mockResolvedValueOnce([{ name: 'Lekki', lng: 3.62, lat: 6.44 }]);
      await analyze({ origin: { kind: 'geoFollow', geoFollowId: 'gf1' }, destination: points.destination });
      expect(routing.route).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ label: 'Lekki' })]),
      );
    });
    it('another user\'s geoFollow → not found; country-only follow → bad request', async () => {
      prisma.geoFollow.findUnique.mockResolvedValue({ id: 'gf1', userId: 'other' });
      await expect(analyze({ origin: { kind: 'geoFollow', geoFollowId: 'gf1' }, destination: points.destination })).rejects.toThrow(NotFoundException);
      prisma.geoFollow.findUnique.mockResolvedValue({ id: 'gf2', userId: 'u1', localityId: null, adminAreaId: null, landmarkId: null, countryId: 'NG' });
      await expect(analyze({ origin: { kind: 'geoFollow', geoFollowId: 'gf2' }, destination: points.destination })).rejects.toThrow(BadRequestException);
    });
  });

  describe('honest routing', () => {
    it('discloses the straight-line estimate — no traffic, no duration', async () => {
      const r = await analyze(points);
      expect(r.route.provider).toBe('straight-line');
      expect(r.route.durationS).toBeNull();
      expect(r.route.liveTraffic).toBe(false);
      expect(r.route.note).toContain('Straight-line');
      expect(r.disclaimer).toContain('not live traffic');
    });
    it('passes through a configured engine + alternatives', async () => {
      routing.route.mockResolvedValue({
        provider: 'osrm', geometry: [[3.4, 6.45], [3.5, 6.49], [3.44, 6.5]],
        distanceM: 8400, durationS: 1500,
        alternatives: [{ geometry: [[3.4, 6.45], [3.39, 6.5], [3.44, 6.5]], distanceM: 9100, durationS: 1700 }],
        liveTraffic: false,
      });
      const r = await analyze(points);
      expect(r.route.provider).toBe('osrm');
      expect(r.route.durationS).toBe(1500);
      expect(r.route.alternatives).toHaveLength(1);
    });
    it('degraded engine result is flagged, not hidden', async () => {
      routing.route.mockResolvedValue({ ...LINE, degraded: true });
      const r = await analyze(points);
      expect(r.route.degraded).toBe(true);
    });
  });

  describe('privacy', () => {
    it('imprecise callers get geometry + endpoints snapped to ~100m', async () => {
      routing.route.mockResolvedValue({ ...LINE, geometry: [[3.400123, 6.450987], [3.440456, 6.500123]] });
      const r = await analyze(points, { precise: false });
      expect(r.route.generalized).toBe(true);
      expect(r.route.geometry[0][0]).toBeCloseTo(3.4, 3);
      expect(r.route.geometry[0][1]).toBeCloseTo(6.451, 3); // snapped to ~100m
      expect(r.endpoints.origin.lat).toBe(6.45); // exact input stays snapped
    });
  });

  describe('corridor query + findings', () => {
    it('runs the geospatial sweep with corridor radius and category filter', async () => {
      prisma.$queryRaw.mockResolvedValue([row()]);
      const r = await analyze({ ...points, corridorKm: 7.5, categoryKeys: ['traffic', 'BAD KEY'] });
      expect(prisma.$queryRaw).toHaveBeenCalled();
      const call = prisma.$queryRaw.mock.calls[0];
      expect(call.slice(1)).toContain(7500); // interpolated corridor in metres
      expect(call[0].join('')).toContain('ST_DWithin');
      expect(r.corridor.findingsScanned).toBe(1);
    });
    it('clamps corridor to the configured maximum', async () => {
      const r = await analyze({ ...points, corridorKm: 99 });
      expect(r.corridor.radiusKm).toBe(15);
    });
    it('empty corridor reports CLEAR with no findings', async () => {
      const r = await analyze(points);
      expect(r.summary.disruption).toBe('CLEAR');
      expect(r.findings).toEqual([]);
    });
  });

  describe('classification', () => {
    it('keyword kind + severity + ON_ROUTE proximity + signals', async () => {
      prisma.$queryRaw.mockResolvedValue([row()]);
      const r = await analyze(points);
      const f = r.findings[0];
      expect(f.kind).toBe('flooding');
      expect(f.severity).toBe('HIGH');
      expect(f.proximity).toBe('ON_ROUTE');
      expect(f.signals).toContain('UNVERIFIED');
      expect(f.impactNote).toMatch(/flood/i);
      expect(r.summary.disruption).toBe('SEVERE');
    });
    it('category fallback when no keyword matches', async () => {
      prisma.$queryRaw.mockResolvedValue([
        row({ title: 'Local event update', description: 'Routine municipal notice.', category_key: 'infrastructure', distance_m: 800 }),
      ]);
      const f = (await analyze(points)).findings[0];
      expect(f.kind).toBe('infrastructure');
      expect(f.proximity).toBe('ADJACENT');
    });
    it('labels RESOLVED + OUTDATED + CONFLICTING distinctly', async () => {
      prisma.$queryRaw.mockResolvedValue([
        row({ id: 'a', verification_status: 'VERIFIED', incident_status: 'RESOLVED', confirmations: 4 }),
        row({ id: 'b', verification_status: 'CORROBORATED', published_at: new Date(NOW - 200 * 3_600_000), distance_m: 2000 }),
        row({ id: 'c', verification_status: 'UNVERIFIED', conflicting_accounts: 2, title: 'no keywords here', description: 'x' }),
      ]);
      const r = await analyze({ ...points, includeStale: true });
      const [resolved, stale, conflicting] = r.findings;
      expect(resolved.signals).toEqual(expect.arrayContaining(['VERIFIED', 'RESOLVED']));
      expect(stale.signals).toEqual(expect.arrayContaining(['CORROBORATED', 'OUTDATED']));
      expect(stale.proximity).toBe('NEARBY');
      expect(conflicting.signals).toContain('CONFLICTING');
      // resolved + stale never score the disruption summary
      expect(r.summary.activeFindings).toBe(1);
    });
    it('stale findings hidden unless includeStale', async () => {
      prisma.$queryRaw.mockResolvedValue([row({ published_at: new Date(NOW - 300 * 3_600_000) })]);
      expect((await analyze(points)).findings).toHaveLength(0);
      expect((await analyze({ ...points, includeStale: true })).findings).toHaveLength(1);
    });
    it('independent report count surfaces from confirmations', async () => {
      prisma.$queryRaw.mockResolvedValue([row({ confirmations: 7 })]);
      expect((await analyze(points)).findings[0].independentReports).toBe(7);
    });
    it('rollup: SIGNIFICANT without ON_ROUTE highs, MINOR for lows', async () => {
      prisma.$queryRaw.mockResolvedValue([row({ distance_m: 3000 })]);
      expect((await analyze(points)).summary.disruption).toBe('SIGNIFICANT');
      prisma.$queryRaw.mockResolvedValue([
        row({ title: 'misc', description: 'mild', category_key: 'environment', distance_m: 400 }),
      ]);
      expect((await analyze(points)).summary.disruption).toBe('MINOR');
    });
  });

  describe('saved-route CRUD', () => {
    it('save validates + enforces the 50-route cap', async () => {
      prisma.savedRoute.create.mockResolvedValue({ id: 'rt1' });
      await svc.save('u1', { name: 'Commute', originLat: 6.4, originLng: 3.4, destLat: 6.5, destLng: 3.5 });
      expect(prisma.savedRoute.create).toHaveBeenCalled();
      prisma.savedRoute.count.mockResolvedValue(50);
      await expect(svc.save('u1', { name: 'Other', originLat: 6.4, originLng: 3.4, destLat: 6.5, destLng: 3.5 })).rejects.toThrow(/limit/);
    });
    it('remove refuses other users\' routes', async () => {
      prisma.savedRoute.findUnique.mockResolvedValue({ id: 'rt1', userId: 'other' });
      await expect(svc.remove('u1', 'rt1')).rejects.toThrow(NotFoundException);
    });
  });
});

describe('RoutingService (provider selection)', () => {
  const pts = [{ lat: 6.45, lng: 3.40 }, { lat: 6.50, lng: 3.44 }];

  it('straight-line provider subdivides the leg and owns its honesty', async () => {
    const r = await new StraightLineRoutingProvider().route(pts);
    expect(r.provider).toBe('straight-line');
    expect(r.geometry.length).toBeGreaterThanOrEqual(3);
    expect(r.geometry[0]).toEqual([3.40, 6.45]);
    expect(r.durationS).toBeNull();
    expect(r.liveTraffic).toBe(false);
    expect(r.note).toContain('Straight-line');
  });

  it('no OSRM configured → direct estimate', async () => {
    const svc = new RoutingService({ get: () => '' } as any);
    expect((await svc.route(pts)).provider).toBe('straight-line');
  });

  it('OSRM failure degrades honestly rather than failing', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValueOnce(new Error('down'));
    const svc = new RoutingService({ get: (k: string) => ({ 'routing.osrmUrl': 'https://osrm.example', 'routing.timeoutMs': 1000 })[k] } as any);
    const r = await svc.route(pts);
    expect(r.provider).toBe('straight-line');
    expect(r.degraded).toBe(true);
    expect(r.note).toMatch(/unreachable/i);
    (global.fetch as any).mockRestore?.();
  });

  it('OSRM success returns real geometry + alternatives', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        code: 'Ok',
        routes: [
          { distance: 8400, duration: 1500, geometry: { coordinates: [[3.4, 6.45], [3.44, 6.5]] } },
          { distance: 9100, duration: 1700, geometry: { coordinates: [[3.4, 6.45], [3.39, 6.5], [3.44, 6.5]] } },
        ],
      }),
    } as Response);
    const svc = new RoutingService({ get: (k: string) => ({ 'routing.osrmUrl': 'https://osrm.example', 'routing.timeoutMs': 1000 })[k] } as any);
    const r = await svc.route(pts);
    expect(r.provider).toBe('osrm');
    expect(r.durationS).toBe(1500);
    expect(r.alternatives).toHaveLength(1);
    expect(r.liveTraffic).toBe(false);
    (global.fetch as any).mockRestore?.();
  });
});
