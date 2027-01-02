import { DeveloperService } from './developer.service';
import { AgentTokenGuard } from './agent-token.guard';
import { AgentUsageInterceptor } from './usage.interceptor';
import { Reflector } from '@nestjs/core';
import { of } from 'rxjs';

/**
 * CONNECT-13 spec — developer portal: profile, applications, environment
 * gating, redirect-URI ceilings, cascade suspension, usage rollups,
 * per-connection rate limiting.
 */

const NOW = Date.parse('2027-01-02T00:00:00Z');
const DEV = { id: 'dev-1', role: 'CITIZEN', status: 'ACTIVE' } as never;
const STAFF = { id: 'staff-1', role: 'TRUST_SAFETY_LEAD', status: 'ACTIVE' } as never;

function makePrisma() {
  const devs: any[] = [];
  const apps: any[] = [];
  const agents: any[] = [];
  const conns: any[] = [];
  const counters: any[] = [];
  const audits: any[] = [];
  const prisma: any = {
    connectDeveloper: {
      findUnique: async ({ where }: any) =>
        devs.find((d) => d.userId === where.userId || d.id === where.id) ?? null,
      create: async ({ data }: any) => {
        const d = { id: `dev-${devs.length + 1}`, status: 'ACTIVE', verifiedAt: null, ...data };
        devs.push(d); return d;
      },
      update: async ({ where, data }: any) => {
        const d = devs.find((x) => x.id === where.id || x.userId === where.userId);
        Object.assign(d, data); return d;
      },
      findMany: async () => devs,
      _rows: devs,
    },
    connectApplication: {
      create: async ({ data }: any) => {
        const a = {
          id: `app-${apps.length + 1}`, status: 'ACTIVE', environment: 'DEVELOPMENT',
          redirectUris: [], requestedScopes: [], rateLimitPerMin: null, ...data,
        };
        apps.push(a); return a;
      },
      findUnique: async ({ where, include }: any) => {
        const a = apps.find((x) => x.id === where.id);
        if (!a) return null;
        if (include?.agents) a.agents = agents.filter((g) => g.applicationId === a.id);
        if (include?._count) a._count = { agents: agents.filter((g) => g.applicationId === a.id).length };
        return a;
      },
      findMany: async () => apps,
      update: async ({ where, data }: any) => {
        const a = apps.find((x) => x.id === where.id);
        Object.assign(a, data); return a;
      },
      _rows: apps,
    },
    connectAgent: {
      findUnique: async ({ where }: any) =>
        agents.find((a) => a.id === where.id || a.clientId === where.clientId) ?? null,
      findMany: async () => agents,
      update: async ({ where, data }: any) => {
        const a = agents.find((x) => x.id === where.id);
        Object.assign(a, data); return a;
      },
      updateMany: async () => ({ count: 0 }),
      _rows: agents,
    },
    connectConnection: {
      findMany: async ({ where }: any) =>
        conns.filter((c) => !where?.status || c.status === where.status || where.status?.in?.includes(c.status)),
      updateMany: async ({ where, data }: any) => {
        const rows = conns.filter((c) => where.id?.in?.includes(c.id));
        for (const r of rows) Object.assign(r, data);
        return { count: rows.length };
      },
      groupBy: async ({ where }: any) => {
        const out: any[] = [];
        for (const c of conns.filter((x) => x.developerId === where.agent.developerId)) {
          out.push({ agentId: c.agentId, status: c.status, _count: { _all: 1 } });
        }
        return out;
      },
      _rows: conns,
    },
    connectCredential: { updateMany: async () => ({ count: 0 }) },
    connectUsageCounter: {
      upsert: async ({ where, create, update }: any) => {
        const k = where.agentId_bucket_endpoint;
        const row = counters.find(
          (c) => c.agentId === k.agentId && c.bucket.getTime() === k.bucket.getTime() && c.endpoint === k.endpoint,
        );
        if (row) {
          row.ok += update.ok?.increment ?? 0;
          row.fail += update.fail?.increment ?? 0;
          return row;
        }
        const c = { id: `cnt-${counters.length + 1}`, ...create };
        counters.push(c); return c;
      },
      findMany: async ({ where }: any) =>
        counters.filter((c) =>
          agents.find((a) => a.id === c.agentId)?.developerId === where.agent.developerId &&
          c.bucket >= where.bucket.gte),
      _rows: counters,
    },
    auditLog: { create: async ({ data }: any) => { audits.push(data); return data; }, _rows: audits },
    $transaction: async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)),
  };
  return prisma;
}

function makeRedis() {
  const store = new Map<string, number>();
  return {
    store,
    getClient: () => ({
      incr: async (k: string) => { const n = (store.get(k) ?? 0) + 1; store.set(k, n); return n; },
      expire: async () => 1,
      mget: async (keys: string[]) => keys.map((k) => (store.get(k) ?? null) as string | null),
    }),
  } as never;
}

