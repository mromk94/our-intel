/**
 * CONNECT core — delegation engine specs over a stateful fake.
 * Real invariants are enforced, not mocked: credential hashes are
 * unique, the (user,agent) pair is unique, expired/revoked links
 * resolve exactly as the DB would, and only the connection owner
 * can reach the permission write path.
 */
import { ConnectAgentsService } from './agents.service';
import { ConnectionsService } from './connections.service';
import { CredentialsService } from './credentials.service';
import { ConnectApprovalsService } from './approvals.service';
import { ConnectTasksService } from './tasks.service';
import { createHash } from 'node:crypto';

const sha = (t: string) => createHash('sha256').update(t).digest('hex');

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
  const matchPerm = (p: any, where: any) =>
    (!where.connectionId || p.connectionId === where.connectionId) &&
    (!where.permissionKey || p.permissionKey === where.permissionKey);
  const applyData = (row: any, data: any) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && 'increment' in v) row[k] = (row[k] ?? 0) + v.increment;
      else row[k] = v;
    }
    return row;
  };
  const connWhereMatches = (c: any, where: any) =>
    (!where.id || (where.id.in ? where.id.in.includes(c.id) : c.id === where.id)) &&
    (!where.agentId || c.agentId === where.agentId) &&
    (!where.status?.in || where.status.in.includes(c.status)) &&
    (!where.status || (typeof where.status === 'object' ? true : c.status === where.status)) &&
    (!where.userId || c.userId === where.userId) &&
    (!where.revokedAt || (where.revokedAt === null ? !c.revokedAt : true));
  const credWhereMatches = (r: any, where: any) =>
    (!where.connectionId || (where.connectionId.in ? where.connectionId.in.includes(r.connectionId) : r.connectionId === where.connectionId)) &&
    (!where.revokedAt || (where.revokedAt === null ? !r.revokedAt : true)) &&
    (!where.id || r.id === where.id);

  const prisma: any = {
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) ?? null,
      _set: (u: any) => users.set(u.id, u),
    },
    connectAgent: {
      create: async ({ data }: any) => {
        const row = { status: 'ACTIVE', createdAt: now(), updatedAt: now(), suspendedAt: null, revokedAt: null, statusReason: null, statusById: null, ...data, id: id('agent') };
        agents.push(row);
        return row;
      },
      findUnique: async ({ where, include }: any) => {
        const a = agents.find((x) => x.id === where.id || x.clientId === where.clientId) ?? null;
        return a && include?._count ? { ...a, _count: { connections: connections.filter((c) => c.agentId === a.id).length } } : a;
      },
      findMany: async ({ where, include }: any) => agents
        .filter((a) => (!where?.status || a.status === where.status) && (!where?.developerId || a.developerId === where.developerId))
        .map((a) => include?._count ? { ...a, _count: { connections: connections.filter((c) => c.agentId === a.id).length } } : a),
      update: async ({ where, data }: any) => {
        const a = agents.find((x) => x.id === where.id);
        return applyData(a, { ...data, updatedAt: now() });
      },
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
      findMany: async ({ where }: any) => connections.filter((c) => connWhereMatches(c, where)),
      create: async ({ data }: any) => {
        const row = { connectedAt: null, expiresAt: null, revokedAt: null, lastActivityAt: null, createdAt: now(), updatedAt: now(), ...data, id: id('conn') };
        connections.push(row);
        return row;
      },
      update: async ({ where, data }: any) => applyData(connections.find((c) => c.id === where.id), { ...data, updatedAt: now() }),
      updateMany: async ({ where, data }: any) => {
        const rows = connections.filter((c) => connWhereMatches(c, where));
        rows.forEach((c) => applyData(c, data));
        return { count: rows.length };
      },
    },
    connectPermission: {
      createMany: async ({ data }: any) => {
        data.forEach((d: any) => permissions.push({ id: id('perm'), enabled: true, approvalRequired: false, permissionLevel: 'READ', createdAt: now(), updatedAt: now(), ...d }));
        return { count: data.length };
      },
      upsert: async ({ where, create, update }: any) => {
        const { connectionId, permissionKey } = where.connectionId_permissionKey;
        const existing = permissions.find((p) => p.connectionId === connectionId && p.permissionKey === permissionKey);
        if (existing) { applyData(existing, { ...update, updatedAt: now() }); return existing; }
        const row = { id: id('perm'), createdAt: now(), updatedAt: now(), ...create };
        permissions.push(row);
        return row;
      },
      findUnique: async ({ where }: any) => {
        const { connectionId, permissionKey } = where.connectionId_permissionKey;
        return permissions.find((p) => p.connectionId === connectionId && p.permissionKey === permissionKey) ?? null;
      },
      findMany: async ({ where }: any) =>
        permissions.filter((p) =>
          p.connectionId === where.connectionId &&
          (where.enabled === undefined || p.enabled === where.enabled)),
      deleteMany: async ({ where }: any) => {
        const keep = permissions.filter((p) => {
          if (p.connectionId !== where.connectionId) return true;
          // keep rows still named in the replacement set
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
        const rows = credentials.filter((r) => credWhereMatches(r, where));
        rows.forEach((r) => applyData(r, data));
        return { count: rows.length };
      },
      _rows: credentials,
    },
    connectActivity: {
      create: async ({ data }: any) => { const row = { id: id('act'), createdAt: now(), ...data }; activities.push(row); return row; },
      findMany: async ({ where }: any) => activities.filter((a) =>
        (!where.userId || a.userId === where.userId) &&
        (!where.agentId || a.agentId === where.agentId) &&
        (!where.connectionId || a.connectionId === where.connectionId)),
      _rows: activities,
    },
    connectApproval: {
      create: async ({ data }: any) => { const row = { id: id('appr'), status: 'PENDING', decidedById: null, approvedAt: null, rejectedAt: null, createdAt: now(), ...data }; approvals.push(row); return row; },
      findUnique: async ({ where }: any) => approvals.find((a) => a.id === where.id) ?? null,
      findMany: async ({ where }: any) => approvals.filter((a) => (!where.userId || a.userId === where.userId) && (!where.status || a.status === where.status)),
      update: async ({ where, data }: any) => applyData(approvals.find((a) => a.id === where.id), data),
      updateMany: async ({ where, data }: any) => {
        const rows = approvals.filter((a) => (!where.status || a.status === where.status) && a.expiresAt < where.expiresAt.lt);
        rows.forEach((a) => applyData(a, data));
        return { count: rows.length };
      },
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
    auditLog: {
      create: async ({ data }: any) => { audits.push(data); return data; },
      _rows: audits,
    },
    outboxEvent: { create: async ({ data }: any) => data },
    $transaction: async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)),
    _users: users,
  };
  return prisma;
}

