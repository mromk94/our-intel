/**
 * CONNECT-05 — central action engine specs over a stateful fake.
 * Coverage is per category: every handler runs against stubbed domain
 * services, but the REAL pipeline executes — scope checks, strict
 * validation, idempotency, rate limit, approval gating, ledger writes.
 * The invariants proven here: no scope → no execution; honest failure;
 * approvals are bound and single-use; permission granted for one action
 * can never reach another action's scope.
 */
import { ConnectAgentsService } from './agents.service';
import { ConnectionsService } from './connections.service';
import { CredentialsService } from './credentials.service';
import { ConnectApprovalsService } from './approvals.service';
import { ConnectTasksService } from './tasks.service';
import { ConnectActionsService } from './actions.service';
import type { AgentContext } from './credentials.service';

function makePrisma() {
  let seq = 0;
  const id = (p: string) => `${p}-${++seq}`;
  const users = new Map<string, any>();
  const agents: any[] = [];
  const connections: any[] = [];
  const permissions: any[] = [];
  const activities: any[] = [];
  const approvals: any[] = [];
  const tasks: any[] = [];
  const credentials: any[] = [];
  const audits: any[] = [];
  const geoFollows: any[] = [];
  const areaFollows: any[] = [];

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
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) ?? null,
    },
    connectAgent: {
      create: async ({ data }: any) => {
        const row = { status: 'ACTIVE', createdAt: now(), updatedAt: now(), suspendedAt: null, revokedAt: null, statusReason: null, statusById: null, ...data, id: id('agent') };
        agents.push(row);
        return row;
      },
      findUnique: async ({ where, include }: any) => {
        const a = agents.find((x) => x.id === where.id || x.clientId === where.clientId) ?? null;
        return a && include?._count ? { ...a, _count: { connections: 0 } } : a;
      },
      findMany: async () => agents,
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
        connections.push(row);
        return row;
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
      upsert: async ({ where, create, update }: any) => {
        const { connectionId, permissionKey } = where.connectionId_permissionKey;
        const existing = permissions.find((p) => p.connectionId === connectionId && p.permissionKey === permissionKey);
        if (existing) { applyData(existing, { ...update, updatedAt: now() }); return existing; }
        const row = { id: id('perm'), createdAt: now(), updatedAt: now(), ...create };
        permissions.push(row);
        return row;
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
        for (const d of data) {
          if (credentials.some((c) => c.credentialHash === d.credentialHash)) {
            throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
          }
          credentials.push({ id: id('cred'), revokedAt: null, lastUsedAt: null, replacedById: null, createdAt: now(), ...d });
        }
        return { count: data.length };
      },
      findUnique: async ({ where }: any) => {
        const r = credentials.find((c) => c.credentialHash === where.credentialHash);
        if (!r) return null;
        const conn = connections.find((c) => c.id === r.connectionId);
        return {
          ...r,
          connection: conn && {
            ...conn,
            agent: agents.find((a) => a.id === conn.agentId),
            user: users.get(conn.userId),
            permissions: permissions.filter((p) => p.connectionId === conn.id),
          },
        };
      },
      update: async ({ where, data }: any) => applyData(credentials.find((c) => c.id === where.id), data),
      updateMany: async ({ where, data }: any) => {
        const rows = credentials.filter((r) =>
          (!where.connectionId || (where.connectionId.in ? where.connectionId.in.includes(r.connectionId) : r.connectionId === where.connectionId)) &&
          (!where.revokedAt || (where.revokedAt === null ? !r.revokedAt : true)) &&
          (!where.id || r.id === where.id));
        rows.forEach((r) => applyData(r, data));
        return { count: rows.length };
      },
      _rows: credentials,
    },
    connectActivity: {
      create: async ({ data }: any) => {
        // Real invariant — (connectionId, idempotencyKey) is unique.
        if (data.idempotencyKey && activities.some((a) => a.connectionId === data.connectionId && a.idempotencyKey === data.idempotencyKey)) {
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        const row = { id: id('act'), createdAt: now(), ...data };
        activities.push(row);
        return row;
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
      findMany: async ({ where }: any) => approvals.filter((a) => (!where.userId || a.userId === where.userId) && (!where.status || a.status === where.status)),
      update: async ({ where, data }: any) => applyData(approvals.find((a) => a.id === where.id), data),
      updateMany: async () => ({ count: 0 }),
      _rows: approvals,
    },
    connectTask: {
      create: async ({ data }: any) => { const row = { id: id('task'), status: 'QUEUED', attempts: 0, createdAt: now(), updatedAt: now(), ...data }; tasks.push(row); return row; },
      findUnique: async ({ where }: any) => tasks.find((t) => t.id === where.id) ?? null,
      findMany: async ({ where }: any) => tasks.filter((t) =>
        (!where.userId || t.userId === where.userId) &&
        (!where.agentId || t.agentId === where.agentId) &&
        (!where.connectionId || t.connectionId === where.connectionId) &&
        (!where.status || t.status === where.status)),
      update: async ({ where, data }: any) => applyData(tasks.find((t) => t.id === where.id), { ...data, updatedAt: now() }),
      _rows: tasks,
    },
    geoFollow: {
      findMany: async ({ where }: any) => geoFollows.filter((g) => g.userId === where.userId),
      _rows: geoFollows,
    },
    areaFollow: {
      findMany: async ({ where }: any) => areaFollows.filter((g) => g.userId === where.userId),
      _rows: areaFollows,
    },
    auditLog: {
      create: async ({ data }: any) => { audits.push(data); return data; },
      _rows: audits,
    },
    outboxEvent: { create: async ({ data }: any) => data },
    $transaction: async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)),
    _users: users,
    _agents: agents,
    _connections: connections,
    _permissions: permissions,
  };
  return prisma;
}

