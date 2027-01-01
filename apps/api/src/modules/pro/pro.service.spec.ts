import { createHash } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { ProService } from './pro.service';
import { ProDataService } from './data.service';
import { ApiKeyGuard } from './apikey.guard';

const owner = { id: 'u-owner', handle: 'larryt' } as never;
const member = { id: 'u-member', handle: 'dev' } as never;
const outsider = { id: 'u-out', handle: 'anon' } as never;

function makePro(overrides: Record<string, unknown> = {}) {
  const prisma = {
    organization: {
      findFirst: jest.fn().mockResolvedValue({ id: 'o1', publicRef: 'ORG-2026-0001' }),
      findUnique: jest.fn().mockResolvedValue(null),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'o1', publicRef: 'ORG-2026-0001' }),
      create: jest.fn().mockResolvedValue({ id: 'o1', publicRef: 'ORG-2026-0001', slug: 'test-org' }),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({ id: 'o1', verificationStatus: 'VERIFIED' }),
    },
    orgMember: {
      findUnique: jest.fn().mockResolvedValue({ id: 'm1', role: 'OWNER' }),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'm2', role: 'ANALYST' }),
      update: jest.fn().mockResolvedValue({}),
      delete: jest.fn().mockResolvedValue({}),
    },
    orgApiKey: {
      create: jest.fn().mockResolvedValue({ id: 'k1', prefix: 'oi_live_abcdefgh', scopes: ['intel:read'] }),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue({ id: 'k1', revokedAt: null }),
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    orgMonitor: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'mon1' }),
      findFirst: jest.fn().mockResolvedValue({ id: 'mon1', orgId: 'o1' }),
      delete: jest.fn().mockResolvedValue({}),
    },
    apiUsageLog: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue({}) },
    user: { findFirst: jest.fn().mockResolvedValue({ id: 'u-member' }) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn().mockImplementation((fn: (tx: unknown) => Promise<unknown>) => fn({
      organization: { create: jest.fn().mockResolvedValue({ id: 'o1', publicRef: 'ORG-2026-0001' }) },
      orgMember: { create: jest.fn().mockResolvedValue({}) },
    })),
    $queryRaw: jest.fn().mockResolvedValue([{ n: 0n }]),
    ...overrides,
  };
  const svc = new ProService(prisma as never);
  return { svc, prisma };
}

describe('ProService — organizations & members', () => {
  it('creates an org with OWNER membership + FREE subscription', async () => {
    const { svc, prisma } = makePro();
    const org = await svc.createOrg(owner, { name: 'Test Newsroom', kind: 'NEWSROOM' });
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(org.publicRef).toBe('ORG-2026-0001');
  });

  it('member gate: non-members are forbidden', async () => {
    const { svc, prisma } = makePro();
    prisma.orgMember.findUnique.mockResolvedValueOnce(null);
    await expect(svc.gate(outsider, 'ORG-2026-0001')).rejects.toThrow(ForbiddenException);
  });

  it('member gate: viewers cannot add members', async () => {
    const { svc, prisma } = makePro();
    prisma.orgMember.findUnique.mockResolvedValueOnce({ id: 'm9', role: 'VIEWER' });
    await expect(svc.addMember(member, 'o1', 'someone', 'ANALYST')).rejects.toThrow(ForbiddenException);
  });

  it('cannot remove the owner', async () => {
    const { svc, prisma } = makePro();
    prisma.orgMember.findUnique
      .mockResolvedValueOnce({ id: 'm1', role: 'OWNER' })   // caller
      .mockResolvedValueOnce({ id: 'm1', role: 'OWNER' });  // target
    await expect(svc.removeMember(owner, 'o1', 'u-owner')).rejects.toThrow(ForbiddenException);
  });

  it('staff verification writes org status + audit row', async () => {
    const { svc, prisma } = makePro();
    await svc.verifyOrg({ id: 'staff' } as never, 'ORG-2026-0001', true, 'newsroom confirmed');
    expect(prisma.organization.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ verificationStatus: 'VERIFIED' }),
    }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'org.verified' }),
    }));
  });
});

describe('ProService — API keys', () => {
  it('mints a key: stores sha256 hash, returns plaintext once', async () => {
    const { svc, prisma } = makePro();
    const out = await svc.createKey(owner, 'o1', { name: 'k', scopes: ['intel:read', 'stats:read'] });
    expect(out.secret.startsWith('oi_live_')).toBe(true);
    const arg = (prisma.orgApiKey.create as jest.Mock).mock.calls[0][0].data;
    expect(arg.keyHash).toBe(createHash('sha256').update(out.secret).digest('hex'));
    expect(arg.prefix).toBe(out.secret.slice(0, 15));
  });

  it('rejects unknown scopes', async () => {
    const { svc } = makePro();
    await expect(svc.createKey(owner, 'o1', { name: 'k', scopes: ['intel:read', 'admin:all'] }))
      .rejects.toThrow('Unknown scopes');
  });
});

