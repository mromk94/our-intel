import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConnectionsService } from './connections.service';
import { ConnectApprovalsService } from './approvals.service';

/**
 * CONNECT-11 — the agent management dashboard backend: suspend,
 * revoke-all, security events, and the merged provenance timeline
 * (AI_DELEGATED / AI_PREPARED_HUMAN_APPROVED / SCHEDULED / HUMAN).
 */
describe('agent dashboard — connections service', () => {
  const USER: any = { id: 'u1', handle: 'user.one', status: 'ACTIVE', deletedAt: null };
  const AGENT: any = { id: 'a1', clientId: 'agt_x', name: 'Watchbot' };

  const mkPrisma = () => {
    const conns = new Map<string, any>();
    const audits: any[] = [];
    const activities: any[] = [];
    const runs: any[] = [];
    const tasks = new Map<string, any>();
    const approvals: any[] = [];
    let seq = 0;
    const prisma: any = {
      _audits: audits, _activities: activities, _runs: runs, _approvals: approvals,
      connectConnection: {
        findUnique: jest.fn(async ({ where, include }: any) => {
          const c = conns.get(where.id) ?? null;
          if (!c) return null;
          const out = { ...c };
          if (include?.agent) out.agent = AGENT;
          if (include?.permissions) out.permissions = c._perms ?? [];
          return out;
        }),
        findMany: jest.fn(async ({ where }: any) => [...conns.values()]
          .filter((c) => c.userId === where.userId && (!where.status?.in || where.status.in.includes(c.status)))),
        update: jest.fn(async ({ where, data }: any) => {
          const c = conns.get(where.id); Object.assign(c, data); return c;
        }),
      },
      connectActivity: {
        findMany: jest.fn(async ({ where }: any) => activities
          .filter((a) => a.userId === where.userId)
          .sort((x, y) => y.createdAt - x.createdAt)
          .slice(0, 200)),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: `act-${++seq}`, createdAt: new Date(), ...data };
          activities.push(row); return row;
        }),
      },
      connectTaskRun: {
        findMany: jest.fn(async ({ where }: any) => runs
          .filter((r) => tasks.get(r.taskId)?.userId === where.task.userId)
          .sort((x, y) => y.startedAt - x.startedAt)
          .map((r) => ({ ...r, task: { name: tasks.get(r.taskId).name, taskType: tasks.get(r.taskId).taskType, agent: AGENT } }))
          .slice(0, 200)),
      },
      _tasks: tasks,
      auditLog: {
        create: jest.fn(async ({ data }: any) => { audits.push({ id: `aud-${++seq}`, createdAt: new Date(), ...data }); return data; }),
        findMany: jest.fn(async ({ where }: any) => audits
          .filter((a) => a.actorId === where.actorId && a.action.startsWith('connect.'))
          .sort((x, y) => y.createdAt - x.createdAt)
          .slice(0, 200)),
      },
      outboxEvent: { create: jest.fn(async ({ data }: any) => data) },
      connectApproval: {
        findUnique: jest.fn(async ({ where }: any) => approvals.find((a) => a.id === where.id) ?? null),
        findMany: jest.fn(async ({ where }: any) => approvals
          .filter((a) => a.userId === where.userId && (!where.status || a.status === where.status))
          .map((a) => ({ ...a, agent: { clientId: AGENT.clientId, name: AGENT.name } }))),
      },
    };
    const credentials: any = { revokeFamily: jest.fn(async () => undefined), issuePair: jest.fn() };
    return { prisma, credentials, conns };
  };

  const seed = (conns: Map<string, any>, over: any = {}) => {
    const id = `conn-${conns.size + 1}`;
    conns.set(id, {
      id, userId: 'u1', agentId: 'a1', status: 'ACTIVE',
      authorizedScopes: [], expiresAt: null, revokedAt: null, ...over,
    });
    return conns.get(id);
  };

  it('suspend — ACTIVE→SUSPENDED with audit; only ACTIVE suspends', async () => {
    const { prisma, credentials, conns } = mkPrisma();
    const svc = new ConnectionsService(prisma, credentials);
    const c = seed(conns);
    const out = await svc.suspend(USER, c.id);
    expect(out.status).toBe('SUSPENDED');
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'connect.connection.suspended' }),
    }));
    // scope checks fail while suspended
    expect(await svc.checkScope(c.id, 'intel:read')).toBe(false);
    // suspended/revoked can't suspend again; other's conn is invisible
    await expect(svc.suspend(USER, c.id)).rejects.toThrow(BadRequestException);
    await expect(svc.suspend({ ...USER, id: 'other' }, c.id)).rejects.toThrow(NotFoundException);
    // credentials family is NOT killed — resume restores access
    expect(credentials.revokeFamily).not.toHaveBeenCalled();
  });

  it('revokeAll — every live grant revoked + family killed + audited', async () => {
    const { prisma, credentials, conns } = mkPrisma();
    const svc = new ConnectionsService(prisma, credentials);
    seed(conns); seed(conns, { status: 'SUSPENDED' }); seed(conns, { status: 'REVOKED', revokedAt: new Date() });
    const res = await svc.revokeAll(USER);
    expect(res.revoked).toBe(2);
    expect([...conns.values()].every((c) => c.status === 'REVOKED')).toBe(true);
    expect(credentials.revokeFamily).toHaveBeenCalledTimes(2);
    const actions = prisma._audits.map((a: any) => a.action);
    expect(actions.filter((a: string) => a === 'connect.connection.revoked')).toHaveLength(2);
    expect(actions).toContain('connect.connections.revoke_all');
  });

  it('securityEvents — the owner\'s connect.* audit slice, newest first', async () => {
    const { prisma, credentials, conns } = mkPrisma();
    const svc = new ConnectionsService(prisma, credentials);
    const c = seed(conns);
    await svc.suspend(USER, c.id);
    prisma._audits.push({ actorId: 'u1', action: 'report.published', createdAt: new Date() }); // foreign
    const events = await svc.securityEvents('u1');
    expect(events).toHaveLength(1);
    expect(events[0].action).toBe('connect.connection.suspended');
  });

  it('timeline — merged provenance, newest first', async () => {
    const { prisma, credentials } = mkPrisma();
    const svc = new ConnectionsService(prisma, credentials);
    const t = (s: number) => new Date(Date.UTC(2027, 0, 2, 12, 0, s));
    prisma._activities.push(
      { id: 'a-delegated', userId: 'u1', agent: AGENT, action: 'intel.search_reports', executionStatus: 'SUCCEEDED', metadata: {}, createdAt: t(1) },
      { id: 'a-approved', userId: 'u1', agent: AGENT, action: 'intel.publish', executionStatus: 'SUCCEEDED', metadata: { approvalId: 'ap-1' }, createdAt: t(3) },
    );
    prisma._tasks.set('task-1', { userId: 'u1', name: 'Evening digest', taskType: 'routine.digest' });
    prisma._runs.push({ id: 'run-1', taskId: 'task-1', status: 'SUCCEEDED', summary: '0 new', startedAt: t(2) });
    prisma._audits.push(
      { id: 'aud-1', actorId: 'u1', action: 'connect.approval.approved', targetType: 'connect_approval', targetId: 'ap-1', createdAt: t(4) },
      { id: 'aud-2', actorId: 'u1', action: 'connect.connection.established', targetType: 'connect_connection', targetId: 'c1', createdAt: t(0) },
    );
    const items = await svc.timeline('u1');
    expect(items.map((i) => i.at.getTime())).toEqual([...items.map((i) => i.at.getTime())].sort((a, b) => b - a));
    const byId = (f: (i: any) => boolean) => items.find(f)!;
    expect(byId((i) => i.action === 'intel.search_reports').provenance).toBe('AI_DELEGATED');
    expect(byId((i) => i.action === 'intel.publish')).toMatchObject({ provenance: 'AI_PREPARED_HUMAN_APPROVED', approvalId: 'ap-1' });
    expect(byId((i) => i.action === 'Evening digest')).toMatchObject({ provenance: 'SCHEDULED', kind: 'ROUTINE_RUN' });
    expect(byId((i) => i.action === 'connect.approval.approved')).toMatchObject({ provenance: 'HUMAN', kind: 'DECISION' });
    expect(byId((i) => i.action === 'connect.connection.established').kind).toBe('SECURITY');
  });
});

