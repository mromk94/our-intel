import { SearchService } from './search.service';

function makeSvc() {
  const prisma = {
    locality: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    administrativeArea: { findFirst: jest.fn().mockResolvedValue(null) },
    country: { findFirst: jest.fn().mockResolvedValue(null) },
    intelReport: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const diplomatic = { restrictedCountryIds: jest.fn().mockResolvedValue([]) };
  return {
    svc: new SearchService(prisma as never, diplomatic as never),
    prisma, diplomatic,
  };
}

describe('SearchService NL parsing', () => {
  it('extracts "in <place>" and leaves clean keywords', () => {
    const { svc } = makeSvc();
    const p = svc.parse('Flooding in Lagos');
    expect(p.placeTerm).toBe('Lagos');
    expect(p.keywords).toBe('Flooding');
  });

  it('handles "around"/"near" prepositions', () => {
    const { svc } = makeSvc();
    expect(svc.parse('Road disruptions around Lekki').placeTerm).toBe('Lekki');
    expect(svc.parse('protests near City Hall').placeTerm).toBe('City Hall');
  });

  it('extracts temporal phrases', () => {
    const { svc } = makeSvc();
    const today = svc.parse('Flooding in Lagos today');
    expect(today.temporal).toBe('today');
    expect(today.dateFrom).toBeInstanceOf(Date);
    const week = svc.parse('Election reports in Kano this week');
    expect(week.temporal).toBe('this week');
    expect(svc.parse('attacks yesterday').temporal).toBe('yesterday');
  });

  it('does not eat a mid-sentence "in" — only trailing place phrases', () => {
    const { svc } = makeSvc();
    const p = svc.parse('flooding in the streets');
    expect(p.placeTerm).toBe('the streets'); // trailing — caller resolves or ignores
    expect(svc.parse('no place phrase').placeTerm).toBeUndefined();
  });
});

describe('SearchService.run', () => {
  it('returns empty when the resolved country is diplomatic-restricted', async () => {
    const { svc, prisma, diplomatic } = makeSvc();
    prisma.country.findFirst.mockResolvedValue({ id: 'c-ng', name: 'Nigeria' });
    diplomatic.restrictedCountryIds.mockResolvedValue(['c-ng']);
    const out = await svc.run({ q: 'protests in Nigeria' }, null);
    expect(out.reports).toEqual([]);
    expect(out.parsed.resolvedPlace?.name).toBe('Nigeria');
    expect(prisma.intelReport.findMany).not.toHaveBeenCalled();
  });

  it('applies all structured filter axes', async () => {
    const { svc, prisma } = makeSvc();
    await svc.run({
      q: 'bridge',
      categoryId: 'cat-1', subcategoryId: 'sub-1',
      verification: 'VERIFIED', incidentStatus: 'ACTIVE',
      from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z',
    }, null);
    const where = (prisma.intelReport.findMany as jest.Mock).mock.calls[0][0].where;
    expect(where.categoryId).toBe('cat-1');
    expect(where.subcategoryId).toBe('sub-1');
    expect(where.verificationStatus).toBe('VERIFIED');
    expect(where.incidentStatus).toBe('ACTIVE');
    expect(where.publishedAt.gte).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect(where.lifecycle.in).toContain('PUBLISHED');
    expect(where.deletedAt).toBeNull();
  });

  it('explicit filters override NL-derived geography', async () => {
    const { svc, prisma } = makeSvc();
    prisma.country.findFirst.mockResolvedValue({ id: 'c-ng', name: 'Nigeria' });
    await svc.run({ q: 'flooding in Lagos', countryId: 'c-explicit' }, null);
    const where = (prisma.intelReport.findMany as jest.Mock).mock.calls[0][0].where;
    expect(where.countryId).toBe('c-explicit');
  });
});
