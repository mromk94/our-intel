import { ProvidersService } from './providers.service';
import { createHash } from 'node:crypto';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * CONNECT-14 spec — provider catalog integrity (no fake support claims,
 * real placeholders rendered), onboarding state merge, and provisioning
 * (idempotent agent reuse, OAuth callback registration, secret minting).
 */

const USER = { id: 'u1', handle: 'user.one' } as any;

function makeSvc() {
  const agents: any[] = [];
  const conns: any[] = [];
  const audits: any[] = [];
  let seq = 0;
  const prisma: any = {
    connectAgent: {
      findMany: async ({ where }: any) =>
        agents.filter((a) => a.developerId === where.developerId && where.provider.in.includes(a.provider)),
      findFirst: async ({ where, orderBy }: any) => {
        const rows = agents.filter((a) =>
          a.developerId === where.developerId
          && a.provider === where.provider
          && a.status !== where.status.not);
        void orderBy;
        return rows[rows.length - 1] ?? null;
      },
      create: async ({ data }: any) => {
        const row = { id: `agt-${++seq}`, status: 'ACTIVE', redirectUris: [], ...data };
        agents.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const a = agents.find((x) => x.id === where.id);
        Object.assign(a, data);
        return a;
      },
      _rows: agents,
    },
    connectConnection: {
      findUnique: async ({ where }: any) =>
        conns.find((c) =>
          c.userId === where.userId_agentId.userId && c.agentId === where.userId_agentId.agentId) ?? null,
      findMany: async ({ where, select }: any) => {
        if (where.agentId?.in) {
          return conns.filter((c) => c.userId === where.userId && where.agentId.in.includes(c.agentId));
        }
        // external query — active connections to agents not owned by the user
        return conns
          .filter((c) => c.userId === where.userId && c.status === 'ACTIVE')
          .map((c) => {
            const agent = agents.find((a) => a.id === c.agentId);
            if (!agent || agent.developerId === where.agent.developerId.not) return null;
            return { id: c.id, status: c.status, lastActivityAt: c.lastActivityAt, expiresAt: c.expiresAt, agent };
          })
          .filter(Boolean);
      },
      _rows: conns,
    },
    auditLog: { create: async ({ data }: any) => { audits.push(data); return data; } },
  };
  const freshPair = () => ({
    accessToken: `oi_at_${createHash('sha256').update(`${seq}:${Math.random()}`).digest('hex').slice(0, 8)}`,
    refreshToken: 'oi_rt_x', expiresIn: 3600,
  });
  const connections: any = {
    connect: async (user: any, input: any) => {
      let conn = conns.find((c) => c.userId === user.id && c.agentId === input.agentId);
      if (conn?.status === 'ACTIVE') throw new Error('Already connected — update permissions instead');
      if (!conn) {
        conn = { id: `conn-${++seq}`, userId: user.id, agentId: input.agentId, status: 'ACTIVE', preset: input.preset };
        conns.push(conn);
      }
      conn.status = 'ACTIVE';
      return { connection: conn, credentials: freshPair() };
    },
  };
  const credentials: any = {
    revokeFamily: async () => undefined,
    issuePair: async () => freshPair(),
  };
  const svc = new ProvidersService(prisma, { get: () => undefined } as any, connections, credentials);
  return { svc, prisma, conns, audits };
}

describe('ProvidersService — catalog integrity', () => {
  const catalog = () => new ProvidersService({} as any, {} as any, {} as any, {} as any)
    .catalog('https://api.ourintel.example/api', 'https://ourintel.example');

  it('covers the six supported ecosystems with unique keys', () => {
    const keys = catalog().map((p) => p.key);
    expect(keys).toEqual(['chatgpt', 'claude', 'gemini', 'custom-mcp', 'custom-rest', 'automation']);
  });

  it('renders all step placeholders — no literal {{mcp}}/{{api}}/{{web}} leaks', () => {
    for (const p of catalog()) {
      for (const s of [...p.steps, ...p.troubleshooting.flatMap((t) => [t.q, t.a])]) {
        expect(s).not.toMatch(/\{\{\w+\}\}/);
      }
      if (p.transport.startsWith('mcp') || p.transport === 'hybrid') {
        expect(p.steps.join(' ')).toContain('https://api.ourintel.example/api/v1/connect/mcp');
      }
    }
  });

  it('never overstates support — only OAuth/MCP paths verified live are "supported"', () => {
    const gemini = catalog().find((p) => p.key === 'gemini')!;
    // the consumer Gemini app has no remote-MCP slot — honest 'manual'
    expect(gemini.status).toBe('manual');
    expect(gemini.statusNote.toLowerCase()).toContain('no remote-mcp');
    for (const p of catalog()) {
      expect(['supported', 'manual', 'limited']).toContain(p.status);
      expect(p.steps.length).toBeGreaterThan(0);
      expect(p.troubleshooting.length).toBeGreaterThan(0);
    }
  });

  it('token-holding adapters ask for credentials; cloud connectors ask for client creds', () => {
    const byKey = Object.fromEntries(catalog().map((p) => [p.key, p]));
    expect(byKey['custom-mcp'].needsCredentials).toBe(true);
    expect(byKey['chatgpt'].needsClientCreds).toBe(true);
    expect(byKey['chatgpt'].oauthRedirectUris!.length).toBeGreaterThan(0);
    expect(byKey['claude'].oauthRedirectUris).toContain('https://claude.ai/api/mcp/auth_callback');
  });
});

