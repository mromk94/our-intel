/**
 * CONNECT-06 — MCP server specs. Real protocol round-trips through
 * InMemoryTransport: Client ↔ McpServer ↔ ConnectMcpService →
 * ConnectActionsService → stubbed domain services. The pipeline under
 * test is the REAL central engine — scope checks, approval gating and
 * the activity ledger all execute for real.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ConnectAgentsService } from './agents.service';
import { ConnectionsService } from './connections.service';
import { CredentialsService } from './credentials.service';
import { ConnectApprovalsService } from './approvals.service';
import { ConnectTasksService } from './tasks.service';
import { ConnectActionsService } from './actions.service';
import { ConnectMcpService } from './mcp.service';
import { MCP_TOOLS } from './mcp.tools';
import type { AgentContext } from './credentials.service';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

/* ---- stateful fake prisma (same harness as actions.spec.ts) -------- */

function makePrisma() {
  let seq = 0;
  const id = (p: string) => `${p}-${++seq}`;
  const users = new Map<string, any>();
  const agents: any[] = [];
  const connections: any[] = [];
  const permissions: any[] = [];
  const credentials: any[] = [];
  const activities: any[] = [];
  const approvals: any[] = [];
  const tasks: any[] = [];
  const audits: any[] = [];

  const now = () => new Date();
  const findConn = (where: any) => {
    if (where.userId_agentId) {
      return connections.find((c) => c.userId === where.userId_agentId.userId && c.agentId === where.userId_agentId.agentId) ?? null;
    }
    return connections.find((c) => c.id === where.id) ?? null;
  };
  const applyData = (row: any, data: any) => {
    for (const [k, v] of Object.entries(data)) row[k] = v;
    return row;
  };

  const prisma: any = {
    user: { findUnique: async ({ where }: any) => users.get(where.id) ?? null },
    connectAgent: {
      create: async ({ data }: any) => {
        const row = { status: 'ACTIVE', createdAt: now(), updatedAt: now(), suspendedAt: null, revokedAt: null, statusReason: null, statusById: null, ...data, id: id('agent') };
        agents.push(row); return row;
      },
      findUnique: async ({ where }: any) =>
        agents.find((a) => a.id === where.id || a.clientId === where.clientId) ?? null,
      update: async ({ where, data }: any) => applyData(agents.find((x) => x.id === where.id), { ...data, updatedAt: now() }),
    },
    connectConnection: {
      findUnique: async ({ where, include }: any) => {
        const c = findConn(where);
        if (!c) return null;
        const out = { ...c };
        if (include?.agent) out.agent = agents.find((a) => a.id === c.agentId);
        if (include?.user) out.user = users.get(c.userId);
        if (include?.permissions) out.permissions = permissions.filter((p) => p.connectionId === c.id);
        return out;
      },
      create: async ({ data }: any) => {
        const row = { connectedAt: null, expiresAt: null, revokedAt: null, lastActivityAt: null, createdAt: now(), updatedAt: now(), ...data, id: id('conn') };
        connections.push(row); return row;
      },
      update: async ({ where, data }: any) => applyData(connections.find((c) => c.id === where.id), { ...data, updatedAt: now() }),
      updateMany: async () => ({ count: 0 }),
    },
    connectPermission: {
      createMany: async ({ data }: any) => {
        data.forEach((d: any) => permissions.push({ id: id('perm'), enabled: true, approvalRequired: false, permissionLevel: 'READ', createdAt: now(), updatedAt: now(), ...d }));
        return { count: data.length };
      },
      findMany: async ({ where }: any) =>
        permissions.filter((p) =>
          p.connectionId === where.connectionId &&
          (where.enabled === undefined || p.enabled === where.enabled)),
      findUnique: async ({ where }: any) => {
        const { connectionId, permissionKey } = where.connectionId_permissionKey;
        return permissions.find((p) => p.connectionId === connectionId && p.permissionKey === permissionKey) ?? null;
      },
      deleteMany: async ({ where }: any) => {
        const keep = permissions.filter((p) => {
          if (p.connectionId !== where.connectionId) return true;
          if (where.permissionKey?.notIn && where.permissionKey.notIn.includes(p.permissionKey)) return true;
          return false;
        });
        const removed = permissions.length - keep.length;
        permissions.splice(0, permissions.length, ...keep);
        return { count: removed };
      },
    },
    connectCredential: {
      createMany: async ({ data }: any) => {
        data.forEach((d: any) => credentials.push({ id: id('cred'), revokedAt: null, lastUsedAt: null, replacedById: null, createdAt: now(), ...d }));
        return { count: data.length };
      },
      updateMany: async () => ({ count: 0 }),
      _rows: credentials,
    },
    connectActivity: {
      create: async ({ data }: any) => {
        if (data.idempotencyKey && activities.some((a) => a.connectionId === data.connectionId && a.idempotencyKey === data.idempotencyKey)) {
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        const row = { id: id('act'), createdAt: now(), ...data };
        activities.push(row); return row;
      },
      findFirst: async ({ where }: any) => activities.find((a) =>
        (!where.connectionId || a.connectionId === where.connectionId) &&
        (!where.idempotencyKey || a.idempotencyKey === where.idempotencyKey)) ?? null,
      findUnique: async ({ where }: any) => activities.find((a) => a.id === where.id) ?? null,
      findMany: async ({ where }: any) => activities.filter((a) =>
        (!where.userId || a.userId === where.userId) &&
        (!where.agentId || a.agentId === where.agentId) &&
        (!where.connectionId || a.connectionId === where.connectionId)),
      _rows: activities,
    },
    connectApproval: {
      create: async ({ data }: any) => { const row = { id: id('appr'), status: 'PENDING', decidedById: null, approvedAt: null, rejectedAt: null, reason: null, createdAt: now(), ...data }; approvals.push(row); return row; },
      findUnique: async ({ where }: any) => approvals.find((a) => a.id === where.id) ?? null,
      update: async ({ where, data }: any) => applyData(approvals.find((a) => a.id === where.id), data),
      _rows: approvals,
    },
    connectTask: {
      create: async ({ data }: any) => { const row = { id: id('task'), status: 'QUEUED', attempts: 0, createdAt: now(), updatedAt: now(), ...data }; tasks.push(row); return row; },
      findUnique: async ({ where }: any) => tasks.find((t) => t.id === where.id) ?? null,
      findMany: async ({ where }: any) => tasks.filter((t) =>
        (!where.agentId || t.agentId === where.agentId) &&
        (!where.connectionId || t.connectionId === where.connectionId) &&
        (!where.status || t.status === where.status)),
      update: async ({ where, data }: any) => applyData(tasks.find((t) => t.id === where.id), { ...data, updatedAt: now() }),
      _rows: tasks,
    },
    geoFollow: { findMany: async () => [], _rows: [] },
    areaFollow: { findMany: async () => [], _rows: [] },
    auditLog: { create: async ({ data }: any) => { audits.push(data); return data; }, _rows: audits },
    outboxEvent: { create: async ({ data }: any) => data },
    $transaction: async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)),
    _users: users,
    _permissions: permissions,
  };
  return prisma;
}

