import { AssistantService } from './assistant.service';
import { ExtractiveLlmProvider } from './llm.provider';
import { AiRetrievalService } from './retrieval';

const user = { id: 'u-1', handle: 'dev' } as never;
const anon = null;

function report(ref: string, status = 'UNVERIFIED', extra: Record<string, unknown> = {}) {
  return {
    publicRef: ref,
    title: `Report ${ref}`,
    description: `Body of ${ref}`,
    publishedAt: new Date('2026-01-01T10:00:00Z'),
    updatedAt: new Date('2026-01-01T10:00:00Z'),
    verificationStatus: status,
    category: { key: 'emergency', label: 'Emergency' },
    country: { name: 'Nigeria' },
    adminArea: { name: 'Lagos' },
    locality: { name: 'Lekki' },
    ...extra,
  };
}

function makeSvc(opts: {
  rows?: unknown[];
  restricted?: string[];
  counts?: Array<{ verificationStatus: string; _count: { _all: number } }>;
  llm?: { name: string; external: boolean; synthesize: jest.Mock; translate?: jest.Mock };
} = {}) {
  const rows = opts.rows ?? [report('OI-2026-0001', 'VERIFIED'), report('OI-2026-0002')];
  const prisma = {
    intelReport: {
      findMany: jest.fn().mockResolvedValue(rows),
      groupBy: jest.fn().mockResolvedValue(
        opts.counts ?? [
          { verificationStatus: 'VERIFIED', _count: { _all: 1 } },
          { verificationStatus: 'UNVERIFIED', _count: { _all: 1 } },
        ],
      ),
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue({ publicRef: 'OI-2026-0001' }),
    },
    locality: {
      findFirst: jest.fn().mockImplementation(({ where }) => {
        const name = (where?.name?.equals ?? where?.name?.startsWith ?? '').toLowerCase();
        return Promise.resolve(name.includes('lekki') || name.includes('lagos')
          ? { id: 'loc-1', adminAreaId: 'aa-1', countryId: 'c-ng', name: 'Lekki' }
          : null);
      }),
    },
    administrativeArea: { findFirst: jest.fn().mockResolvedValue(null) },
    country: { findFirst: jest.fn().mockResolvedValue(null) },
    incident: { findFirst: jest.fn().mockResolvedValue(null) },
    incidentReport: { findMany: jest.fn().mockResolvedValue([]) },
    aiConversation: {
      findFirst: jest.fn().mockResolvedValue({ id: 'conv-1' }),
      create: jest.fn().mockResolvedValue({ id: 'conv-1' }),
      update: jest.fn().mockResolvedValue({}),
    },
    aiMessage: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn().mockResolvedValue([]),
  };
  const diplomatic = { restrictedCountryIds: jest.fn().mockResolvedValue(opts.restricted ?? []) };
  const retrieval = new AiRetrievalService(prisma as never, diplomatic as never);
  const llm = opts.llm ?? new ExtractiveLlmProvider();
  const svc = new AssistantService(prisma as never, retrieval, llm as never);
  return { svc, prisma, diplomatic };
}

describe('AssistantService — intent parsing', () => {
  const { svc } = makeSvc();

  it('parses place + temporal + situation', () => {
    const i = svc.parseIntent("What's happening in Lagos today?");
    expect(i.placeTerm).toBe('Lagos');
    expect(i.daysBack).toBe(1);
    expect(i.kind).toBe('summary');
  });

  it('parses verification filters', () => {
    expect(svc.parseIntent('Which reports are disputed?').verification).toEqual(['DISPUTED', 'FALSE_OR_RETRACTED']);
    expect(svc.parseIntent('show verified reports').verification).toEqual(['VERIFIED', 'CORROBORATED']);
  });

  it('parses category terms', () => {
    expect(svc.parseIntent('flooding incidents around Lekki').categoryKey).toBe('emergency');
    expect(svc.parseIntent('election developments in Kano').categoryKey).toBe('elections');
  });

  it('parses incident + report refs', () => {
    expect(svc.parseIntent('latest updates on INC-2026-0009').incidentRef).toBe('INC-2026-0009');
    expect(svc.parseIntent('what about OI-2026-0044?').reportRef).toBe('OI-2026-0044');
  });
});