describe('ProvidersService — onboarding state', () => {
  it('reports connected only when a live grant exists', async () => {
    const { svc, prisma } = makeSvc();
    const agent = await prisma.connectAgent.create({
      data: { name: 'Claude connector', provider: 'claude', clientId: 'agt_x', developerId: USER.id },
    });
    prisma.connectConnection._rows.push(
      { id: 'c1', userId: USER.id, agentId: agent.id, status: 'SUSPENDED', lastActivityAt: null, expiresAt: null },
    );
    const out = await svc.onboarding(USER, 'https://a/api', 'https://w');
    expect(out.statuses.claude.connected).toBe(false);
    prisma.connectConnection._rows.push(
      { id: 'c2', userId: USER.id, agentId: agent.id, status: 'ACTIVE', lastActivityAt: new Date('2027-01-02'), expiresAt: null },
    );
    const out2 = await svc.onboarding(USER, 'https://a/api', 'https://w');
    expect(out2.statuses.claude.connected).toBe(true);
    expect(out2.statuses.chatgpt.connected).toBe(false);
    expect(out2.providers).toHaveLength(6);
  });

  it('marks a provider connected via an OAuth-consented external agent (DCR path)', async () => {
    const { svc, prisma } = makeSvc();
    // ChatGPT's own client — registered via DCR, owned by the registry user
    const ext = await prisma.connectAgent.create({
      data: { name: 'ChatGPT', provider: 'chatgpt', clientId: 'agt_dcr', developerId: 'registry-user' },
    });
    prisma.connectConnection._rows.push(
      { id: 'cx', userId: USER.id, agentId: ext.id, status: 'ACTIVE', lastActivityAt: null, expiresAt: null },
    );
    const out = await svc.onboarding(USER, 'https://a/api', 'https://w');
    expect(out.statuses.chatgpt.connected).toBe(true);
    expect(out.statuses.chatgpt.agents[0].clientId).toBe('agt_dcr');
  });
});

describe('ProvidersService — provision', () => {
  it('creates a provider-tagged agent + grant + credential pair', async () => {
    const { svc, prisma, audits } = makeSvc();
    const out = await svc.provision(USER, 'custom-mcp', {});
    expect(out.agent.provider).toBe('custom-mcp');
    expect(out.clientId).toMatch(/^agt_/);
    expect(out.credentials.accessToken).toMatch(/^oi_at_/);
    expect(prisma.connectAgent._rows[0].developerId).toBe(USER.id);
    expect(audits[0].action).toBe('connect.provider.agent_provisioned');
  });

  it('is idempotent — re-provision reuses the agent and rotates the pair', async () => {
    const { svc, prisma, conns } = makeSvc();
    const first = await svc.provision(USER, 'claude', {});
    const second = await svc.provision(USER, 'claude', {});
    expect(prisma.connectAgent._rows).toHaveLength(1);
    expect(second.agent.id).toBe(first.agent.id);
    expect(conns).toHaveLength(1);
    expect(second.credentials.accessToken).not.toBe(first.credentials.accessToken);
  });

  it('registers the provider\'s known OAuth callbacks on the agent', async () => {
    const { svc, prisma } = makeSvc();
    await svc.provision(USER, 'chatgpt', {});
    const agent = prisma.connectAgent._rows[0];
    expect(agent.redirectUris).toContain('https://chatgpt.com/connector_platform_oauth_redirect');
    // re-provisioning does not duplicate entries
    await svc.provision(USER, 'chatgpt', {});
    expect(prisma.connectAgent._rows[0].redirectUris.filter(
      (u: string) => u === 'https://chatgpt.com/connector_platform_oauth_redirect',
    )).toHaveLength(1);
  });

  it('mints a dev-prefixed client secret only when requested — hash stored, plaintext returned once', async () => {
    const { svc, prisma } = makeSvc();
    const bare = await svc.provision(USER, 'custom-rest', {});
    expect(bare.clientSecret).toBeNull();
    const withSecret = await svc.provision(USER, 'custom-rest', { secret: true });
    expect(withSecret.clientSecret).toMatch(/^oi_sk_dev_/);
    expect(prisma.connectAgent._rows[0].clientSecretHash).toBe(sha(withSecret.clientSecret!));
  });

  it('rejects unknown providers and non-active provisioned agents', async () => {
    const { svc, prisma } = makeSvc();
    await expect(svc.provision(USER, 'skynet', {})).rejects.toThrow('Unknown provider');
    const agent = await prisma.connectAgent.create({
      data: { name: 'x', provider: 'claude', clientId: 'agt_s', developerId: USER.id, status: 'SUSPENDED' },
    });
    void agent;
    await expect(svc.provision(USER, 'claude', {})).rejects.toThrow('suspended');
  });
});
