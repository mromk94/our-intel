import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { RoutinesService, nextRunAt, type Recurrence } from './routines.service';

/**
 * CONNECT-10 — personal intel routines. The SQL sweeps are exercised
 * live; this suite pins the scheduling contract (wall-clock recurrences
 * in the user's tz), the executor semantics (significance, dedupe,
 * cooldown, resolution tracking), and the failure/retry ladder.
 */
describe('nextRunAt — recurrence math', () => {
  const from = new Date('2027-02-16T12:00:00Z'); // Tuesday UTC

  it('once → no next run', () => {
    expect(nextRunAt({ kind: 'once' }, from)).toBeNull();
  });
  it('interval → from + everyMinutes', () => {
    const n = nextRunAt({ kind: 'interval', everyMinutes: 45 }, from)!;
    expect(n.getTime() - from.getTime()).toBe(45 * 60_000);
  });
  it('daily at 07:00 UTC — same day when the slot is ahead', () => {
    const n = nextRunAt({ kind: 'daily', hour: 7, minute: 0, tz: 'UTC' }, new Date('2027-02-16T06:00:00Z'))!;
    expect(n.toISOString()).toBe('2027-02-16T07:00:00.000Z');
  });
  it('daily at 07:00 — rolls to tomorrow when the slot passed', () => {
    const n = nextRunAt({ kind: 'daily', hour: 7, minute: 0, tz: 'UTC' }, from)!;
    expect(n.toISOString()).toBe('2027-02-17T07:00:00.000Z');
  });
  it('weekday-only (Mon–Fri) — Saturday rolls to Monday', () => {
    const sat = new Date('2027-02-20T12:00:00Z'); // a Saturday
    const n = nextRunAt({ kind: 'daily', hour: 7, weekdays: [1, 2, 3, 4, 5], tz: 'UTC' }, sat)!;
    expect(n.toISOString()).toBe('2027-02-22T07:00:00.000Z'); // Monday
    expect(n.getUTCDay()).toBe(1);
  });
  it('weekly on Wednesday at 18:00', () => {
    const n = nextRunAt({ kind: 'weekly', weekday: 3, hour: 18, tz: 'UTC' }, from)!;
    expect(n.getUTCDay()).toBe(3);
    expect(n.getUTCHours()).toBe(18);
    expect(n.getTime()).toBeGreaterThan(from.getTime());
  });
  it('tz wall-clock — 07:00 Africa/Lagos is 06:00 UTC', () => {
    const n = nextRunAt({ kind: 'daily', hour: 7, minute: 0, tz: 'Africa/Lagos' }, new Date('2027-02-16T00:00:00Z'))!;
    expect(n.toISOString()).toBe('2027-02-16T06:00:00.000Z');
  });
});