describe('AssistantService — answer construction', () => {
  it('answers with cited reports, verification split and timestamps', async () => {
    const { svc } = makeSvc();
    const res = await svc.ask("What's happening in Lekki?", user);
    expect(res.answer).toContain('OI-2026-0001');
    expect(res.answer).toContain('verified');
    expect(res.citations).toHaveLength(2);
    expect(res.citations[0]).toMatchObject({ ref: expect.any(String), verificationStatus: expect.any(String) });
    expect(res.scope).toBe('Lekki');
    expect(res.verifiedCount).toBe(1);
    expect(res.unverifiedCount).toBe(1);
    expect(res.conversationId).toBe('conv-1');
  });

  it('honors the diplomatic fence — restricted scope returns limitation, not data', async () => {
    const { svc } = makeSvc({ restricted: ['c-ng'] });
    const res = await svc.ask("What's happening in Lekki?", user);
    expect(res.retrievedCount).toBe(0);
    expect(res.limitations[0]).toMatch(/access-restricted/);
  });

  it('is honest when there is no data', async () => {
    const { svc } = makeSvc({ rows: [], counts: [] });
    const res = await svc.ask('what is going on?', anon);
    expect(res.retrievedCount).toBe(0);
    expect(res.answer).toMatch(/no reports/i);
    expect(res.limitations[0]).toMatch(/absence of data/);
    expect(res.conversationId).toBeUndefined(); // anon → stateless
  });

  it('disputed-only queries restrict retrieval + warn', async () => {
    const { svc, prisma } = makeSvc({ rows: [report('OI-2026-0007', 'DISPUTED')] });
    const res = await svc.ask('which reports are disputed?', user);
    const where = (prisma.intelReport.findMany as jest.Mock).mock.calls[0][0].where;
    expect(where.verificationStatus.in).toEqual(['DISPUTED', 'FALSE_OR_RETRACTED']);
    expect(res.citations[0].verificationStatus).toBe('DISPUTED');
  });

  it('never exposes FOLLOWERS_ONLY/RESTRICTED reports — visibility filter is hardwired', async () => {
    const { svc, prisma } = makeSvc();
    await svc.ask('show me everything', user);
    const where = (prisma.intelReport.findMany as jest.Mock).mock.calls[0][0].where;
    expect(where.visibility).toBe('PUBLIC');
    expect(where.lifecycle.in).toContain('PUBLISHED');
  });
});

describe('AssistantService — provider safety', () => {
  it('falls back to extractive when an external provider invents a ref', async () => {
    const hallucinating = {
      name: 'llm', external: true,
      synthesize: jest.fn().mockResolvedValue({ text: 'OI-9999-0001 reported a giant tsunami.', provider: 'llm' }),
    };
    const { svc } = makeSvc({ llm: hallucinating });
    const res = await svc.ask('what happened?', user);
    expect(res.answer).not.toContain('OI-9999-0001'); // invented ref rejected
    expect(res.answer).toContain('OI-2026-0001');     // real refs present
    expect(res.provider).toBe('llm');                  // surface honesty: llm attempted
  });

  it('falls back to extractive when the external provider throws', async () => {
    const broken = { name: 'llm', external: true, synthesize: jest.fn().mockRejectedValue(new Error('down')) };
    const { svc } = makeSvc({ llm: broken });
    const res = await svc.ask('what happened?', user);
    expect(res.answer).toContain('OI-2026-0001');
  });

  it('persists the exchange for authed users only', async () => {
    const { svc, prisma } = makeSvc();
    await svc.ask('hi?', user);
    expect(prisma.$transaction).toHaveBeenCalled();
    (prisma.$transaction as jest.Mock).mockClear();
    await svc.ask('hi?', anon);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
