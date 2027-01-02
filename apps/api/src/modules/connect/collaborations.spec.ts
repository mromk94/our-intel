import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CollaborationsService, CollabError } from './collaborations.service';
import type { AgentContext } from './credentials.service';

const USER = { id: 'u-1', handle: 'ada.u', role: 'USER' };
const OTHER = { id: 'u-2', handle: 'bola.s', role: 'USER' };

interface AgentRow { id: string; name: string }
interface ConnRow {
  id: string; userId: string; agentId: string; status: string;
  permissions: { permissionKey: string; enabled: boolean }[];
  agent: AgentRow;
}
interface CollabRow {
  id: string; userId: string; coordinatorConnectionId: string; coordinatorAgentId: string;
  objective: string; context: unknown; status: string; summary: unknown;
  maxTasks: number; maxDepth: number;
}
interface PartRow { id: string; collabId: string; agentId: string; connectionId: string; role: string; addedByConnectionId: string | null }
interface TaskRow {
  id: string; collabId: string; parentTaskId: string | null;
  fromConnectionId: string; toConnectionId: string; toAgentId: string;
  title: string; input: unknown; status: string; result: unknown; error: string | null;
  depth: number; chainAgentIds: string[];
}
interface MsgRow { id: string; collabId: string; taskId: string | null; fromConnectionId: string; toConnectionId: string | null; kind: string; body: string }
interface EventRow { id: string; collabId: string; agentId: string | null; taskId: string | null; action: string; metadata: unknown }