describe('RoutinesService', () => {
  const USER: any = { id: 'u1', handle: 'user.one', status: 'ACTIVE', deletedAt: null };

  const mkPrisma = () => {
    const tasks = new Map<string, any>();
    const runs = new Map<string, any>();
    let seq = 0;
    const prisma: any = {
      _tasks: tasks, _runs: runs,
      connectTask: {
        create: jest.fn(async ({ data }: any) => {
          const t = { id: `task-${++seq}`, status: 'QUEUED', attempts: 0, cooldownUntil: null, state: null, notify: null, lastResult: null, lastError: null, createdAt: new Date(), ...data };
          tasks.set(t.id, t); return t;
        }),
        // snapshot clone — real prisma rows don't alias earlier reads
        findUnique: jest.fn(async ({ where }: any) => {
          const t = tasks.get(where.id);
          return t ? { ...t } : null;
        }),
        findMany: jest.fn(async ({ where }: any) => [...tasks.values()]
          .filter((t) => (!where.userId || t.userId === where.userId)
            && (!where.routineKind?.not || t.routineKind != null)
            && (!where.status || t.status === where.status)
            && (!where.scheduledAt?.lte || t.scheduledAt <= where.scheduledAt.lte))),
        update: jest.fn(async ({ where, data }: any) => {
          const t = tasks.get(where.id); Object.assign(t, data); return t;
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const t = tasks.get(where.id);
          if (!t || t.status !== where.status) return { count: 0 };
          t.status = data.status; t.runAt = data.runAt;
          if (data.attempts?.increment) t.attempts += data.attempts.increment;
          return { count: 1 };
        }),
      },
      connectTaskRun: {
        create: jest.fn(async ({ data }: any) => { const r = { id: `run-${++seq}`, ...data }; runs.set(r.id, r); return r; }),
        update: jest.fn(async ({ where, data }: any) => { const r = runs.get(where.id); Object.assign(r, data); return r; }),
        findMany: jest.fn(async ({ where }: any) => [...runs.values()].filter((r) => r.taskId === where.taskId)),
      },
      user: { findUnique: jest.fn(async () => USER) },
      geoFollow: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null) },
      intelReport: { findUnique: jest.fn(async () => null) },
      $queryRaw: jest.fn(async () => []),
      outboxEvent: { create: jest.fn(async ({ data }: any) => data) },
      $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
    };
    return prisma;
  };

  const connections: any = {
    checkScope: jest.fn(async () => true),
    recordActivity: jest.fn(async () => undefined),
  };
  const routes: any = { analyze: jest.fn() };
  const diplomatic: any = { restrictedCountryIds: jest.fn(async () => []) };
  const dispatch: any = { notify: jest.fn(async () => ({ id: 'n1' })) };

  const make = () => {
    const prisma = mkPrisma();
    const svc = new RoutinesService(prisma, connections, routes, diplomatic, dispatch);
    const ctx: any = { user: USER, agent: { id: 'ag1' }, connection: { id: 'conn1' } };
    return { svc, prisma, ctx };
  };

  beforeEach(() => jest.clearAllMocks());

  /* ---------- lifecycle ---------- */

  describe('create + validation', () => {
    it('creates a routine with schedule + activity record', async () => {
      const { svc, prisma, ctx } = make();
      const t = await svc.create(ctx, {
        routineKind: 'route_monitor',
        payload: { routeId: '11111111-1111-4111-8111-111111111111' },
        recurrence: { kind: 'daily', hour: 7, weekdays: [1, 2, 3, 4, 5], tz: 'Africa/Lagos' },
        notify: { minDisruption: 'SIGNIFICANT' },
      });
      expect(t.routineKind).toBe('route_monitor');
      expect(t.taskType).toBe('routine.route_monitor');
      expect(t.status).toBe('QUEUED');
      expect(t.scheduledAt.getTime()).toBeGreaterThan(Date.now());
      expect(connections.recordActivity).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'routine.create.route_monitor' }));
    });
    it('refuses unknown kinds, bad payloads, bad schedules, missing scope', async () => {
      const { svc, ctx } = make();
      await expect(svc.create(ctx, { routineKind: 'fly_to_moon', payload: {}, recurrence: { kind: 'once' } }))
        .rejects.toThrow(BadRequestException);
      await expect(svc.create(ctx, { routineKind: 'report_watch', payload: {}, recurrence: { kind: 'once' } }))
        .rejects.toThrow(/reportId/);
      await expect(svc.create(ctx, { routineKind: 'digest', payload: {}, recurrence: { kind: 'interval', everyMinutes: 5 } }))
        .rejects.toThrow(/everyMinutes/);
      await expect(svc.create(ctx, { routineKind: 'digest', payload: {}, recurrence: { kind: 'daily', hour: 7, tz: 'Mars/Olympus' } }))
        .rejects.toThrow(/timezone/);
      connections.checkScope.mockResolvedValueOnce(false);
      await expect(svc.create(ctx, { routineKind: 'digest', payload: {}, recurrence: { kind: 'once' } }))
        .rejects.toThrow(ForbiddenException);
    });
    it('pause → resume → edit → delete, all owner-scoped', async () => {
      const { svc, ctx } = make();
      const t = await svc.create(ctx, { routineKind: 'digest', payload: {}, recurrence: { kind: 'daily', hour: 19 } });
      expect((await svc.pause(USER, t.id)).status).toBe('PAUSED');
      const resumed = await svc.resume(USER, t.id);
      expect(resumed.status).toBe('QUEUED');
      expect(resumed.attempts).toBe(0);
      const edited = await svc.update(USER, t.id, { name: 'Evening wrap', recurrence: { kind: 'daily', hour: 20 } });
      expect(edited.name).toBe('Evening wrap');
      await svc.remove(USER, t.id);
      expect((await svc.history('u1', t.id)).length).toBe(0);
      // other user sees nothing
      await expect(svc.pause({ ...USER, id: 'other' }, t.id)).rejects.toThrow(NotFoundException);
      await expect(svc.history('other', t.id)).rejects.toThrow(NotFoundException);
    });
  });

  /* ---------- execution ---------- */

  const seedTask = async (svc: RoutinesService, ctx: any, over: any = {}) => {
    const t = await svc.create(ctx, {
      routineKind: 'route_monitor',
      payload: { routeId: '11111111-1111-4111-8111-111111111111' },
      recurrence: { kind: 'interval', everyMinutes: 60 },
      ...over,
    });
    return t;
  };

  const analyzeResult = (disruption: 'CLEAR' | 'MINOR' | 'SIGNIFICANT' | 'SEVERE', ids: string[] = []) => ({
    route: { provider: 'straight-line' }, endpoints: { savedRouteId: 'r1' },
    corridor: {}, disclaimer: 'not live traffic',
    summary: { disruption, activeFindings: ids.length, bySeverity: { high: 0, medium: 0, low: 0 } },
    findings: ids.map((id) => ({ reportId: id, publicRef: `OI-${id}`, title: `Report ${id}`, stale: false, resolved: false, distanceFromRouteM: 100 })),
  });

  it('route_monitor — alerts once per disruption signature, respects the floor', async () => {
    const { svc, ctx } = make();
    routes.analyze.mockResolvedValue(analyzeResult('SIGNIFICANT', ['r1', 'r2']));
    const t = await seedTask(svc, ctx, { notify: { minDisruption: 'SIGNIFICANT', cooldownMinutes: 0 } });
    await svc.run(t.id);
    expect(dispatch.notify).toHaveBeenCalledTimes(1);
    expect(dispatch.notify.mock.calls[0][0].dedupeKey).toContain(`routine:${t.id}:`);
    // same signature → silent
    await svc.run(t.id);
    expect(dispatch.notify).toHaveBeenCalledTimes(1);
    // below floor → silent
    routes.analyze.mockResolvedValue(analyzeResult('MINOR', ['r9']));
    await svc.run(t.id);
    expect(dispatch.notify).toHaveBeenCalledTimes(1);
    // new signature at/above floor → alerts again
    routes.analyze.mockResolvedValue(analyzeResult('SEVERE', ['r3']));
    await svc.run(t.id);
    expect(dispatch.notify).toHaveBeenCalledTimes(2);
  });

  it('recurring tasks reschedule; cooldown suppresses further notices', async () => {
    const { svc, ctx, prisma } = make();
    routes.analyze.mockResolvedValue(analyzeResult('SEVERE', ['r1']));
    const t = await seedTask(svc, ctx, { notify: { cooldownMinutes: 60 } });
    await svc.run(t.id);
    const after = prisma._tasks.get(t.id);
    expect(after.status).toBe('QUEUED');
    expect(after.scheduledAt.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
    expect(after.cooldownUntil).not.toBeNull();
    // second run in cooldown — signature changed but no delivery
    routes.analyze.mockResolvedValue(analyzeResult('SEVERE', ['r2']));
    await svc.run(t.id);
    expect(dispatch.notify).toHaveBeenCalledTimes(1);
  });

  it('one-shot routines complete permanently', async () => {
    const { svc, ctx, prisma } = make();
    routes.analyze.mockResolvedValue(analyzeResult('CLEAR'));
    const t = await svc.create(ctx, {
      routineKind: 'route_monitor',
      payload: { routeId: '11111111-1111-4111-8111-111111111111' },
      recurrence: { kind: 'once' },
    });
    await svc.run(t.id);
    expect(prisma._tasks.get(t.id).status).toBe('COMPLETED');
  });

  it('failures retry with backoff and trip to FAILED at 3 attempts + notify owner', async () => {
    const { svc, ctx, prisma } = make();
    routes.analyze.mockRejectedValue(new Error('provider exploded'));
    const t = await seedTask(svc, ctx);
    await svc.run(t.id); // attempt 1 → QUEUED + backoff
    let cur = prisma._tasks.get(t.id);
    expect(cur.status).toBe('QUEUED');
    expect(cur.lastError).toContain('exploded');
    cur.scheduledAt = new Date(); // force due
    await svc.run(t.id); // attempt 2
    cur = prisma._tasks.get(t.id);
    expect(cur.status).toBe('QUEUED');
    cur.scheduledAt = new Date();
    await svc.run(t.id); // attempt 3 → FAILED + owner notice
    cur = prisma._tasks.get(t.id);
    expect(cur.status).toBe('FAILED');
    expect(dispatch.notify).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'SYSTEM', dedupeKey: `routine-fail:${t.id}`,
    }));
    // FAILED no longer runs; resume resets
    cur.status = 'PAUSED';
    const resumed = await svc.resume(USER, t.id);
    expect(resumed.attempts).toBe(0);
  });

  it('report_watch — surfaces transitions, stays silent on steady state', async () => {
    const { svc, ctx, prisma } = make();
    prisma.intelReport.findUnique.mockResolvedValue({
      id: 'r1', publicRef: 'OI-1', title: 'Bridge out', lifecycle: 'PUBLISHED',
      verificationStatus: 'UNVERIFIED', incidentStatus: 'DEVELOPING',
      _count: { confirmations: 0 },
    });
    const t = await svc.create(ctx, {
      routineKind: 'report_watch',
      payload: { reportId: '11111111-1111-4111-8111-111111111111' },
      recurrence: { kind: 'interval', everyMinutes: 30 },
    });
    await svc.run(t.id); // baseline tallies — no notices
    expect(dispatch.notify).not.toHaveBeenCalled();
    // verify → VERIFIED + resolved
    prisma.intelReport.findUnique.mockResolvedValue({
      id: 'r1', publicRef: 'OI-1', title: 'Bridge out', lifecycle: 'PUBLISHED',
      verificationStatus: 'VERIFIED', incidentStatus: 'RESOLVED',
      _count: { confirmations: 4 },
    });
    await svc.run(t.id);
    const keys: string[] = dispatch.notify.mock.calls.map((c: any[]) => c[0].dedupeKey as string);
    expect(keys.some((k) => k.includes('ver:VERIFIED'))).toBe(true);
    expect(keys.some((k) => k.includes(':resolved'))).toBe(true);
    expect(keys.some((k) => k.includes('cf:'))).toBe(true); // 4 confirmations crossed bucket
    // steady state — silent again
    await svc.run(t.id);
    expect(dispatch.notify).toHaveBeenCalledTimes(3);
    // watching a deleted/missing report → run fails gracefully (task retries)
    prisma.intelReport.findUnique.mockResolvedValue(null);
    await svc.run(t.id);
    expect(prisma._tasks.get(t.id).lastError).toContain('not found');
  });

  it('corroboration_scout + neighbourhood_watch dedupe via seen-set', async () => {
    const { svc, ctx, prisma } = make();
    prisma.geoFollow.findMany.mockResolvedValue([{ localityId: 'loc-1', adminAreaId: null, landmarkId: null }]);
    prisma.$queryRaw.mockResolvedValue([
      { id: 'r1', public_ref: 'OI-1', title: 'Flooding on Admiralty', verification_status: 'UNVERIFIED', incident_status: 'DEVELOPING', confirmations: 0, published_at: new Date() },
    ]);
    const t = await svc.create(ctx, {
      routineKind: 'corroboration_scout', payload: {},
      recurrence: { kind: 'interval', everyMinutes: 120 },
      notify: { cooldownMinutes: 0 },
    });
    await svc.run(t.id);
    expect(dispatch.notify).toHaveBeenCalledTimes(1);
    await svc.run(t.id); // same report — silent
    expect(dispatch.notify).toHaveBeenCalledTimes(1);
    prisma.$queryRaw.mockResolvedValue([
      { id: 'r1', public_ref: 'OI-1', title: 'Flooding on Admiralty', verification_status: 'UNVERIFIED', incident_status: 'DEVELOPING', confirmations: 0, published_at: new Date() },
      { id: 'r2', public_ref: 'OI-2', title: 'Second report', verification_status: 'UNVERIFIED', incident_status: 'DEVELOPING', confirmations: 0, published_at: new Date() },
    ]);
    await svc.run(t.id); // new report — alerts again
    expect(dispatch.notify).toHaveBeenCalledTimes(2);
  });

  it('owner lifecycle — dead owner cancels; history records runs', async () => {
    const { svc, ctx, prisma } = make();
    routes.analyze.mockResolvedValue(analyzeResult('CLEAR'));
    const t = await seedTask(svc, ctx);
    await svc.run(t.id); // a real execution — lands in connect_task_runs
    const runs = await svc.history('u1', t.id);
    expect(runs.length).toBe(1);
    expect(runs[0].status).toBe('SUCCEEDED');
    // owner gone → next tick cancels the routine outright
    prisma.user.findUnique.mockResolvedValueOnce(null);
    await svc.run(t.id);
    expect(prisma._tasks.get(t.id).status).toBe('CANCELLED');
  });
});