const USER: any = { id: 'u1', handle: 'user.one', status: 'ACTIVE', deletedAt: null, role: 'USER' };

const stub = <T extends object>(methods: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(methods).map(([k, v]) => [k, jest.fn().mockResolvedValue(v)])) as T;

function makeStack(scopes: string[]) {
  const prisma = makePrisma();
  const credentials = new CredentialsService(prisma);
  const connections = new ConnectionsService(prisma, credentials);
  const agents = new ConnectAgentsService(prisma);
  const approvals = new ConnectApprovalsService(prisma);
  const tasks = new ConnectTasksService(prisma, connections);
  const deps = {
    search: stub<any>({ run: { items: [{ id: 'r1', title: 'Bridge out' }], meta: {} } }),
    intel: stub<any>({
      findOne: { id: 'r1' }, list: { items: [], meta: {} },
      createDraft: { id: 'draft-1' }, listDrafts: [], publish: { id: 'pub-1' },
      updateDraft: { id: 'draft-1' }, correct: { id: 'r1' },
    }),
    map: stub<any>({ markers: { markers: [] }, around: { items: [] } }),
    interactions: stub<any>({
      react: { active: true }, unreact: { active: false },
      bookmark: { bookmarked: true }, unbookmark: { bookmarked: false },
      addComment: { comment: { id: 'c-1' } },
    }),
    social: stub<any>({
      follow: {}, unfollow: {}, followGeo: { followed: true }, unfollowGeo: {},
      followTopic: { followed: true }, unfollowTopic: {},
    }),
    incidents: stub<any>({ list: { items: [], meta: {} }, findOne: { id: 'i1' }, room: { incident: { id: 'i1' } } }),
    collections: stub<any>({ create: { id: 'col-1' }, list: { items: [], meta: {} }, addItem: {}, addArea: {} }),
    evidence: stub<any>({ signUpload: { url: 'u', storageKey: 'k' }, submit: { evidence: { id: 'e1' } }, listForReport: [] }),
    verification: stub<any>({ explain: { status: 'VERIFIED' }, confirm: { confirmation: { id: 'c1' } } }),
    notifications: stub<any>({ list: { items: [], meta: {} } }),
    categories: stub<any>({ listActive: [{ id: 'cat-1', key: 'infra', label: 'Infrastructure' }] }),
    routes: stub<any>({ analyze: { findings: [] }, listSaved: { items: [] }, save: { id: 'rt-1' }, remove: { removed: true } }),
    routines: stub<any>({ create: { id: 'rtn-1' }, listForAgent: [], pause: { id: 'rtn-1' }, resume: { id: 'rtn-1' }, update: { id: 'rtn-1' }, remove: { removed: true }, history: [] }),
    memory: stub<any>({
      listForAgent: { items: [] },
      remember: { id: 'mem-1', updated: false },
      update: { id: 'mem-1' },
      remove: { removed: true },
      payloadIsPrecise: false,
    }),
    collaborations: stub<any>({
      create: { id: 'collab-1' }, detail: { id: 'collab-1' }, listForAgent: { items: [] },
      delegate: { id: 'ctask-1' }, myTasks: { items: [] },
      respond: { id: 'ctask-1' }, start: { id: 'ctask-1' }, report: { id: 'ctask-1' },
      message: { id: 'cmsg-1' }, messages: { items: [] },
      consolidate: { id: 'collab-1', status: 'COMPLETED' },
    }),
    webhooks: stub<any>({
      registerForAgent: { id: 'wh-1', endpointUrl: 'https://hooks.example/x', events: ['report.created'], signingSecret: 'oi_whsec_x', status: 'ACTIVE' },
      listForAgent: [{ id: 'wh-1', events: ['report.created'], status: 'ACTIVE' }],
      updateForAgent: { id: 'wh-1', status: 'DISABLED' },
      removeForAgent: { deleted: true },
      historyForAgent: { webhook: { id: 'wh-1' }, deliveries: [] },
      testForAgent: { queued: true, deliveryId: 'd-1' },
    }),
    config: { get: () => ({ baseUrl: 'https://app.example' }) },
  };
  const limiter = { assertWithin: jest.fn().mockResolvedValue(undefined) };
  const actions = new ConnectActionsService(
    prisma, limiter as never, connections, approvals,
    deps.search, deps.intel, deps.map, deps.interactions, deps.social,
    deps.incidents, deps.collections, deps.evidence, deps.verification,
    deps.notifications, deps.categories, tasks, deps.routes, deps.routines,
    deps.webhooks as never, deps.memory, deps.collaborations as never, deps.config as never,
  );
  const mcp = new ConnectMcpService(actions, connections);
  prisma._users.set(USER.id, USER);
  return { prisma, agents, connections, approvals, tasks, actions, mcp, deps };
}