describe('agent dashboard — approval enrichment', () => {
  it('listMine attaches catalog meta — RESTRICTED tier flags high-risk approvals', async () => {
    const approvals = [{
      id: 'ap-1', userId: 'u1', agentId: 'a1', connectionId: 'c1',
      requestedAction: 'reporting.submit', actionPayload: { action: 'reporting.submit', input: { draftId: 'd1' } },
      reason: 'file it', status: 'PENDING', expiresAt: new Date(Date.now() + 60000), createdAt: new Date(),
    }];
    const prisma: any = {
      connectApproval: {
        findMany: jest.fn(async () => approvals.map((a) => ({ ...a, agent: { clientId: 'x', name: 'A' } }))),
      },
    };
    const svc = new ConnectApprovalsService(prisma);
    const [row] = await svc.listMine('u1', 'PENDING');
    expect(row.actionMeta).toMatchObject({
      scope: 'reports:create', tier: 'RESTRICTED', category: 'REPORTING',
      resourceType: 'intel_report',
    });
  });

  it('listMine — unknown actions still return with null meta', async () => {
    const prisma: any = {
      connectApproval: {
        findMany: jest.fn(async () => [{
          id: 'ap-2', userId: 'u1', agentId: 'a1', requestedAction: 'legacy.gone',
          actionPayload: {}, status: 'PENDING', expiresAt: new Date(), createdAt: new Date(),
          agent: { clientId: 'x', name: 'A' },
        }]),
      },
    };
    const [row] = await new ConnectApprovalsService(prisma).listMine('u1');
    expect(row.actionMeta).toBeNull();
  });
});