function makeDb() {
  const agents = new Map<string, AgentRow>();
  const conns: ConnRow[] = [];
  const collabs: CollabRow[] = [];
  const parts: PartRow[] = [];
  const tasks: TaskRow[] = [];
  const messages: MsgRow[] = [];
  const events: EventRow[] = [];
  const approvals: { id: string; userId: string; connectionId: string; agentId: string; status: string; requestedAction: string }[] = [];
  let n = 0;
  const id = (p: string) => `${p}-${++n}`;

  const withAgent = (c: ConnRow) => ({ ...c, agent: agents.get(c.agentId)! });

  const prisma = {
    connectCollaboration: {
      count: jest.fn(async ({ where }: any) =>
        collabs.filter((c) => c.userId === where.userId && (!where.status?.in || where.status.in.includes(c.status))).length),
      create: jest.fn(async ({ data }: any) => {
        const row: CollabRow = {
          id: id('collab'), userId: data.userId,
          coordinatorConnectionId: data.coordinatorConnectionId,
          coordinatorAgentId: data.coordinatorAgentId,
          objective: data.objective, context: data.context ?? {},
          status: 'OPEN', summary: null,
          maxTasks: data.maxTasks ?? 20, maxDepth: data.maxDepth ?? 3,
        };
        collabs.push(row);
        for (const p of data.participants?.create ?? []) {
          parts.push({ id: id('part'), collabId: row.id, role: 'WORKER', addedByConnectionId: null, ...p });
        }
        return row;
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        const c = collabs.find((x) => x.id === where.id);
        if (!c) return null;
        return { ...c, participants: parts.filter((p) => p.collabId === c.id).map((p) => ({ ...p, agent: agents.get(p.agentId) })) };
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const c = collabs.find((x) => x.id === where.id);
        if (!c) throw new Error('nf');
        return { ...c, participants: parts.filter((p) => p.collabId === c.id), tasks: tasks.filter((t) => t.collabId === c.id) };
      }),
      findMany: jest.fn(async ({ where }: any) =>
        collabs.filter((c) => {
          if (c.userId !== where.userId) return false;
          if (where.participants?.some && !parts.some((p) => p.collabId === c.id && p.connectionId === where.participants.some.connectionId)) return false;
          return true;
        }).slice(0, 21)),
      update: jest.fn(async ({ where, data }: any) => {
        const c = collabs.find((x) => x.id === where.id)!;
        Object.assign(c, data);
        return c;
      }),
    },
    connectConnection: {
      findFirst: jest.fn(async ({ where, include }: any) => {
        const c = conns.find((x) =>
          x.userId === where.userId && x.agentId === where.agentId && x.status === where.status);
        if (!c) return null;
        const pw = include?.permissions?.where;
        return {
          ...withAgent(c),
          permissions: c.permissions.filter((p) =>
            p.enabled && (pw?.permissionKey === undefined || p.permissionKey === pw.permissionKey)),
        };
      }),
    },
    connectCollabParticipant: {
      create: jest.fn(async ({ data }: any) => {
        const row: PartRow = { id: id('part'), role: 'WORKER', addedByConnectionId: null, ...data };
        parts.push(row);
        return row;
      }),
      upsert: jest.fn(async ({ where, create }: any) => {
        const f = parts.find((p) => p.collabId === where.collabId_connectionId.collabId && p.connectionId === where.collabId_connectionId.connectionId);
        if (f) return f;
        const row: PartRow = { id: id('part'), role: 'WORKER', addedByConnectionId: null, ...create };
        parts.push(row);
        return row;
      }),
    },
    connectCollabTask: {
      count: jest.fn(async ({ where }: any) =>
        tasks.filter((t) => t.collabId === where.collabId && (!where.status?.in || where.status.in.includes(t.status))).length),
      create: jest.fn(async ({ data }: any) => {
        const row: TaskRow = {
          id: id('task'), collabId: data.collabId, parentTaskId: data.parentTaskId ?? null,
          fromConnectionId: data.fromConnectionId, toConnectionId: data.toConnectionId,
          toAgentId: data.toAgentId, title: data.title, input: data.input ?? {},
          status: 'PENDING', result: null, error: null,
          depth: data.depth ?? 0, chainAgentIds: data.chainAgentIds ?? [],
        };
        tasks.push(row);
        return row;
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        const t = tasks.find((x) => x.id === where.id);
        return t ? { ...t, collab: collabs.find((c) => c.id === t.collabId)! } : null;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        tasks.filter((t) => {
          if (t.toConnectionId !== where.toConnectionId) return false;
          if (where.status && t.status !== where.status) return false;
          return true;
        }).map((t) => ({ ...t, collab: collabs.find((c) => c.id === t.collabId) }))),
      update: jest.fn(async ({ where, data }: any) => {
        const t = tasks.find((x) => x.id === where.id)!;
        Object.assign(t, data);
        return t;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const t of tasks) {
          if (t.collabId === where.collabId && where.status.in.includes(t.status)) {
            Object.assign(t, data); count++;
          }
        }
        return { count };
      }),
    },
    connectCollabMessage: {
      create: jest.fn(async ({ data }: any) => {
        const row: MsgRow = { id: id('msg'), taskId: null, toConnectionId: null, ...data };
        messages.push(row);
        return row;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        messages.filter((m) => {
          if (m.collabId !== where.collabId) return false;
          if (where.OR && !where.OR.some((c: any) =>
            (c.toConnectionId === null && m.toConnectionId === null) ||
            (c.toConnectionId && m.toConnectionId === c.toConnectionId) ||
            (c.fromConnectionId && m.fromConnectionId === c.fromConnectionId))) return false;
          return true;
        }).slice(0, 21)),
    },
    connectCollabEvent: {
      create: jest.fn(async ({ data }: any) => {
        const row: EventRow = { id: id('evt'), agentId: null, taskId: null, metadata: null, ...data };
        events.push(row);
        return row;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        events.filter((e) => e.collabId === where.collabId).slice(0, 21)),
    },
    connectApproval: {
      findMany: jest.fn(async ({ where }: any) =>
        approvals.filter((a) =>
          a.userId === where.userId && a.status === where.status &&
          (!where.connectionId?.in || where.connectionId.in.includes(a.connectionId)))),
    },
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  };

  const svc = new CollaborationsService(prisma as never);
  return { prisma, svc, agents, conns, collabs, parts, tasks, messages, events, approvals };
}

function mkCtx(db: ReturnType<typeof makeDb>, handle: string, agentName: string, scopes: string[] = ['collab:participate']) {
  const agent: AgentRow = { id: `agent-${agentName}`, name: agentName };
  db.agents.set(agent.id, agent);
  const conn: ConnRow = {
    id: `conn-${agentName}`, userId: USER.id as string, agentId: agent.id, status: 'ACTIVE',
    permissions: scopes.map((k) => ({ permissionKey: k, enabled: true })),
    agent,
  };
  db.conns.push(conn);
  const ctx = {
    agent: { ...agent, application: null },
    user: USER,
    credential: { id: 'cred' },
    connection: conn,
  } as unknown as AgentContext;
  return { ctx, agent, conn };
}

describe('CollaborationsService — multi-agent delegation', () => {
  it('creates a collab, adds coordinator + invited workers', async () => {
    const db = makeDb();
    const { ctx } = mkCtx(db, 'u-1', 'coordinator', ['collab:coordinate']);
    const worker = mkCtx(db, 'u-1', 'researcher');
    const collab = await db.svc.create(ctx, {
      objective: 'Investigate the Lekki infrastructure incident',
      participants: [worker.agent.id],
    });
    expect(collab.status).toBe('OPEN');
    expect(db.parts.map((p) => p.role).sort()).toEqual(['COORDINATOR', 'WORKER']);
    expect(db.events.map((e) => e.action)).toEqual(['collab.created', 'participant.added']);
  });

  it('rejects a participant with no active connection to the user', async () => {
    const db = makeDb();
    const { ctx } = mkCtx(db, 'u-1', 'coordinator');
    await expect(db.svc.create(ctx, {
      objective: 'Investigate X', participants: ['ghost-agent'],
    })).rejects.toThrow(/no active connection/i);
  });

  it('rejects a participant whose connection lacks collab:participate', async () => {
    const db = makeDb();
    const { ctx } = mkCtx(db, 'u-1', 'coordinator');
    const noScope = mkCtx(db, 'u-1', 'underprivileged', ['intel:read']); // no collab:participate
    await expect(db.svc.create(ctx, {
      objective: 'Investigate X', participants: [noScope.agent.id],
    })).rejects.toThrow(/collab:participate/i);
  });

  it('delegates a task — the target works through ITS OWN connection', async () => {
    const db = makeDb();
    const { ctx } = mkCtx(db, 'u-1', 'coordinator');
    const worker = mkCtx(db, 'u-1', 'researcher');
    const collab = await db.svc.create(ctx, { objective: 'Investigate', participants: [worker.agent.id] });
    const task = await db.svc.delegate(ctx, collab.id, {
      toAgentId: worker.agent.id, title: 'Find geographically related reports',
    });
    expect(task.toConnectionId).toBe(worker.conn.id);
    expect(task.fromConnectionId).toBe(ctx.connection.id);
    expect(task.status).toBe('PENDING');
    expect(db.collabs[0].status).toBe('RUNNING');
    expect(db.events.at(-1)?.action).toBe('task.delegated');
  });

  it('blocks circular delegation — an upstream agent cannot be re-tasked', async () => {
    const db = makeDb();
    const A = mkCtx(db, 'u-1', 'coordinator');
    const B = mkCtx(db, 'u-1', 'worker-b');
    const collab = await db.svc.create(A.ctx, { objective: 'Investigate the incident', participants: [B.agent.id] });
    const t = await db.svc.delegate(A.ctx, collab.id, { toAgentId: B.agent.id, title: 'sub' });
    // B tries to delegate back to A from its task → cycle
    await expect(db.svc.delegate(B.ctx, collab.id, {
      toAgentId: A.agent.id, title: 'back to coordinator', parentTaskId: t.id,
    })).rejects.toThrow(CollabError);
  });

  it('enforces the depth cap', async () => {
    const db = makeDb();
    const A = mkCtx(db, 'u-1', 'coord');
    const B = mkCtx(db, 'u-1', 'b'); const C = mkCtx(db, 'u-1', 'c');
    const D = mkCtx(db, 'u-1', 'd'); const E = mkCtx(db, 'u-1', 'e');
    const collab = await db.svc.create(A.ctx, {
      objective: 'Investigate the incident', participants: [B.agent.id, C.agent.id, D.agent.id, E.agent.id],
    });
    const t1 = await db.svc.delegate(A.ctx, collab.id, { toAgentId: B.agent.id, title: 't1' });
    const t2 = await db.svc.delegate(B.ctx, collab.id, { toAgentId: C.agent.id, title: 't2', parentTaskId: t1.id });
    const t3 = await db.svc.delegate(C.ctx, collab.id, { toAgentId: D.agent.id, title: 't3', parentTaskId: t2.id });
    const t4 = await db.svc.delegate(D.ctx, collab.id, { toAgentId: E.agent.id, title: 't4', parentTaskId: t3.id });
    const F = mkCtx(db, 'u-1', 'f');
    // depth 4 > maxDepth 3 → blocked
    await expect(db.svc.delegate(E.ctx, collab.id, {
      toAgentId: F.agent.id, title: 'too deep', parentTaskId: t4.id,
    })).rejects.toThrow(/depth cap/i);
  });

  it('full lifecycle: worker accepts, starts, reports — coordinator consolidates', async () => {
    const db = makeDb();
    const A = mkCtx(db, 'u-1', 'coordinator');
    const B = mkCtx(db, 'u-1', 'researcher');
    const collab = await db.svc.create(A.ctx, { objective: 'Investigate', participants: [B.agent.id] });
    const t = await db.svc.delegate(A.ctx, collab.id, { toAgentId: B.agent.id, title: 'Research the original report' });

    const queue = await db.svc.myTasks(B.ctx, 'PENDING');
    expect(queue.items).toHaveLength(1);

    await db.svc.respond(B.ctx, t.id, true);
    await db.svc.start(B.ctx, t.id);
    await db.svc.report(B.ctx, t.id, {
      result: { findings: ['OI-2027-0008 matches', 'corridor clear'] },
      note: 'Found 2 related reports',
    });
    expect(db.tasks[0].status).toBe('DONE');
    expect(db.messages.at(-1)).toMatchObject({ kind: 'RESULT', toConnectionId: A.conn.id });

    const done = await db.svc.consolidate(A.ctx, collab.id, {
      summary: { verdict: 'developing', relatedReports: 2 }, note: 'All tasks complete',
    });
    expect(done.status).toBe('COMPLETED');
    expect(db.events.map((e) => e.action)).toContain('collab.completed');
  });

  it('a worker cannot consolidate — coordinator only', async () => {
    const db = makeDb();
    const A = mkCtx(db, 'u-1', 'coordinator');
    const B = mkCtx(db, 'u-1', 'worker');
    const collab = await db.svc.create(A.ctx, { objective: 'Investigate the incident', participants: [B.agent.id] });
    await expect(db.svc.consolidate(B.ctx, collab.id, { failed: true }))
      .rejects.toThrow(ForbiddenException);
  });

  it('a task belongs to its assignee — another connection cannot report it', async () => {
    const db = makeDb();
    const A = mkCtx(db, 'u-1', 'coordinator');
    const B = mkCtx(db, 'u-1', 'worker-b');
    const C = mkCtx(db, 'u-1', 'worker-c');
    const collab = await db.svc.create(A.ctx, { objective: 'Investigate the incident', participants: [B.agent.id, C.agent.id] });
    const t = await db.svc.delegate(A.ctx, collab.id, { toAgentId: B.agent.id, title: 'B-only task' });
    await expect(db.svc.report(C.ctx, t.id, { note: 'impostor' }))
      .rejects.toThrow(ForbiddenException);
  });

  it('non-participant connection cannot see the collab', async () => {
    const db = makeDb();
    const A = mkCtx(db, 'u-1', 'coordinator');
    const B = mkCtx(db, 'u-1', 'worker');
    const outsider = mkCtx(db, 'u-1', 'outsider');
    const collab = await db.svc.create(A.ctx, { objective: 'Investigate the incident', participants: [B.agent.id] });
    await expect(db.svc.detail(outsider.ctx, collab.id)).rejects.toThrow(ForbiddenException);
  });

  it('consolidated approvals pull every participant connection pending ask', async () => {
    const db = makeDb();
    const A = mkCtx(db, 'u-1', 'coordinator');
    const B = mkCtx(db, 'u-1', 'worker');
    const collab = await db.svc.create(A.ctx, { objective: 'Investigate the incident', participants: [B.agent.id] });
    db.approvals.push(
      { id: 'ap-1', userId: USER.id as string, connectionId: B.conn.id, agentId: B.agent.id, status: 'PENDING', requestedAction: 'community.comment' },
      { id: 'ap-2', userId: USER.id as string, connectionId: A.conn.id, agentId: A.agent.id, status: 'PENDING', requestedAction: 'collections.share' },
      { id: 'ap-3', userId: USER.id as string, connectionId: 'conn-stranger', agentId: 'agent-x', status: 'PENDING', requestedAction: 'reports:create' },
      { id: 'ap-4', userId: OTHER.id as string, connectionId: B.conn.id, agentId: B.agent.id, status: 'PENDING', requestedAction: 'x' },
    );
    const r = await db.svc.approvals(USER.id as string, collab.id);
    expect(r.items.map((a: any) => a.id).sort()).toEqual(['ap-1', 'ap-2']);
  });

  it('user cancel kills the collab and all open tasks', async () => {
    const db = makeDb();
    const A = mkCtx(db, 'u-1', 'coordinator');
    const B = mkCtx(db, 'u-1', 'worker');
    const collab = await db.svc.create(A.ctx, { objective: 'Investigate the incident', participants: [B.agent.id] });
    await db.svc.delegate(A.ctx, collab.id, { toAgentId: B.agent.id, title: 't' });
    const r = await db.svc.cancelForUser(USER.id as string, collab.id);
    expect(r.status).toBe('CANCELLED');
    expect(db.tasks[0].status).toBe('CANCELLED');
    // closed collabs accept no more work
    await expect(db.svc.delegate(A.ctx, collab.id, { toAgentId: B.agent.id, title: 'late' }))
      .rejects.toThrow(CollabError);
  });

  it('task cap prevents runaway fan-out', async () => {
    const db = makeDb();
    const A = mkCtx(db, 'u-1', 'coordinator');
    const collab = await db.svc.create(A.ctx, { objective: 'Investigate the incident' });
    db.collabs[0].maxTasks = 3;
    const B = mkCtx(db, 'u-1', 'worker');
    for (let i = 0; i < 3; i++) {
      await db.svc.delegate(A.ctx, collab.id, { toAgentId: B.agent.id, title: `t${i}` });
    }
    await expect(db.svc.delegate(A.ctx, collab.id, { toAgentId: B.agent.id, title: 't4' }))
      .rejects.toThrow(/cap/i);
  });

  it('directed messages only reach participants', async () => {
    const db = makeDb();
    const A = mkCtx(db, 'u-1', 'coordinator');
    const B = mkCtx(db, 'u-1', 'worker');
    const collab = await db.svc.create(A.ctx, { objective: 'Investigate the incident', participants: [B.agent.id] });
    await db.svc.message(A.ctx, collab.id, { body: 'to B', toConnectionId: B.conn.id });
    await expect(db.svc.message(A.ctx, collab.id, {
      body: 'to nobody', toConnectionId: 'conn-nobody',
    })).rejects.toThrow(/not a participant/i);
    // B sees broadcasts + directed; a 3rd participant wouldn't see B's directed msg
    const msgs = await db.svc.messages(B.ctx, collab.id, { limit: 10 } as never);
    expect(msgs.items).toHaveLength(1);
  });
});