const mkUser = (over: Partial<any> = {}): any => ({
  id: 'u1', handle: 'user.one', status: 'ACTIVE', deletedAt: null, role: 'USER', ...over,
});

function makeStack() {
  const prisma = makePrisma();
  const credentials = new CredentialsService(prisma);
  const connections = new ConnectionsService(prisma, credentials);
  const agents = new ConnectAgentsService(prisma);
  const approvals = new ConnectApprovalsService(prisma);
  const tasks = new ConnectTasksService(prisma, connections);
  return { prisma, credentials, connections, agents, approvals, tasks };
}

const USER = mkUser();
const AGENT_INPUT = { name: 'Research Agent', description: 'monitors areas', provider: 'claude', agentType: 'ASSISTANT' as const };

describe('connect — agent identity', () => {
  it('registers an agent with a public clientId — never a secret', async () => {
    const { prisma, agents } = makeStack();
    prisma._users.set(USER.id, USER);
    const a = await agents.create(USER, AGENT_INPUT);
    expect(a.clientId).toMatch(/^agt_[0-9a-f]{16}$/);
    expect(a.status).toBe('ACTIVE');
    expect(a.developerId).toBe('u1');
    expect(prisma.auditLog._rows[0].action).toBe('connect.agent.created');
  });

  it('only the registering developer can edit; staff can suspend with a cascade', async () => {
    const { prisma, agents } = makeStack();
    prisma._users.set(USER.id, USER);
    prisma._users.set('other', mkUser({ id: 'other' }));
    prisma._users.set('ts', mkUser({ id: 'ts', role: 'TRUST_SAFETY_LEAD' }));
    const a = await agents.create(USER, AGENT_INPUT);
    await expect(agents.update(mkUser({ id: 'other' }), a.id, { name: 'x' })).rejects.toMatchObject({ status: 403 });
    const suspended = await agents.setStatus(mkUser({ id: 'ts', role: 'TRUST_SAFETY_LEAD' }), a.id, 'SUSPENDED', 'anomalous activity');
    expect(suspended.status).toBe('SUSPENDED');
    expect(suspended.statusById).toBe('ts');
  });
});