const USER: any = { id: 'u1', handle: 'user.one', status: 'ACTIVE', deletedAt: null, role: 'USER' };

/** Domain service stubs — handlers must call INTO these, never around them. */
const makeDeps = () => ({
  search: { run: jest.fn().mockResolvedValue({ items: [{ id: 'rep-1' }], meta: {} }) },
  intel: {
    findOne: jest.fn().mockResolvedValue({ id: '11111111-1111-4111-8111-111111111111', categoryId: 'cat-1', countryId: 'ct-1' }),
    list: jest.fn().mockResolvedValue({ items: [], meta: {} }),
    createDraft: jest.fn().mockResolvedValue({ id: '22222222-2222-4222-8222-222222222222' }),
    updateDraft: jest.fn().mockResolvedValue({ id: '22222222-2222-4222-8222-222222222222' }),
    listDrafts: jest.fn().mockResolvedValue([{ id: 'd1' }]),
    publish: jest.fn().mockResolvedValue({ id: '33333333-3333-4333-8333-333333333333' }),
    correct: jest.fn().mockResolvedValue({ id: '33333333-3333-4333-8333-333333333333' }),
  },
  map: {
    markers: jest.fn().mockResolvedValue({ markers: [] }),
    around: jest.fn().mockResolvedValue({ items: [] }),
  },
  interactions: {
    react: jest.fn().mockResolvedValue({ reacted: true }),
    unreact: jest.fn().mockResolvedValue({ reacted: false }),
    bookmark: jest.fn().mockResolvedValue({ bookmarked: true }),
    unbookmark: jest.fn().mockResolvedValue({ bookmarked: false }),
    addComment: jest.fn().mockResolvedValue({ comment: { id: '44444444-4444-4444-8444-444444444444' } }),
  },
  social: {
    follow: jest.fn().mockResolvedValue({ following: true }),
    unfollow: jest.fn().mockResolvedValue({ following: false }),
    followGeo: jest.fn().mockResolvedValue({ followed: true }),
    unfollowGeo: jest.fn().mockResolvedValue({ followed: false }),
    followTopic: jest.fn().mockResolvedValue({ followed: true }),
    unfollowTopic: jest.fn().mockResolvedValue({ followed: false }),
  },
  incidents: {
    list: jest.fn().mockResolvedValue({ items: [], meta: {} }),
    findOne: jest.fn().mockResolvedValue({ id: 'inc-1' }),
    room: jest.fn().mockResolvedValue({ incident: { id: 'inc-1' }, updates: [] }),
  },
  collections: {
    create: jest.fn().mockResolvedValue({ id: '55555555-5555-4555-8555-555555555555' }),
    list: jest.fn().mockResolvedValue({ items: [], meta: {} }),
    addItem: jest.fn().mockResolvedValue({ added: true }),
    addArea: jest.fn().mockResolvedValue({ added: true }),
  },
  evidence: {
    signUpload: jest.fn().mockResolvedValue({ url: 'https://sig', storageKey: 'k' }),
    submit: jest.fn().mockResolvedValue({ evidence: { id: '66666666-6666-4666-8666-666666666666' } }),
    listForReport: jest.fn().mockResolvedValue([{ id: 'ev-1' }]),
  },
  verification: {
    explain: jest.fn().mockResolvedValue({ status: 'UNVERIFIED', tally: {} }),
    confirm: jest.fn().mockResolvedValue({ confirmation: { id: 'cn-1' }, tally: {} }),
    assess: jest.fn().mockResolvedValue({
      label: 'AI_ASSISTED_ASSESSMENT',
      assessment: { id: '77777777-7777-4777-8777-777777777777', stance: 'SUPPORTS' },
      reviewId: null,
    }),
    listAssessments: jest.fn().mockResolvedValue({ label: 'AI_ASSISTED_ASSESSMENT', items: [] }),
    addSource: jest.fn().mockResolvedValue({
      source: { id: '88888888-8888-4888-8888-888888888888' }, duplicate: false, reviewId: null,
    }),
    listSources: jest.fn().mockResolvedValue({ items: [] }),
    requestCorroboration: jest.fn().mockResolvedValue({ requested: true, already: false }),
    history: jest.fn().mockResolvedValue({ decisions: [], reviews: [], confirmations: [] }),
  },
  notifications: {
    list: jest.fn().mockResolvedValue({ items: [], meta: {} }),
  },
  categories: {
    listActive: jest.fn().mockResolvedValue([{ id: 'cat-1', key: 'infrastructure', label: 'Infrastructure' }]),
  },
  routes: {
    analyze: jest.fn().mockResolvedValue({ findings: [], endpoints: { savedRouteId: null } }),
    listSaved: jest.fn().mockResolvedValue({ items: [] }),
    save: jest.fn().mockResolvedValue({ id: '99999999-9999-4999-8999-999999999999' }),
    remove: jest.fn().mockResolvedValue({ removed: true }),
  },
  routines: {
    create: jest.fn().mockResolvedValue({ id: '88888888-8888-4888-8888-888888888888' }),
    listForAgent: jest.fn().mockResolvedValue([]),
    pause: jest.fn().mockResolvedValue({ id: '88888888-8888-4888-8888-888888888888', status: 'PAUSED' }),
    resume: jest.fn().mockResolvedValue({ id: '88888888-8888-4888-8888-888888888888', status: 'QUEUED' }),
    update: jest.fn().mockResolvedValue({ id: '88888888-8888-4888-8888-888888888888' }),
    remove: jest.fn().mockResolvedValue({ removed: true }),
    history: jest.fn().mockResolvedValue([]),
  },
  memory: {
    listForAgent: jest.fn().mockResolvedValue({ items: [] }),
    remember: jest.fn().mockResolvedValue({ id: 'mem-1', updated: false }),
    update: jest.fn().mockResolvedValue({ id: 'mem-1' }),
    remove: jest.fn().mockResolvedValue({ removed: true }),
    payloadIsPrecise: jest.fn().mockReturnValue(false),
    forbiddenPrecise: jest.fn(() => { throw new Error('SCOPE_DENIED'); }),
  },
  collaborations: {
    create: jest.fn().mockResolvedValue({ id: 'collab-1' }),
    detail: jest.fn().mockResolvedValue({ id: 'collab-1' }),
    listForAgent: jest.fn().mockResolvedValue({ items: [] }),
    delegate: jest.fn().mockResolvedValue({ id: 'ctask-1' }),
    myTasks: jest.fn().mockResolvedValue({ items: [] }),
    respond: jest.fn().mockResolvedValue({ id: 'ctask-1' }),
    start: jest.fn().mockResolvedValue({ id: 'ctask-1' }),
    report: jest.fn().mockResolvedValue({ id: 'ctask-1' }),
    message: jest.fn().mockResolvedValue({ id: 'cmsg-1' }),
    messages: jest.fn().mockResolvedValue({ items: [] }),
    consolidate: jest.fn().mockResolvedValue({ id: 'collab-1', status: 'COMPLETED' }),
  },
  webhooks: {
    registerForAgent: jest.fn().mockResolvedValue({ id: '77777777-7777-4777-8777-777777777777', endpointUrl: 'https://hooks.example/x', events: ['report.created'], signingSecret: 'oi_whsec_x', status: 'ACTIVE' }),
    listForAgent: jest.fn().mockResolvedValue([{ id: '77777777-7777-4777-8777-777777777777', events: ['report.created'], status: 'ACTIVE' }]),
    updateForAgent: jest.fn().mockResolvedValue({ id: '77777777-7777-4777-8777-777777777777', status: 'DISABLED' }),
    removeForAgent: jest.fn().mockResolvedValue({ deleted: true }),
    historyForAgent: jest.fn().mockResolvedValue({ webhook: { id: '77777777-7777-4777-8777-777777777777' }, deliveries: [] }),
    testForAgent: jest.fn().mockResolvedValue({ queued: true, deliveryId: 'd-1' }),
  },
});

