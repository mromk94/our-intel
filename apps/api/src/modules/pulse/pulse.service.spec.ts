import { NotFoundException } from '@nestjs/common';
import { PulseService } from './pulse.service';

const viewer = { id: 'u1' } as never;

/** $queryRaw template-tag args → flattened SQL text (same trick as map spec). */
const sqlText = (callArgs: unknown[]) => {
  const parts: string[] = [];
  const visit = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(visit);
    if (typeof v === 'string') return parts.push(v);
    const sql = v as { text?: string; strings?: string[] };
    if (sql?.text) parts.push(sql.text);
    else if (sql?.strings) sql.strings.forEach(visit);
  };
  callArgs.forEach(visit);
  return parts.join(' ');
};

function makeSvc() {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    intelReport: {
      groupBy: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    verificationDecision: { findMany: jest.fn().mockResolvedValue([]) },
    intelCategory: { findMany: jest.fn().mockResolvedValue([]) },
    incident: { count: jest.fn().mockResolvedValue(0) },
    administrativeArea: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
    locality: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
    country: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
  };
  const diplomatic = { restrictedCountryIds: jest.fn().mockResolvedValue([]) };
  return {
    svc: new PulseService(prisma as never, diplomatic as never),
    prisma, diplomatic,
  };
}

describe('PulseService.pulse', () => {
  it('aggregates totals and returns drill-down children', async () => {
    const { svc, prisma } = makeSvc();
    prisma.intelReport.groupBy
      .mockResolvedValueOnce([
        { verificationStatus: 'UNVERIFIED', _count: 5 },
        { verificationStatus: 'VERIFIED', _count: 2 },
      ])
      .mockResolvedValueOnce([]) // category distribution
      .mockResolvedValueOnce([{ incidentStatus: 'DEVELOPING', _count: 1 }])
      .mockResolvedValueOnce([{ countryId: 'c1', _count: 7 }]); // global drill groupBy
    prisma.country.findMany.mockResolvedValue([
      { id: 'c1', name: 'Nigeria', iso2: 'NG' },
    ]);
    const out = await svc.pulse({}, viewer);
    expect(out.totals.reports).toBe(7);
    expect(out.totals.verified).toBe(2);
    expect(out.scope.level).toBe('global');
    expect(out.children).toHaveLength(1);
  });

  it('rejects a diplomatic-restricted country scope', async () => {
    const { svc, diplomatic } = makeSvc();
    diplomatic.restrictedCountryIds.mockResolvedValue(['c-ng']);
    await expect(svc.pulse({ countryId: 'c-ng' }, viewer)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('drills global → country children and country → admin areas', async () => {
    const { svc, prisma } = makeSvc();
    prisma.country.findUnique.mockResolvedValue({ name: 'Nigeria', iso2: 'NG' });
    prisma.administrativeArea.findMany.mockResolvedValue([
      { id: 'a1', name: 'Lagos State', level: 'STATE' },
    ]);
    const out = await svc.pulse({ countryId: 'c-ng' }, viewer);
    expect(out.scope.level).toBe('country');
    expect(out.children[0]).toMatchObject({ type: 'adminArea', name: 'Lagos State' });
  });
});

describe('PulseService.trends', () => {
  it('scores with distinct-author dampening, momentum and evidence quality — fully parameterized', async () => {
    const { svc, prisma, diplomatic } = makeSvc();
    diplomatic.restrictedCountryIds.mockResolvedValue(['c-rival']);
    await svc.trends({ windowHours: 48 }, viewer);
    const q = sqlText((prisma.$queryRaw as jest.Mock).mock.calls[0]);
    expect(q).toContain('count(DISTINCT s.id)');
    expect(q).toContain('count(DISTINCT s.author_id)');
    expect(q).toContain('ln(1 + t.distinct_authors)');
    expect(q).toContain('t.accepted_evidence');
    expect(q).toContain('make_interval');     // parameterized window, no interpolation
    expect(q).toContain('country_id <> ALL'); // diplomatic exclusion
    expect(q).not.toContain('48 hours');      // window never string-interpolated
  });
});

describe('PulseService.summary', () => {
  it('is extractive — every claim cites real rows, gaps become limitations', async () => {
    const { svc, prisma } = makeSvc();
    prisma.country.findUnique.mockResolvedValue({ name: 'Nigeria', iso2: 'NG' });
    prisma.intelReport.count.mockResolvedValue(40);
    prisma.intelReport.findMany.mockResolvedValue([
      {
        id: 'r1', publicRef: 'OI-2026-0001', title: 'Bridge closure',
        description: 'x'.repeat(30), verificationStatus: 'UNVERIFIED',
        incidentStatus: 'DEVELOPING', publishedAt: new Date(),
        category: { label: 'Infrastructure' },
        _count: { confirmations: 0, evidence: 0 },
      },
    ]);
    const out = await svc.summary({ countryId: 'c-ng' }, viewer);
    expect(out.generatedAt).toBeInstanceOf(Date);
    expect(out.sources[0].publicRef).toBe('OI-2026-0001');
    expect(out.verifiedVsUnverified.unverified).toBe(1);
    // 40 total but only 1 returned → coverage limitation must be stated
    expect(out.limitations.some((l) => l.includes('40'))).toBe(true);
    // no evidence on the report → stated
    expect(out.limitations.some((l) => l.includes('no submitted evidence'))).toBe(true);
  });

  it('states the no-data limitation honestly for an empty scope', async () => {
    const { svc } = makeSvc();
    const out = await svc.summary({}, viewer);
    expect(out.summary[0]).toContain('No published reports');
    expect(out.limitations[0]).toContain('No data');
    expect(out.sources).toEqual([]);
  });
});