describe('connect — delegation grants', () => {
  it('connects an agent, grants scopes, issues a hashed credential pair', async () => {
    const { prisma, agents, connections } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = await agents.create(USER, AGENT_INPUT);
    const { connection, credentials } = await connections.connect(USER, {
      agentId: agent.id, scopes: ['profile:read', 'intel:read'],
    });
    expect(connection.status).toBe('ACTIVE');
    expect(connection.authorizedScopes).toEqual(['profile:read', 'intel:read']);
    // plaintext returned once; only sha256 stored
    expect(credentials.accessToken).toMatch(/^oi_at_[0-9a-f]{64}$/);
    const stored = prisma.connectCredential._rows;
    expect(stored).toHaveLength(2);
    expect(stored.every((c: any) => c.credentialHash !== credentials.accessToken && c.credentialHash.length === 64)).toBe(true);
    // permissions materialized
    expect(await connections.checkScope(connection.id, 'intel:read')).toBe(true);
    expect(await connections.checkScope(connection.id, 'intel:publish')).toBe(false);
  });

  it('refuses unknown scope keys — the registry is closed', async () => {
    const { prisma, agents, connections } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = await agents.create(USER, AGENT_INPUT);
    await expect(connections.connect(USER, { agentId: agent.id, scopes: ['admin:everything'] }))
      .rejects.toMatchObject({ status: 400 });
  });

  it('one live pair — reconnect on an ACTIVE grant is refused, revoked grants revive', async () => {
    const { prisma, agents, connections } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = await agents.create(USER, AGENT_INPUT);
    const first = await connections.connect(USER, { agentId: agent.id, scopes: ['intel:read'] });
    await expect(connections.connect(USER, { agentId: agent.id, scopes: ['intel:read'] }))
      .rejects.toMatchObject({ status: 400 });
    await connections.revoke(USER, first.connection.id);
    const second = await connections.connect(USER, { agentId: agent.id, scopes: ['intel:read', 'map:read'] });
    expect(second.connection.id).toBe(first.connection.id); // same row revived
    expect(second.connection.authorizedScopes).toEqual(['intel:read', 'locations:read']); // map:read canonicalizes
  });

  it('permission updates are owner-only, registry-checked and audited', async () => {
    const { prisma, agents, connections } = makeStack();
    prisma._users.set(USER.id, USER);
    prisma._users.set('intruder', mkUser({ id: 'intruder' }));
    const agent = await agents.create(USER, AGENT_INPUT);
    const { connection } = await connections.connect(USER, { agentId: agent.id, scopes: ['intel:read'] });

    await expect(connections.updatePermissions(mkUser({ id: 'intruder' }), connection.id, [{ key: 'intel:read' }]))
      .rejects.toMatchObject({ status: 404 });
    await expect(connections.updatePermissions(USER, connection.id, [{ key: 'fake:scope' }]))
      .rejects.toMatchObject({ status: 400 });
    await expect(connections.updatePermissions(USER, connection.id, [{ key: 'intel:read' }, { key: 'intel:read' }]))
      .rejects.toMatchObject({ status: 400 });

    const updated = await connections.updatePermissions(USER, connection.id, [
      { key: 'intel:read' }, { key: 'intel:publish', approvalRequired: true },
    ]);
    expect(updated.authorizedScopes).toEqual(['intel:read', 'reports:create']); // intel:publish canonicalizes
    expect(await connections.approvalRequired(connection.id, 'intel:publish')).toBe(true);
    expect(prisma.auditLog._rows.some((a: any) => a.action === 'connect.permissions.updated')).toBe(true);
  });
});