function makeStack(scopes: string[], opts: { approvalFor?: string[] } = {}) {
  const prisma = makePrisma();
  const credentials = new CredentialsService(prisma);
  const connections = new ConnectionsService(prisma, credentials);
  const agents = new ConnectAgentsService(prisma);
  const approvals = new ConnectApprovalsService(prisma);
  const tasks = new ConnectTasksService(prisma, connections);
  const deps = makeDeps();
  const limiter = { assertWithin: jest.fn().mockResolvedValue(undefined) };
  const actions = new ConnectActionsService(
    prisma, limiter as never, connections, approvals,
    deps.search as never, deps.intel as never, deps.map as never,
    deps.interactions as never, deps.social as never, deps.incidents as never,
    deps.collections as never, deps.evidence as never, deps.verification as never,
    deps.notifications as never, deps.categories as never, tasks,
    deps.routes as never, deps.routines as never, deps.memory as never, deps.collaborations as never, deps.webhooks as never,
    { get: () => ({ baseUrl: 'https://app.example' }) } as never,
  );
  prisma._users.set(USER.id, USER);
  return { prisma, agents, connections, approvals, tasks, actions, deps, limiter };
}

async function makeCtx(stack: ReturnType<typeof makeStack>, scopes: string[], over: { approvalFor?: string[] } = {}) {
  const agent = await stack.agents.create(USER, {
    name: 'A', description: 'd', provider: 'claude', agentType: 'ASSISTANT' as const,
  });
  const { connection } = await stack.connections.connect(USER, { agentId: agent.id, scopes });
  for (const k of over.approvalFor ?? []) {
    const p = stack.prisma._permissions.find((x: any) => x.connectionId === connection.id && x.permissionKey === k);
    if (p) p.approvalRequired = true;
  }
  const ctx: AgentContext = {
    agent: { ...agent, application: null }, user: USER, credential: { id: 'cred-1' } as never,
    connection: { ...connection, permissions: stack.prisma._permissions.filter((p: any) => p.connectionId === connection.id) },
  };
  return { ctx, agent, connection };
}

/* ================================================================== */