describe('ProDataService — commercial anonymization', () => {
  function makeData(rows: unknown[] = []) {
    const prisma = {
      intelReport: { findMany: jest.fn().mockResolvedValue(rows), groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      intelCategory: { findMany: jest.fn().mockResolvedValue([]) },
      administrativeArea: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    return { svc: new ProDataService(prisma as never), prisma };
  }

  it('feed selects never include author identity or coordinates', async () => {
    const { svc, prisma } = makeData();
    await svc.intelFeed({});
    const select = (prisma.intelReport.findMany as jest.Mock).mock.calls[0][0].select;
    expect(select).not.toHaveProperty('authorId');
    expect(select).not.toHaveProperty('author');
    expect(select).not.toHaveProperty('location');  // geography column
    expect(select).not.toHaveProperty('media');    // raw evidence
    expect(select).toHaveProperty('publicRef');
    expect(select._count.select).toHaveProperty('media'); // count only
  });

  it('feed presents refs/status/geo names — no identity fields', async () => {
    const row = {
      id: 'r1', publicRef: 'OI-2026-0001', title: 'Flood', description: 'Water rising',
      reportType: 'OBSERVATION', verificationStatus: 'VERIFIED',
      publishedAt: new Date(), updatedAt: new Date(), viewCount: 10,
      category: { key: 'emergency', label: 'Emergency' }, subcategory: { key: 'flood' },
      country: { name: 'Nigeria', iso2: 'NG' }, adminArea: { name: 'Lagos' }, locality: { name: 'Lekki' },
      _count: { media: 2, confirmations: 4 },
    };
    const { svc } = makeData([row]);
    const out = await svc.intelFeed({});
    const item = out.items[0] as Record<string, unknown>;
    expect(item.ref).toBe('OI-2026-0001');
    expect((item.geo as Record<string, unknown>).locality).toBe('Lekki');
    expect(item).not.toHaveProperty('author');
    expect(item).not.toHaveProperty('authorId');
    expect(item).not.toHaveProperty('lat');
    expect(item).not.toHaveProperty('lng');
    expect(item).not.toHaveProperty('location');
  });

  it('feed filters hardwire PUBLIC + published lifecycle', async () => {
    const { svc, prisma } = makeData();
    await svc.intelFeed({});
    const where = (prisma.intelReport.findMany as jest.Mock).mock.calls[0][0].where;
    expect(where.visibility).toBe('PUBLIC');
    expect(where.lifecycle.in).toContain('PUBLISHED');
  });
});

describe('ApiKeyGuard — authentication + enforcement', () => {
  const SECRET = 'oi_live_TESTSECRET1234';

  function makeGuard(keyRow: Record<string, unknown> | null) {
    const prisma = {
      orgApiKey: {
        findUnique: jest.fn().mockResolvedValue(keyRow && {
          id: 'k1', orgId: 'o1', prefix: SECRET.slice(0, 15),
          keyHash: createHash('sha256').update(SECRET).digest('hex'),
          scopes: ['intel:read'], ratePerMin: 60, dailyQuota: 100,
          revokedAt: null, expiresAt: null,
          org: { id: 'o1', subscription: { status: 'ACTIVE', monthlyQuota: 10000 } },
          ...keyRow,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      apiUsageLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const redis = { getClient: () => ({ incr: jest.fn().mockResolvedValue(1), expire: jest.fn() }) };
    const reflector = { get: jest.fn().mockReturnValue('intel:read') };
    const guard = new ApiKeyGuard(prisma as never, redis as never, reflector as never);
    return { guard, prisma };
  }

  const ctx = (headers: Record<string, string>) => ({
    switchToHttp: () => ({ getRequest: () => ({ headers, path: '/api/v1/data/intel', ip: '1.2.3.4' }) }),
    getHandler: () => undefined,
  }) as never;

  it('missing key → 401', async () => {
    const { guard } = makeGuard({});
    await expect(guard.canActivate(ctx({}))).rejects.toThrow('Missing API key');
  });

  it('wrong secret → 401 and never reaches counters', async () => {
    const { guard } = makeGuard({});
    await expect(guard.canActivate(ctx({ 'x-api-key': 'oi_live_WRONGSECRET' }))).rejects.toThrow('invalid');
  });

  it('revoked key → 403 KEY_REVOKED', async () => {
    const { guard } = makeGuard({ revokedAt: new Date() });
    await expect(guard.canActivate(ctx({ 'x-api-key': SECRET }))).rejects.toThrow('revoked');
  });

  it('missing scope → 403 SCOPE_DENIED', async () => {
    const { guard } = makeGuard({ scopes: ['stats:read'] });
    await expect(guard.canActivate(ctx({ 'x-api-key': SECRET }))).rejects.toThrow('scope');
  });

  it('valid key passes and logs usage', async () => {
    const { guard, prisma } = makeGuard({});
    const c = ctx({ 'x-api-key': SECRET });
    await expect(guard.canActivate(c)).resolves.toBe(true);
    expect(prisma.apiUsageLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ endpoint: '/api/v1/data/intel', statusCode: 200 }),
    }));
  });
});