async function makeCtx(stack: ReturnType<typeof makeStack>, scopes: string[]) {
  const agent = await stack.agents.create(USER, {
    name: 'A', description: 'd', provider: 'claude', agentType: 'ASSISTANT' as const,
  });
  const { connection } = await stack.connections.connect(USER, { agentId: agent.id, scopes });
  const ctx: AgentContext = {
    agent: { ...agent, application: null }, user: USER, credential: { id: 'cred-1' } as never,
    connection: { ...connection, permissions: stack.prisma._permissions.filter((p: any) => p.connectionId === connection.id) },
  };
  return { ctx };
}

/** Spin up a real MCP client ↔ server pair over the in-memory transport. */
async function mcpClientFor(stack: ReturnType<typeof makeStack>, scopes: string[]) {
  const { ctx } = await makeCtx(stack, scopes);
  const server = stack.mcp.createServer(ctx);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.0.1' });
  await Promise.all([client.connect(clientT), server.connect(serverT)]);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as CallToolResult;
  return { client, server, ctx, call };
}

const sc = (r: CallToolResult) => (r.structuredContent ?? {}) as Record<string, any>;

/* ================================================================== */

describe('mcp — protocol surface', () => {
  it('tools/list exposes the full manifest with descriptions + input schemas', async () => {
    const stack = makeStack([]);
    const { client } = await mcpClientFor(stack, ['intel:read']);
    const { tools } = await client.listTools();
    expect(tools.length).toBe(MCP_TOOLS.length);
    expect(tools.length).toBeGreaterThanOrEqual(32);
    for (const t of tools) {
      expect(t.description).toBeTruthy();
      expect(t.inputSchema?.type).toBe('object');
    }
    const names = tools.map((t) => t.name);
    for (const required of [
      'search_reports', 'get_report', 'search_incidents', 'get_incident',
      'research_location', 'research_topic', 'get_verification_status',
      'find_related_reports', 'find_reports_needing_corroboration',
      'like_report', 'unlike_report', 'bookmark_report', 'remove_bookmark',
      'follow_location', 'follow_topic', 'create_comment', 'reply_to_comment',
      'prepare_report', 'check_duplicate_reports', 'attach_report_evidence',
      'submit_report', 'update_report', 'submit_observation',
      'get_saved_locations', 'save_location', 'create_intelligence_collection',
      'monitor_route', 'monitor_location', 'get_agent_tasks', 'cancel_agent_task',
      'get_connection_status', 'get_agent_permissions', 'get_agent_activity',
    ]) expect(names).toContain(required);
  });
});