describe('action engine — catalog + enforcement', () => {
  it('catalog lists every action with its required scope and grant state', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['intel:read', 'intel:search']);
    const cat = await stack.actions.catalog(ctx);
    expect(cat.length).toBeGreaterThanOrEqual(35);
    const search = cat.find((a) => a.id === 'intel.search_reports');
    expect(search?.granted).toBe(true);
    const submit = cat.find((a) => a.id === 'reporting.submit');
    expect(submit?.granted).toBe(false);
    expect(submit?.requiredScope).toBe('reports:create');
    expect(cat.every((a) => a.requiredScope && a.category)).toBe(true);
  });

  it('unknown action → UNKNOWN_ACTION', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['intel:read']);
    await expect(stack.actions.execute(ctx, { action: 'admin.drop_everything' }))
      .rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'UNKNOWN_ACTION' }) });
  });

  it('scope denial — denied rows land in the activity ledger', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['intel:read']);
    await expect(stack.actions.execute(ctx, { action: 'community.like', input: { reportId: 'r1' } }))
      .rejects.toMatchObject({ status: 403, response: expect.objectContaining({ code: 'SCOPE_DENIED', requiredScope: 'reactions:create' }) });
    expect(stack.deps.interactions.react).not.toHaveBeenCalled();
    const rows = stack.prisma.connectActivity._rows;
    expect(rows.at(-1).executionStatus).toBe('DENIED');
    expect(rows.at(-1).action).toBe('community.like');
  });

  it('no cross-permission bypass — intel:search never reaches reporting.submit', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['intel:search', 'reports:create']);
    // strip the permission row but keep authorizedScopes — checkScope needs BOTH
    const conn = stack.prisma._connections[0];
    stack.prisma._permissions.splice(
      0, stack.prisma._permissions.length,
      ...stack.prisma._permissions.filter((p: any) => p.permissionKey !== 'reports:create'),
    );
    conn.authorizedScopes = ['intel:search'];
    await expect(stack.actions.execute(ctx, { action: 'reporting.submit', input: { draftId: 'd1' } }))
      .rejects.toMatchObject({ status: 403 });
    expect(stack.deps.intel.publish).not.toHaveBeenCalled();
  });

  it('strict validation — wrong shapes are refused before the handler runs', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['locations:read']);
    await expect(stack.actions.execute(ctx, {
      action: 'intel.geo_search',
      input: { minLng: 'wut', minLat: 0, maxLng: 1, maxLat: 1 },
    })).rejects.toMatchObject({ status: 400 });
    await expect(stack.actions.execute(ctx, {
      action: 'intel.geo_search',
      input: { minLng: 0, minLat: 0, maxLng: 1, maxLat: 1, limit: 500 },
    })).rejects.toMatchObject({ status: 400 });
    expect(stack.deps.map.markers).not.toHaveBeenCalled();
  });

  it('idempotent replay — same key returns the stored execution, handler runs once', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['intel:search']);
    const first: any = await stack.actions.execute(ctx, {
      action: 'intel.search_reports', input: { q: 'flood' }, idempotencyKey: 'k-1',
    });
    expect(first.executionStatus).toBe('SUCCEEDED');
    const second: any = await stack.actions.execute(ctx, {
      action: 'intel.search_reports', input: { q: 'different' }, idempotencyKey: 'k-1',
    });
    expect(second.replay).toBe(true);
    expect(second.executionId).toBe(first.executionId);
    expect(stack.deps.search.run).toHaveBeenCalledTimes(1);
  });

  it('idempotency key reuse across actions → IDEMPOTENCY_CONFLICT', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['intel:search', 'intel:read']);
    await stack.actions.execute(ctx, {
      action: 'intel.search_reports', input: { q: 'x' }, idempotencyKey: 'k-9',
    });
    await expect(stack.actions.execute(ctx, {
      action: 'intel.list_reports', input: {}, idempotencyKey: 'k-9',
    })).rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'IDEMPOTENCY_CONFLICT' }) });
  });

  it('honest failure — handler throws → FAILED row, replay never reports success', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['intel:search']);
    stack.deps.search.run.mockRejectedValueOnce(new Error('search backend down'));
    await expect(stack.actions.execute(ctx, {
      action: 'intel.search_reports', input: { q: 'x' }, idempotencyKey: 'k-f',
    })).rejects.toThrow('search backend down');
    const row = stack.prisma.connectActivity._rows.at(-1);
    expect(row.executionStatus).toBe('FAILED');
    expect(row.metadata.error).toBe('Error');
    // replaying the key surfaces the failure — never a fabricated success
    await expect(stack.actions.execute(ctx, {
      action: 'intel.search_reports', input: { q: 'x' }, idempotencyKey: 'k-f',
    })).rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'EXECUTION_FAILED' }) });
  });
});

describe('action engine — approval gate', () => {
  it('approval-floored action → PENDING_APPROVAL, approval row bound to payload', async () => {
    const stack = makeStack([]);
    const { ctx, agent } = await makeCtx(stack, ['comments:create']);
    const res: any = await stack.actions.execute(ctx, {
      action: 'community.comment', input: { reportId: 'r1', body: 'on scene' },
    });
    expect(res.executionStatus).toBe('PENDING_APPROVAL');
    const appr = stack.prisma.connectApproval._rows[0];
    expect(appr.requestedAction).toBe('community.comment');
    expect(appr.actionPayload.input.body).toBe('on scene');
    expect(stack.deps.interactions.addComment).not.toHaveBeenCalled();
  });

  it('approved + bound payload executes; approval is single-use', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['comments:create']);
    const pending: any = await stack.actions.execute(ctx, {
      action: 'community.comment', input: { reportId: 'r1', body: 'ok' },
    });
    const appr = stack.prisma.connectApproval._rows[0];
    appr.status = 'APPROVED'; appr.approvedAt = new Date();
    const done: any = await stack.actions.execute(ctx, {
      action: 'community.comment', input: { reportId: 'r1', body: 'ok' },
      approvalId: pending.approval.id,
    });
    expect(done.executionStatus).toBe('SUCCEEDED');
    expect(stack.deps.interactions.addComment).toHaveBeenCalledWith('r1', USER, { body: 'ok' },
      expect.objectContaining({ agentId: 'agent-1', approved: true }));
    // single-use — second execution with the same approval refuses
    await expect(stack.actions.execute(ctx, {
      action: 'community.comment', input: { reportId: 'r1', body: 'ok' },
      approvalId: pending.approval.id,
    })).rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'APPROVAL_CONSUMED' }) });
  });

  it('payload mismatch — approving one input cannot authorize another', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['comments:create']);
    const pending: any = await stack.actions.execute(ctx, {
      action: 'community.comment', input: { reportId: 'r1', body: 'safe text' },
    });
    const appr = stack.prisma.connectApproval._rows[0];
    appr.status = 'APPROVED'; appr.approvedAt = new Date();
    await expect(stack.actions.execute(ctx, {
      action: 'community.comment', input: { reportId: 'r1', body: 'CHANGED text' },
      approvalId: pending.approval.id,
    })).rejects.toMatchObject({ status: 403, response: expect.objectContaining({ code: 'APPROVAL_MISMATCH' }) });
    expect(stack.deps.interactions.addComment).not.toHaveBeenCalled();
    expect(stack.prisma.connectActivity._rows.at(-1).executionStatus).toBe('DENIED');
  });

  it('approval raised for one connection cannot be spent on another', async () => {
    const stack = makeStack([]);
    const a = await makeCtx(stack, ['comments:create']);
    const b = await makeCtx(stack, ['comments:create']);
    const pending: any = await stack.actions.execute(a.ctx, {
      action: 'community.comment', input: { reportId: 'r1', body: 'x' },
    });
    stack.prisma.connectApproval._rows[0].status = 'APPROVED';
    await expect(stack.actions.execute(b.ctx, {
      action: 'community.comment', input: { reportId: 'r1', body: 'x' },
      approvalId: pending.approval.id,
    })).rejects.toMatchObject({ status: 404 });
    expect(stack.deps.interactions.addComment).not.toHaveBeenCalled();
  });
});