describe('connect — credential validation', () => {
  it('resolves the full chain: credential → connection → agent → real user', async () => {
    const { prisma, agents, connections, credentials } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = await agents.create(USER, AGENT_INPUT);
    const { credentials: pair } = await connections.connect(USER, { agentId: agent.id, scopes: ['intel:read'] });
    const ctx = await credentials.resolve(pair.accessToken);
    expect(ctx!.user.id).toBe('u1');
    expect(ctx!.agent.clientId).toBe(agent.clientId);
    expect(ctx!.connection.status).toBe('ACTIVE');
  });

  it('dead links resolve null — bad token, refresh-as-access, revoked cred, suspended agent', async () => {
    const { prisma, agents, connections, credentials } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = await agents.create(USER, AGENT_INPUT);
    const { connection, credentials: pair } = await connections.connect(USER, { agentId: agent.id, scopes: ['intel:read'] });

    expect(await credentials.resolve('oi_at_' + '0'.repeat(64))).toBeNull();
    expect(await credentials.resolve(pair.refreshToken)).toBeNull(); // refresh tokens can't call APIs

    await credentials.revokeFamily(connection.id);
    expect(await credentials.resolve(pair.accessToken)).toBeNull();
    await agents.setStatus(USER, agent.id, 'SUSPENDED', 'compromise');
    expect(await credentials.resolve(pair.accessToken)).toBeNull();
  });

  it('an expired connection flips EXPIRED and kills its credentials', async () => {
    const { prisma, agents, connections, credentials } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = await agents.create(USER, AGENT_INPUT);
    const { connection, credentials: pair } = await connections.connect(USER, {
      agentId: agent.id, scopes: ['intel:read'], expiresInDays: 1,
    });
    // force expiry
    await prisma.connectConnection.update({ where: { id: connection.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await credentials.resolve(pair.accessToken)).toBeNull();
    const after = await prisma.connectConnection.findUnique({ where: { id: connection.id } });
    expect(after.status).toBe('EXPIRED');
    expect(prisma.connectCredential._rows.every((c: any) => c.revokedAt)).toBe(true);
  });

  it('refresh rotation issues a new pair; reusing the rotated refresh kills the family', async () => {
    const { prisma, agents, connections, credentials } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = await agents.create(USER, AGENT_INPUT);
    const { connection, credentials: pair } = await connections.connect(USER, { agentId: agent.id, scopes: ['intel:read'] });

    const rotated = await credentials.rotate(pair.refreshToken);
    expect(rotated.accessToken).not.toBe(pair.accessToken);
    const oldRefresh = prisma.connectCredential._rows.find((c: any) => c.credentialHash === sha(pair.refreshToken));
    expect(oldRefresh.revokedAt).toBeTruthy();
    expect(oldRefresh.replacedById).toBeTruthy();

    // replaying the rotated refresh revokes every credential on the connection
    await expect(credentials.rotate(pair.refreshToken)).rejects.toMatchObject({ status: 401 });
    expect(prisma.connectCredential._rows.every((c: any) => c.revokedAt)).toBe(true);
    expect(await credentials.resolve(rotated.accessToken)).toBeNull();
  });
});

describe('connect — approvals, tasks, activity', () => {
  const setup = async () => {
    const s = makeStack();
    s.prisma._users.set(USER.id, USER);
    const agent = await s.agents.create(USER, AGENT_INPUT);
    const { connection, credentials: pair } = await s.connections.connect(USER, {
      agentId: agent.id, scopes: ['intel:read', 'tasks:manage'],
    });
    const ctx = (await s.credentials.resolve(pair.accessToken))!;
    return { ...s, agent, connection, ctx };
  };

  it('approvals are user-decided, once, and expire honestly', async () => {
    const { approvals, ctx, prisma } = await setup();
    const a = await approvals.request(ctx, { action: 'intel.publish', payload: { draft: 'd1' }, reason: 'ready to submit' });
    expect(a.status).toBe('PENDING');
    const decided = await approvals.decide(USER, a.id, true);
    expect(decided.status).toBe('APPROVED');
    expect(decided.decidedById).toBe('u1');
    await expect(approvals.decide(USER, a.id, false)).rejects.toMatchObject({ status: 400 });
    // another user can't decide
    prisma._users.set('other', mkUser({ id: 'other' }));
    const b = await approvals.request(ctx, { action: 'intel.comment', payload: {} });
    await expect(approvals.decide(mkUser({ id: 'other' }), b.id, true)).rejects.toMatchObject({ status: 404 });
  });

  it('expired approvals flip to EXPIRED and refuse decisions', async () => {
    const { approvals, ctx } = await setup();
    const a = await approvals.request(ctx, { action: 'x', payload: {}, ttlMs: -1000 });
    await expect(approvals.decide(USER, a.id, true)).rejects.toMatchObject({ status: 400 });
    expect((await approvals.listMine('u1')).find((x) => x.id === a.id)!.status).toBe('EXPIRED');
  });

  it('tasks require the tasks:manage scope and record activity', async () => {
    const { tasks, ctx, prisma } = await setup();
    const t = await tasks.create(ctx, { taskType: 'monitor.area', payload: { area: 'lekki' } });
    expect(t.status).toBe('QUEUED');
    expect(prisma.connectActivity._rows.some((a: any) => a.action === 'task.create.monitor.area')).toBe(true);
    await expect(tasks.create(ctx, { taskType: 'nonsense', payload: {} })).rejects.toMatchObject({ status: 400 });
    const cancelled = await tasks.cancel(USER, t.id);
    expect(cancelled.status).toBe('CANCELLED');
  });

  it('scope-denied task creation fails cleanly', async () => {
    const s = makeStack();
    s.prisma._users.set(USER.id, USER);
    const agent = await s.agents.create(USER, AGENT_INPUT);
    const { credentials: pair } = await s.connections.connect(USER, { agentId: agent.id, scopes: ['intel:read'] });
    const ctx = (await s.credentials.resolve(pair.accessToken))!;
    await expect(s.tasks.create(ctx, { taskType: 'monitor.area', payload: {} })).rejects.toMatchObject({ status: 400 });
  });
});