describe('mcp — execution through the central engine', () => {
  it('search_reports → engine → domain service → structured result + ledger row', async () => {
    const stack = makeStack([]);
    const { call } = await mcpClientFor(stack, ['intel:search']);
    const res = await call('search_reports', { q: 'bridge' });
    expect(res.isError).toBeFalsy();
    expect(sc(res).executionStatus).toBe('SUCCEEDED');
    expect(sc(res).action).toBe('intel.search_reports');
    expect(stack.deps.search.run).toHaveBeenCalledTimes(1);
    const ledger = stack.prisma.connectActivity._rows;
    expect(ledger.at(-1).action).toBe('intel.search_reports');
    expect(ledger.at(-1).executionStatus).toBe('SUCCEEDED');
  });

  it('scope denial → isError with SCOPE_DENIED + authorization guidance', async () => {
    const stack = makeStack([]);
    const { call } = await mcpClientFor(stack, ['intel:read']);
    const res = await call('like_report', { reportId: 'r1' });
    expect(res.isError).toBe(true);
    expect(sc(res).error.code).toBe('SCOPE_DENIED');
    expect(sc(res).howToAuthorize).toContain('reactions:create');
    expect(stack.deps.interactions.react).not.toHaveBeenCalled();
    expect(stack.prisma.connectActivity._rows.at(-1).executionStatus).toBe('DENIED');
  });

  it('zod rejects malformed input before the engine runs', async () => {
    const stack = makeStack([]);
    const { call } = await mcpClientFor(stack, ['intel:search']);
    // missing required `q` on research_topic — SDK-level isError result
    const res = await call('research_topic', {});
    expect(res.isError).toBe(true);
    expect(JSON.stringify(res.content)).toContain('Input validation error');
    expect(stack.deps.search.run).not.toHaveBeenCalled();
  });

  it('approval-gated tool → PENDING_APPROVAL payload with retry instructions', async () => {
    const stack = makeStack([]);
    const { call } = await mcpClientFor(stack, ['comments:create']);
    const res = await call('create_comment', { reportId: 'r1', body: 'on scene now' });
    expect(res.isError).toBeFalsy();
    expect(sc(res).executionStatus).toBe('PENDING_APPROVAL');
    expect(sc(res).approval.id).toBeTruthy();
    expect(sc(res).guidance).toContain('approvalId');
    expect(stack.deps.interactions.addComment).not.toHaveBeenCalled();
  });

  it('approved tool call → retry with approvalId executes', async () => {
    const stack = makeStack([]);
    const { call } = await mcpClientFor(stack, ['comments:create']);
    const pending = await call('create_comment', { reportId: 'r1', body: 'ok' });
    const appr = stack.prisma.connectApproval._rows[0];
    appr.status = 'APPROVED'; appr.approvedAt = new Date();
    const done = await call('create_comment', {
      reportId: 'r1', body: 'ok', approvalId: sc(pending).approval.id,
    });
    expect(sc(done).executionStatus).toBe('SUCCEEDED');
    expect(stack.deps.interactions.addComment).toHaveBeenCalledWith('r1', USER, { body: 'ok' },
      expect.objectContaining({ agentId: 'agent-1', approved: true }));
  });

  it('idempotencyKey through MCP replays the stored execution', async () => {
    const stack = makeStack([]);
    const { call } = await mcpClientFor(stack, ['intel:search']);
    const first = await call('search_reports', { q: 'a', idempotencyKey: 'mcp-k1' });
    const second = await call('search_reports', { q: 'b', idempotencyKey: 'mcp-k1' });
    expect(sc(second).replay).toBe(true);
    expect(sc(second).executionId).toBe(sc(first).executionId);
    expect(stack.deps.search.run).toHaveBeenCalledTimes(1);
  });
});