function makeSvc() {
  const prisma = makePrisma();
  const redis = makeRedis();
  // Real ConnectAgentsService so app suspension exercises the real cascade.
  const { ConnectAgentsService } = jest.requireActual('./agents.service');
  const agents = new ConnectAgentsService(prisma) as InstanceType<typeof ConnectAgentsService>;
  const svc = new DeveloperService(prisma, redis as never, agents as never);
  return { svc, prisma, redis, agents };
}

beforeEach(() => jest.useRealTimers());

describe('DeveloperService — profile', () => {
  it('registers a developer profile and returns the existing one on re-register', async () => {
    const { svc } = makeSvc();
    const d1 = await svc.register(DEV, { orgName: 'Acme AI' });
    expect(d1.orgName).toBe('Acme AI');
    const d2 = await svc.register(DEV, { orgName: 'Acme AI Ltd' });
    expect(d2.id).toBe(d1.id);
    expect(d2.orgName).toBe('Acme AI Ltd');
  });

  it('blocks app management without a developer profile', async () => {
    const { svc } = makeSvc();
    await expect(svc.createApp(DEV, { name: 'X' })).rejects.toThrow('Register as a developer');
  });
});

describe('DeveloperService — applications', () => {
  it('creates an app with validated scopes, category and URIs', async () => {
    const { svc, prisma } = makeSvc();
    await svc.register(DEV, { orgName: 'Acme' });
    const app = await svc.createApp(DEV, {
      name: 'Route Bot', category: 'travel',
      requestedScopes: ['intel:search', 'routes:analyze'],
      redirectUris: ['https://acme.example.com/cb', 'http://localhost:3000/cb'],
    });
    expect(app.environment).toBe('DEVELOPMENT');
    expect(app.requestedScopes).toEqual(['intel:search', 'routes:analyze']);
    expect(prisma.connectApplication._rows[0].name).toBe('Route Bot');
  });

  it('rejects unknown scopes, categories and insecure redirect URIs', async () => {
    const { svc } = makeSvc();
    await svc.register(DEV, { orgName: 'Acme' });
    await expect(svc.createApp(DEV, { name: 'X', requestedScopes: ['bogus:scope'] }))
      .rejects.toThrow('Unknown scope');
    await expect(svc.createApp(DEV, { name: 'X', category: 'nonsense' }))
      .rejects.toThrow('Unknown category');
    await expect(svc.createApp(DEV, { name: 'X', redirectUris: ['http://evil.example.com/cb'] }))
      .rejects.toThrow('must be https');
  });

  it('rejects shrinking the redirect ceiling below an attached agent', async () => {
    const { svc, prisma } = makeSvc();
    await svc.register(DEV, { orgName: 'Acme' });
    const app = await svc.createApp(DEV, {
      name: 'App', redirectUris: ['https://a.example.com/cb', 'https://b.example.com/cb'],
    });
    prisma.connectAgent._rows.push({
      id: 'agt-1', name: 'A', clientId: 'agt_x', developerId: DEV.id, status: 'ACTIVE',
      redirectUris: ['https://a.example.com/cb', 'https://outside.example.com/cb'],
    });
    await expect(svc.attachAgent(DEV, app.id, 'agt-1'))
      .rejects.toThrow('outside the application allowlist');
    // Fix the agent, attach, then the ceiling can shrink to a subset it fits.
    prisma.connectAgent._rows[0].redirectUris = ['https://a.example.com/cb'];
    const attached = await svc.attachAgent(DEV, app.id, 'agt-1');
    expect(attached.applicationId).toBe(app.id);
    await expect(svc.updateApp(DEV, app.id, { redirectUris: ['https://b.example.com/cb'] }))
      .rejects.toThrow('outside the new allowlist');
  });
});

describe('DeveloperService — environment + verification', () => {
  it('gates PRODUCTION on staff verification; demotion is free', async () => {
    const { svc } = makeSvc();
    await svc.register(DEV, { orgName: 'Acme' });
    const app = await svc.createApp(DEV, { name: 'App' });
    await expect(svc.setEnvironment(DEV, app.id, 'PRODUCTION'))
      .rejects.toThrow('verified developer');
    await svc.verifyDeveloper(STAFF, DEV.id);
    const prod = await svc.setEnvironment(DEV, app.id, 'PRODUCTION');
    expect(prod.environment).toBe('PRODUCTION');
    expect((await svc.setEnvironment(DEV, app.id, 'DEVELOPMENT')).environment).toBe('DEVELOPMENT');
  });

  it('refuses verification from non-staff', async () => {
    const { svc } = makeSvc();
    await svc.register(DEV, { orgName: 'Acme' });
    await expect(svc.verifyDeveloper(DEV, DEV.id)).rejects.toThrow('trust & safety');
  });
});

describe('DeveloperService — suspension cascade', () => {
  it('suspending an app suspends its agents and their connections', async () => {
    const { svc, prisma } = makeSvc();
    await svc.register(DEV, { orgName: 'Acme' });
    const app = await svc.createApp(DEV, { name: 'App' });
    prisma.connectAgent._rows.push({
      id: 'agt-1', name: 'A', developerId: DEV.id, status: 'ACTIVE', redirectUris: [],
      applicationId: app.id,
    });
    prisma.connectConnection._rows.push({
      id: 'conn-1', agentId: 'agt-1', status: 'ACTIVE',
    });
    const updated = await svc.setAppStatus(DEV, app.id, 'SUSPENDED', 'abuse report');
    expect(updated.status).toBe('SUSPENDED');
    expect(prisma.connectAgent._rows[0].status).toBe('SUSPENDED');
    expect(prisma.connectConnection._rows[0].status).toBe('SUSPENDED');
  });
});

