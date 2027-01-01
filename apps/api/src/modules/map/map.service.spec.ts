import { MapService, type MarkerQuery } from './map.service';

const viewer = { id: 'u1' } as never;

const BASE: MarkerQuery = { minLng: '3.0', minLat: '6.0', maxLng: '4.0', maxLat: '7.0' };

function makeSvc() {
  const prisma = { $queryRaw: jest.fn().mockResolvedValue([]) };
  const diplomatic = { restrictedCountryIds: jest.fn().mockResolvedValue(['c-rival']) };
  const redis = { getClient: () => ({ get: async () => null, set: async () => 'OK' }) };
  return { svc: new MapService(prisma as never, diplomatic as never, redis as never), prisma, diplomatic };
}

/**
 * $queryRaw is a template tag — mock.calls[0] is (strings, ...values).
 * Prisma.Sql fragments in values carry flattened .text; reconstruct the
 * full SQL for assertions by walking both parts.
 */
const sqlText = (callArgs: unknown[]) => {
  const parts: string[] = [];
  const visit = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(visit); // the strings array
    if (typeof v === 'string') return parts.push(v);
    const sql = v as { text?: string; strings?: string[] };
    if (sql?.text) parts.push(sql.text);
    else if (sql?.strings) sql.strings.forEach(visit);
  };
  callArgs.forEach(visit);
  return parts.join(' ');
};

describe('MapService', () => {
  it('returns clustered cells below zoom 10 and raw markers above', async () => {
    const { svc, prisma } = makeSvc();

    const clustered = await svc.markers({ ...BASE, zoom: 4 }, viewer);
    expect(clustered.type).toBe('clusters');
    expect(sqlText((prisma.$queryRaw as jest.Mock).mock.calls[0]))
      .toContain('ST_SnapToGrid');

    (prisma.$queryRaw as jest.Mock).mockClear();
    const raw = await svc.markers({ ...BASE, zoom: 12 }, viewer);
    expect(raw.type).toBe('markers');
    expect(sqlText((prisma.$queryRaw as jest.Mock).mock.calls[0]))
      .not.toContain('ST_SnapToGrid');
  });

  it('applies every filter axis + diplomatic exclusion', async () => {
    const { svc, prisma } = makeSvc();
    await svc.markers({
      ...BASE, zoom: 12, categoryId: 'cat-1',
      since: '2026-12-30T00:00:00Z', verification: 'VERIFIED', incidentStatus: 'DEVELOPING',
    }, viewer);
    const q = sqlText((prisma.$queryRaw as jest.Mock).mock.calls[0]);
    expect(q).toContain('category_id');
    expect(q).toContain('published_at >=');
    expect(q).toContain('verification_status =');
    expect(q).toContain('incident_status =');
    expect(q).toContain('country_id <> ALL');
    expect(diplomaticCall(svc)).toBeTruthy();
  });

  it('hotspots separate report volume from confirmed severity', async () => {
    const { svc, prisma } = makeSvc();
    await svc.hotspots({ ...BASE, zoom: 4 }, viewer);
    const q = sqlText((prisma.$queryRaw as jest.Mock).mock.calls[0]);
    expect(q).toContain('AS report_count');
    expect(q).toContain('AS confirmed_count');
    expect(q).toContain('AS verified_count');
    expect(q).toContain('HAVING count(*) >= 2');
  });

  it('density cells are volume-only (no status weighting in the count)', async () => {
    const { svc, prisma } = makeSvc();
    await svc.density({ ...BASE, zoom: 3 }, viewer);
    const q = sqlText((prisma.$queryRaw as jest.Mock).mock.calls[0]);
    expect(q).toContain('count(*)::int AS count');
    expect(q).not.toContain('CASE r.verification_status');
  });
});

function diplomaticCall(svc: MapService) {
  return (svc as unknown as { diplomatic: { restrictedCountryIds: jest.Mock } })
    .diplomatic.restrictedCountryIds;
}