describe('mcp — account tools', () => {
  it('get_connection_status reveals agent + delegating user + live grant', async () => {
    const stack = makeStack([]);
    const { call, ctx } = await mcpClientFor(stack, ['intel:read']);
    const res = await call('get_connection_status');
    const payload = sc(res);
    expect(payload.agent.name).toBe('A');
    expect(payload.user.handle).toBe('user.one');
    expect(payload.connection.authorizedScopes).toEqual(['intel:read']);
    expect(payload.connection.id).toBe(ctx.connection.id);
  });

  it('get_agent_permissions + get_agent_activity reflect connection state', async () => {
    const stack = makeStack([]);
    const { call } = await mcpClientFor(stack, ['intel:read', 'intel:search']);
    const perms = sc(await call('get_agent_permissions'));
    expect(perms.permissions.map((p: any) => p.key).sort()).toEqual(['intel:read', 'intel:search']);
    await call('search_reports', { q: 'x' });
    const act = sc(await call('get_agent_activity'));
    expect(act.activity.at(-1).action).toBe('intel.search_reports');
  });
});

describe('mcp — required behaviours', () => {
  it('report flow: check_duplicate_reports → prepare_report (pending) → submit_report', async () => {
    const stack = makeStack([]);
    const { call } = await mcpClientFor(stack, ['intel:search', 'reports:create']);
    const dup = await call('check_duplicate_reports', { q: 'bridge collapse' });
    expect(sc(dup).executionStatus).toBe('SUCCEEDED');
    const draft = await call('prepare_report', { title: 'bridge collapse', reportType: 'INCIDENT' });
    expect(sc(draft).executionStatus).toBe('PENDING_APPROVAL'); // RESTRICTED floor
    // user approves → submit the draft
    const appr = stack.prisma.connectApproval._rows[0];
    appr.status = 'APPROVED'; appr.approvedAt = new Date();
    const done = await call('prepare_report', {
      title: 'bridge collapse', reportType: 'INCIDENT', approvalId: appr.id,
    });
    expect(sc(done).executionStatus).toBe('SUCCEEDED');
    expect(stack.deps.intel.createDraft).toHaveBeenCalled();
  });

  it('verification distinction — get_verification_status exposes platform state', async () => {
    const stack = makeStack([]);
    const { call } = await mcpClientFor(stack, ['reports:read']);
    const res = await call('get_verification_status', { reportId: 'r1' });
    expect(sc(res).result.status).toBe('VERIFIED');
    expect(stack.deps.verification.explain).toHaveBeenCalledWith('r1');
  });

  it('monitor_location delegates to the route-monitor action with monitor.area', async () => {
    const stack = makeStack([]);
    const { call } = await mcpClientFor(stack, ['routes:monitor']);
    const res = await call('monitor_location', { payload: { targetType: 'ADMIN_AREA', targetId: 'aa-1' } });
    // routes:monitor is approval-floored → pending; after approval the task is created
    expect(sc(res).executionStatus).toBe('PENDING_APPROVAL');
    stack.prisma.connectApproval._rows[0].status = 'APPROVED';
    stack.prisma.connectApproval._rows[0].approvedAt = new Date();
    const done = await call('monitor_location', {
      payload: { targetType: 'ADMIN_AREA', targetId: 'aa-1' },
      approvalId: sc(res).approval.id,
    });
    expect(sc(done).executionStatus).toBe('SUCCEEDED');
    // monitor.area → a standing neighbourhood_watch routine on the task engine
    expect(stack.deps.routines.create).toHaveBeenCalledWith(
      expect.objectContaining({ user: expect.objectContaining({ id: 'u1' }) }),
      expect.objectContaining({
        routineKind: 'neighbourhood_watch',
        payload: expect.objectContaining({ adminAreaId: 'aa-1' }),
      }),
      'routes:monitor',
    );
  });
});