describe('DeveloperService — usage + analytics', () => {
  it('rolls requests into hourly counters and aggregates analytics', async () => {
    const { svc, prisma, redis } = makeSvc();
    await svc.register(DEV, { orgName: 'Acme' });
    prisma.connectAgent._rows.push({
      id: 'agt-1', name: 'A', clientId: 'agt_x', developerId: DEV.id, status: 'ACTIVE',
      applicationId: null,
    });
    prisma.connectConnection._rows.push({ id: 'conn-1', agentId: 'agt-1', status: 'ACTIVE', developerId: DEV.id });
    svc.recordUsage('agt-1', 'POST /connect/agent/actions', true);
    svc.recordUsage('agt-1', 'POST /connect/agent/actions', false);
    await Promise.resolve();
    const counters = prisma.connectUsageCounter._rows;
    expect(counters).toHaveLength(1);
    expect(counters[0].ok).toBe(1);
    expect(counters[0].fail).toBe(1);

    const minute = Math.floor(Date.now() / 60_000);
    (redis as any).store.set(`rl:agent:conn-1:${minute}`, 7);
    const out = await svc.analytics(DEV, { days: 7 });
    expect(out.totals).toEqual({ requests: 2, successful: 1, failed: 1 });
    expect(out.topEndpoints[0].endpoint).toBe('POST /connect/agent/actions');
    expect(out.agents[0].connections.active).toBe(1);
    expect(out.agents[0].rateLimitUsedThisMinute).toBe(7);
  });

  it('records token-endpoint usage by clientId', async () => {
    const { svc, prisma } = makeSvc();
    prisma.connectAgent._rows.push({ id: 'agt-1', clientId: 'agt_x', developerId: DEV.id });
    await svc.recordUsageByClientId('agt_x', 'POST /oauth/token', true);
    await svc.recordUsageByClientId('unknown', 'POST /oauth/token', true);
    const counters = prisma.connectUsageCounter._rows;
    expect(counters).toHaveLength(1);
    expect(counters[0].endpoint).toBe('POST /oauth/token');
  });
});

describe('AgentTokenGuard — per-connection rate limit', () => {
  function guardDeps(opts: { appLimit?: number; globalLimit?: number }) {
    const redis = makeRedis();
    const ctx = {
      credential: { id: 'c' },
      connection: { id: 'conn-1', status: 'ACTIVE', permissions: [] },
      agent: { id: 'agt-1', status: 'ACTIVE', application: opts.appLimit ? { rateLimitPerMin: opts.appLimit } : null },
      user: { id: 'u-1', status: 'ACTIVE' },
    };
    const guard = new AgentTokenGuard(
      { resolve: async () => ctx } as never,
      { checkScope: async () => true, recordActivity: async () => undefined } as never,
      new Reflector(),
      redis,
      { get: () => opts.globalLimit } as never,
    );
    const httpCtx = {
      switchToHttp: () => ({
        getRequest: () => ({ headers: { authorization: 'Bearer oi_at_x' }, ip: '127.0.0.1' }),
      }),
      getHandler: () => ({}),
    } as never;
    return { guard, httpCtx };
  }

  it('allows under the limit and rejects over the app override', async () => {
    const { guard, httpCtx } = guardDeps({ appLimit: 3 });
    await guard.canActivate(httpCtx);
    await guard.canActivate(httpCtx);
    await guard.canActivate(httpCtx);
    await expect(guard.canActivate(httpCtx)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RATE_LIMITED' }),
    });
  });

  it('uses the global default when the app has no override', async () => {
    const { guard, httpCtx } = guardDeps({ globalLimit: 2 });
    await guard.canActivate(httpCtx);
    await guard.canActivate(httpCtx);
    await expect(guard.canActivate(httpCtx)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RATE_LIMITED' }),
    });
  });
});

describe('AgentUsageInterceptor', () => {
  it('records ok/fail keyed on method + route template', async () => {
    const { svc, prisma } = makeSvc();
    prisma.connectAgent._rows.push({ id: 'agt-1' });
    const interceptor = new AgentUsageInterceptor(svc);
    const req = {
      method: 'POST', route: { path: '/api/v1/agent/actions' },
      agentCtx: { agent: { id: 'agt-1' } },
    };
    const ctx = { switchToHttp: () => ({ getRequest: () => req }) } as never;
    interceptor.intercept(ctx, { handle: () => of('ok') }).subscribe();
    await Promise.resolve();
    expect(prisma.connectUsageCounter._rows[0].endpoint).toBe('POST /api/v1/agent/actions');
    expect(prisma.connectUsageCounter._rows[0].ok).toBe(1);
  });
});