describe('action engine — category coverage', () => {
  it('INTELLIGENCE — search normalizes filters and returns the service result', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['intel:search']);
    const res: any = await stack.actions.execute(ctx, {
      action: 'intel.search_reports',
      input: { q: 'bridge', verification: 'VERIFIED', limit: 10, junk: 'dropped' },
    });
    expect(res.executionStatus).toBe('SUCCEEDED');
    const call = stack.deps.search.run.mock.calls[0][0];
    expect(call.q).toBe('bridge');
    expect(call.verification).toBe('VERIFIED');
    expect(call.junk).toBeUndefined(); // whitelist — unknown keys dropped
    expect(res.result.items).toHaveLength(1);
  });

  it('INTELLIGENCE — related_reports composes findOne → search without bespoke logic', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['intel:research']);
    const res: any = await stack.actions.execute(ctx, {
      action: 'intel.related_reports', input: { reportId: 'r1' },
    });
    expect(stack.deps.intel.findOne).toHaveBeenCalledWith('r1', USER);
    const q = stack.deps.search.run.mock.calls[0][0];
    expect(q.categoryId).toBe('cat-1');
    expect(res.resourceId).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('COMMUNITY — like/bookmark/follow call the real services with the user context', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['reactions:create', 'bookmarks:create', 'locations:follow', 'accounts:follow']);
    await stack.actions.execute(ctx, { action: 'community.like', input: { reportId: 'r1' } });
    expect(stack.deps.interactions.react).toHaveBeenCalledWith('REPORT', 'r1', 'UPVOTE', USER,
      expect.objectContaining({ agentId: 'agent-1' }));
    await stack.actions.execute(ctx, { action: 'community.follow_location', input: { targetType: 'LOCALITY', targetId: 'loc-1' } });
    expect(stack.deps.social.followGeo).toHaveBeenCalledWith('u1', 'LOCALITY', 'loc-1');
    await stack.actions.execute(ctx, { action: 'community.follow_account', input: { userId: 'u2' } });
    expect(stack.deps.social.follow).toHaveBeenCalledWith('u1', 'u2');
  });

  it('REPORTING — draft lifecycle runs through intel service; submit is approval-floored', async () => {
    const stack = makeStack([]);
    const { ctx, agent } = await makeCtx(stack, ['reports:create', 'reports:read', 'reports:update']);
    // drafts write → approval floor raises PENDING (RESTRICTED tier)
    const draft: any = await stack.actions.execute(ctx, {
      action: 'reporting.create_draft',
      input: { title: 'bridge out', reportType: 'INCIDENT', countryId: 'ct-1' },
    });
    expect(draft.executionStatus).toBe('PENDING_APPROVAL');
    expect(stack.deps.intel.createDraft).not.toHaveBeenCalled();
    // approve and execute — provenance stamped server-side from ctx
    const appr = stack.prisma.connectApproval._rows[0];
    appr.status = 'APPROVED'; appr.approvedAt = new Date();
    const done: any = await stack.actions.execute(ctx, {
      action: 'reporting.create_draft',
      input: { title: 'bridge out', reportType: 'INCIDENT', countryId: 'ct-1' },
      approvalId: appr.id,
    });
    expect(done.executionStatus).toBe('SUCCEEDED');
    expect(done.resourceId).toBe('22222222-2222-4222-8222-222222222222');
    expect(stack.deps.intel.createDraft).toHaveBeenCalledWith(
      USER, expect.anything(), { via: 'AI_ASSISTED', agentId: agent.id });
    // drafts list is a plain read — no approval
    const list: any = await stack.actions.execute(ctx, { action: 'reporting.list_drafts', input: {} });
    expect(list.executionStatus).toBe('SUCCEEDED');
  });

  it('REPORTING — submit stamps provenance + returns publicRef, status and link', async () => {
    const stack = makeStack([]);
    stack.deps.intel.publish.mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333',
      publicRef: 'OI-2027-0042', lifecycle: 'PUBLISHED',
      verificationStatus: 'UNVERIFIED', visibility: 'PUBLIC',
    });
    const { ctx, agent } = await makeCtx(stack, ['reports:create']);
    const pending: any = await stack.actions.execute(ctx, {
      action: 'reporting.submit', input: { draftId: 'draft-1' },
    });
    expect(pending.executionStatus).toBe('PENDING_APPROVAL');
    const appr = stack.prisma.connectApproval._rows[0];
    appr.status = 'APPROVED'; appr.approvedAt = new Date();
    const done: any = await stack.actions.execute(ctx, {
      action: 'reporting.submit', input: { draftId: 'draft-1' }, approvalId: appr.id,
    });
    expect(stack.deps.intel.publish).toHaveBeenCalledWith(
      'draft-1', USER, { agentId: agent.id, approved: true });
    expect(done.result.publicRef).toBe('OI-2027-0042');
    expect(done.result.provenance).toBe('AI_PREPARED_HUMAN_APPROVED');
    expect(done.result.url).toBe('https://app.example/reports/OI-2027-0042');
  });

  it('VERIFICATION — queue is UNVERIFIED-only; evidence listing needs intel:research', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['reports:corroborate']);
    const res: any = await stack.actions.execute(ctx, {
      action: 'verification.corroboration_queue', input: { countryId: 'ct-1' },
    });
    expect(res.executionStatus).toBe('PENDING_APPROVAL'); // reports:corroborate is approval-floored
    // a research-scoped action is denied on the same connection — no lateral reach
    await expect(stack.actions.execute(ctx, {
      action: 'verification.list_evidence', input: { reportId: 'r1' },
    })).rejects.toMatchObject({ status: 403 });
  });

  it('VERIFICATION — eyewitness needs the user\'s verbatim statement + approval; provenance stamped', async () => {
    const stack = makeStack([]);
    const { ctx, agent, connection } = await makeCtx(stack, ['reports:confirm-eyewitness']);
    // anti-fabrication — no statement / thin statement refused before pending
    await expect(stack.actions.execute(ctx, {
      action: 'verification.confirm_eyewitness', input: { reportId: 'r1' },
    })).rejects.toMatchObject({ status: 400 });
    await expect(stack.actions.execute(ctx, {
      action: 'verification.confirm_eyewitness',
      input: { reportId: 'r1', statement: 'was there' },
    })).rejects.toMatchObject({ status: 400 });
    const statement = 'I was standing on the corner when it happened — saw the arc myself.';
    const pending: any = await stack.actions.execute(ctx, {
      action: 'verification.confirm_eyewitness', input: { reportId: 'r1', statement },
    });
    expect(pending.executionStatus).toBe('PENDING_APPROVAL');
    // the approval payload carries the exact statement the user must approve
    expect(stack.prisma.connectApproval._rows[0].actionPayload.input.statement).toBe(statement);
    const appr = stack.prisma.connectApproval._rows[0];
    appr.status = 'APPROVED'; appr.approvedAt = new Date();
    await stack.actions.execute(ctx, {
      action: 'verification.confirm_eyewitness', input: { reportId: 'r1', statement },
      approvalId: appr.id,
    });
    expect(stack.deps.verification.confirm).toHaveBeenCalledWith(
      'u1', 'r1',
      { type: 'FIRSTHAND_EYEWITNESS', note: statement },
      { agentId: agent.id, connectionId: connection.id },
    );
  });

  it('VERIFICATION — corroboration stack: assess is AUTO, sources approval-gated, all labelled', async () => {
    const stack = makeStack([]);
    const { ctx, agent, connection } = await makeCtx(stack, [
      'verification:assess', 'verification:sources', 'intel:read', 'reports:read', 'reports:corroborate',
    ]);
    // layer 1 — assessment records a labelled AI analysis (AUTO tier)
    const a: any = await stack.actions.execute(ctx, {
      action: 'verification.assess',
      input: {
        reportId: 'r1',
        summary: 'Two independent reports describe the same event; timestamps consistent.',
        stance: 'SUPPORTS',
        missingInfo: ['exact street number'],
        junk: 'dropped',
      },
    });
    expect(a.executionStatus).toBe('SUCCEEDED');
    expect(stack.deps.verification.assess).toHaveBeenCalledWith(
      'u1', 'r1',
      expect.objectContaining({ stance: 'SUPPORTS' }),
      { agentId: agent.id, connectionId: connection.id },
    );
    const assessInput = stack.deps.verification.assess.mock.calls[0][2].findings;
    expect(assessInput.missingInfo).toEqual(['exact street number']);
    expect(assessInput.junk).toBeUndefined();
    // layer 2 — independent source is approval-gated (writes to the public record)
    const s: any = await stack.actions.execute(ctx, {
      action: 'verification.register_source',
      input: {
        reportId: 'r1', url: 'https://news.example/x', publisher: 'News',
        excerpt: 'Utility confirms the failure at 18:40 on Elm Street.',
      },
    });
    expect(s.executionStatus).toBe('PENDING_APPROVAL');
    expect(stack.deps.verification.addSource).not.toHaveBeenCalled();
    // layer 4 — the audit trail is a read
    const h: any = await stack.actions.execute(ctx, {
      action: 'verification.history', input: { reportId: 'r1' },
    });
    expect(stack.deps.verification.history).toHaveBeenCalledWith('r1');
    expect(h.executionStatus).toBe('SUCCEEDED');
  });

  it('VERIFICATION — observation paths stamp agent provenance on the confirmation', async () => {
    const stack = makeStack([]);
    const { ctx, agent, connection } = await makeCtx(stack, ['reports:corroborate']);
    const pending: any = await stack.actions.execute(ctx, {
      action: 'verification.submit_observation',
      input: { reportId: 'r1', type: 'INDEPENDENT_OBSERVER', note: 'saw it from across the street' },
    });
    const appr = stack.prisma.connectApproval._rows[0];
    appr.status = 'APPROVED'; appr.approvedAt = new Date();
    await stack.actions.execute(ctx, {
      action: 'verification.submit_observation',
      input: { reportId: 'r1', type: 'INDEPENDENT_OBSERVER', note: 'saw it from across the street' },
      approvalId: appr.id,
    });
    expect(stack.deps.verification.confirm).toHaveBeenCalledWith(
      'u1', 'r1',
      { type: 'INDEPENDENT_OBSERVER', note: 'saw it from across the street' },
      { agentId: agent.id, connectionId: connection.id },
    );
    // no status-write action exists in the catalog — layer 4 is unreachable
    expect(Object.keys(await import('./actions.registry').then((m) => m.CONNECT_ACTIONS))
      .filter((id) => /verif/.test(id))).not.toContain('verification.decide');
  });

  it('PERSONAL — task + collection + notifications run under the right scopes', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['tasks:manage', 'collections:create', 'notifications:receive', 'locations:read']);
    const t: any = await stack.actions.execute(ctx, {
      action: 'personal.create_task', input: { taskType: 'monitor.area', payload: { area: 'downtown' } },
    });
    expect(t.executionStatus).toBe('SUCCEEDED');
    expect(t.resourceId).toMatch(/^task-/);
    const c: any = await stack.actions.execute(ctx, {
      action: 'personal.create_collection', input: { name: 'watchlist', kind: 'WATCH' },
    });
    expect(stack.deps.collections.create).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'WATCH' }), expect.objectContaining({ agentId: 'agent-1' }));
    expect(c.resourceId).toBe('55555555-5555-4555-8555-555555555555');
    const n: any = await stack.actions.execute(ctx, { action: 'personal.notifications', input: { limit: 5 } });
    expect(stack.deps.notifications.list).toHaveBeenCalledWith('u1', { limit: 5 });
    expect(n.executionStatus).toBe('SUCCEEDED');
    // saved locations reads the user's own rows
    stack.prisma.geoFollow._rows.push({ id: 'g1', userId: 'u1', targetType: 'LOCALITY', targetId: 'l1' });
    const saved: any = await stack.actions.execute(ctx, { action: 'personal.saved_locations', input: {} });
    expect(saved.result.geoFollows).toHaveLength(1);
  });

  it('ROUTES — corridor analysis is privacy-gated; saved routes approval-floored', async () => {
    const stack = makeStack([]);
    // routes:analyze alone — no coordinate or place access
    const { ctx } = await makeCtx(stack, ['routes:analyze']);
    // raw lat/lng needs the independently-granted locations:precise
    await expect(stack.actions.execute(ctx, {
      action: 'routes.analyze',
      input: {
        origin: { kind: 'point', lat: 6.45, lng: 3.4 },
        destination: { kind: 'point', lat: 6.5, lng: 3.44 },
      },
    })).rejects.toMatchObject({ status: 403 });
    expect(stack.deps.routes.analyze).not.toHaveBeenCalled();
    // named places need locations:read
    await expect(stack.actions.execute(ctx, {
      action: 'routes.analyze',
      input: {
        origin: { kind: 'locality', localityId: 'loc-1' },
        destination: { kind: 'point', lat: 6.5, lng: 3.44 },
      },
    })).rejects.toMatchObject({ status: 403 });
    // a saved route needs neither — the user already stored those coords
    const saved: any = await stack.actions.execute(ctx, {
      action: 'routes.analyze', input: { routeId: 'rt-1' },
    });
    expect(saved.executionStatus).toBe('SUCCEEDED');
    expect(stack.deps.routes.analyze).toHaveBeenCalledWith(
      USER, { routeId: 'rt-1' }, { precise: false });

    // without routes:analyze the action is unreachable at all
    const denied = await makeCtx(stack, ['intel:search']);
    await expect(stack.actions.execute(denied.ctx, {
      action: 'routes.analyze', input: { routeId: 'rt-1' },
    })).rejects.toMatchObject({ status: 403 });
  });

  it('ROUTES — precise grant unlocks coordinates and full-fidelity geometry', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['routes:analyze', 'locations:precise', 'locations:read']);
    const res: any = await stack.actions.execute(ctx, {
      action: 'routes.analyze',
      input: {
        origin: { kind: 'point', lat: 6.45, lng: 3.4, label: 'Lekki' },
        destination: { kind: 'locality', localityId: 'loc-1' },
        corridorKm: 4, junk: 'dropped',
      },
    });
    expect(res.executionStatus).toBe('SUCCEEDED');
    expect(stack.deps.routes.analyze).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        origin: { kind: 'point', lat: 6.45, lng: 3.4, label: 'Lekki' },
        destination: { kind: 'locality', localityId: 'loc-1' },
        corridorKm: 4,
      }),
      { precise: true });
    const input = stack.deps.routes.analyze.mock.calls[0][1];
    expect(input.junk).toBeUndefined();
  });

  it('ROUTES — save/delete ride the routes:monitor approval floor; list is a read', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['routes:read', 'routes:monitor']);
    const list: any = await stack.actions.execute(ctx, { action: 'routes.saved', input: {} });
    expect(list.executionStatus).toBe('SUCCEEDED');
    const pending: any = await stack.actions.execute(ctx, {
      action: 'routes.save',
      input: { name: 'Commute', originLat: 6.4, originLng: 3.4, destLat: 6.5, destLng: 3.5 },
    });
    expect(pending.executionStatus).toBe('PENDING_APPROVAL');
    expect(stack.deps.routes.save).not.toHaveBeenCalled();
    const appr = stack.prisma.connectApproval._rows[0];
    appr.status = 'APPROVED'; appr.approvedAt = new Date();
    const done: any = await stack.actions.execute(ctx, {
      action: 'routes.save',
      input: { name: 'Commute', originLat: 6.4, originLng: 3.4, destLat: 6.5, destLng: 3.5 },
      approvalId: appr.id,
    });
    expect(done.executionStatus).toBe('SUCCEEDED');
    expect(done.resourceId).toBe('99999999-9999-4999-8999-999999999999');
  });

  it('ROUTINES — create is approval-floored; manage + history are agent-scoped reads/writes', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['routines:manage', 'tasks:manage']);
    // create → pending until the user confirms the standing watch
    const pending: any = await stack.actions.execute(ctx, {
      action: 'personal.create_routine',
      input: {
        routineKind: 'route_monitor',
        payload: { routeId: 'rt-1' },
        recurrence: { kind: 'daily', hour: 7, weekdays: [1, 2, 3, 4, 5], tz: 'Africa/Lagos' },
      },
    });
    expect(pending.executionStatus).toBe('PENDING_APPROVAL');
    expect(stack.deps.routines.create).not.toHaveBeenCalled();
    const appr = stack.prisma.connectApproval._rows[0];
    appr.status = 'APPROVED'; appr.approvedAt = new Date();
    const done: any = await stack.actions.execute(ctx, {
      action: 'personal.create_routine',
      input: {
        routineKind: 'route_monitor',
        payload: { routeId: 'rt-1' },
        recurrence: { kind: 'daily', hour: 7, weekdays: [1, 2, 3, 4, 5], tz: 'Africa/Lagos' },
      },
      approvalId: appr.id,
    });
    expect(done.executionStatus).toBe('SUCCEEDED');
    expect(stack.deps.routines.create).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ routineKind: 'route_monitor' }),
    );
    // pause/resume/edit/delete — approval floor, service handles ownership
    const pausePend: any = await stack.actions.execute(ctx, {
      action: 'personal.update_routine',
      input: { routineId: 'rtn-1', op: 'pause' },
    });
    expect(pausePend.executionStatus).toBe('PENDING_APPROVAL');
    const a2 = stack.prisma.connectApproval._rows[1];
    a2.status = 'APPROVED'; a2.approvedAt = new Date();
    await stack.actions.execute(ctx, {
      action: 'personal.update_routine', input: { routineId: 'rtn-1', op: 'pause' }, approvalId: a2.id,
    });
    expect(stack.deps.routines.pause).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u1' }), 'rtn-1');
    // list + history are reads — no approval
    const list: any = await stack.actions.execute(ctx, { action: 'personal.list_routines', input: {} });
    expect(list.executionStatus).toBe('SUCCEEDED');
    const hist: any = await stack.actions.execute(ctx, {
      action: 'personal.routine_history', input: { routineId: 'rtn-1' },
    });
    expect(hist.executionStatus).toBe('SUCCEEDED');
    expect(stack.deps.routines.history).toHaveBeenCalledWith('u1', 'rtn-1');
    // no routines:manage grant → denied before anything
    const denied = await makeCtx(stack, ['intel:search']);
    await expect(stack.actions.execute(denied.ctx, {
      action: 'personal.create_routine',
      input: { routineKind: 'digest', payload: {}, recurrence: { kind: 'daily', hour: 19 } },
    })).rejects.toMatchObject({ status: 403 });
    await expect(stack.actions.execute(denied.ctx, {
      action: 'personal.list_routines', input: {},
    })).rejects.toMatchObject({ status: 403 });
  });

  it('ROUTINES — monitor_route still works on routes:monitor and creates a real routine', async () => {
    const stack = makeStack([]);
    const { ctx } = await makeCtx(stack, ['routes:monitor']); // no routines:manage
    const pending: any = await stack.actions.execute(ctx, {
      action: 'personal.route_monitor', input: { routeId: 'rt-1' },
    });
    expect(pending.executionStatus).toBe('PENDING_APPROVAL');
    const appr = stack.prisma.connectApproval._rows[0];
    appr.status = 'APPROVED'; appr.approvedAt = new Date();
    const done: any = await stack.actions.execute(ctx, {
      action: 'personal.route_monitor', input: { routeId: 'rt-1' }, approvalId: appr.id,
    });
    expect(done.executionStatus).toBe('SUCCEEDED');
    // delegates to the routine engine under the caller's routes:monitor grant
    expect(stack.deps.routines.create).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({ routineKind: 'route_monitor' }),
      'routes:monitor',
    );
    // nothing falls back to the legacy one-shot task path
    expect(stack.prisma.connectTask._rows).toHaveLength(0);
  });

  it('getExecution — stored executions are connection-scoped', async () => {
    const stack = makeStack([]);
    const a = await makeCtx(stack, ['intel:search']);
    const b = await makeCtx(stack, ['intel:search']);
    const res: any = await stack.actions.execute(a.ctx, {
      action: 'intel.search_reports', input: { q: 'x' },
    });
    const got = await stack.actions.getExecution(a.ctx, res.executionId);
    expect(got.action).toBe('intel.search_reports');
    await expect(stack.actions.getExecution(b.ctx, res.executionId))
      .rejects.toMatchObject({ status: 404 });
  });
});
