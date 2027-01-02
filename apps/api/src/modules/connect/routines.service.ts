import {
  BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException,
} from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DiplomaticService } from '../diplomatic/diplomatic.service';
import { NotificationDispatchService } from '../notifications/dispatch.service';
import { RoutesService } from '../routes/routes.service';
import { ConnectionsService } from './connections.service';
import type { AgentContext } from './credentials.service';

/* ------------------------------------------------------------------ types */

export type RoutineKind =
  | 'route_monitor' | 'neighbourhood_watch' | 'topic_monitor'
  | 'report_watch' | 'corroboration_scout' | 'digest';

export const ROUTINE_KINDS: RoutineKind[] = [
  'route_monitor', 'neighbourhood_watch', 'topic_monitor',
  'report_watch', 'corroboration_scout', 'digest',
];

export interface Recurrence {
  kind: 'once' | 'interval' | 'daily' | 'weekly';
  /** interval — minutes between runs (min 15). */
  everyMinutes?: number;
  /** daily/weekly — local wall-clock time in tz. */
  hour?: number;
  minute?: number;
  /** daily — restrict to these local weekdays (0=Sun). */
  weekdays?: number[];
  /** weekly — local weekday (0=Sun). */
  weekday?: number;
  /** IANA zone for wall-clock schedules — default UTC. */
  tz?: string;
}

export interface RoutineNotify {
  frequency?: 'INSTANT' | 'DIGEST' | 'MUTED';
  /** route_monitor — minimum disruption level before alerting. */
  minDisruption?: 'MINOR' | 'SIGNIFICANT' | 'SEVERE';
  /** Minutes a task stays quiet after delivering notices (default 120). */
  cooldownMinutes?: number;
}

interface RoutineNotice {
  title: string; body?: string;
  targetType?: 'REPORT' | 'INCIDENT' | 'USER';
  targetId?: string;
  dedupeKey: string;
}

interface RoutineOutcome {
  summary: string;
  findings: number;
  notices: RoutineNotice[];
  state?: Record<string, unknown>;
}

const DISRUPTION_RANK = { CLEAR: 0, MINOR: 1, SIGNIFICANT: 2, SEVERE: 3 } as const;
const MAX_RUN_NOTICES = 5;
const SEEN_CAP = 250;

/** Live-report predicate shared by every executor query. */
const LIVE = `r.lifecycle IN ('PUBLISHED','UPDATED','CORRECTED') AND r.deleted_at IS NULL`;

const seenPush = (state: Record<string, unknown>, ids: string[]): string[] => {
  const seen = [...(Array.isArray(state.seen) ? (state.seen as string[]) : []), ...ids];
  return [...new Set(seen)].slice(-SEEN_CAP);
};

/* ------------------------------------------------------------------ */

/**
 * Personal intel routines — standing, server-side intelligence loops an
 * agent configures under the user's grant. The scheduler executes them
 * whether or not the user (or the agent) is online; every executor is
 * read-only + notify — no executor performs approval-gated writes, so
 * autonomous execution can never escalate privilege.
 */
@Injectable()
export class RoutinesService {
  private readonly log = new Logger(RoutinesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: ConnectionsService,
    private readonly routes: RoutesService,
    private readonly diplomatic: DiplomaticService,
    private readonly dispatch: NotificationDispatchService,
  ) {}

  /* ---------------------------------------------------- lifecycle API */

  async create(ctx: AgentContext, input: {
    routineKind: string; name?: string;
    payload: Record<string, unknown>;
    recurrence: Recurrence;
    notify?: RoutineNotify;
  }, requiredScope = 'routines:manage') {
    const kind = input.routineKind as RoutineKind;
    if (!ROUTINE_KINDS.includes(kind)) {
      throw new BadRequestException(`Unknown routine kind: ${input.routineKind}`);
    }
    const scoped = await this.connections.checkScope(ctx.connection.id, requiredScope);
    if (!scoped) {
      throw new ForbiddenException({ code: 'SCOPE_DENIED', message: `Connection lacks the ${requiredScope} scope`, requiredScope });
    }
    this.validatePayload(kind, input.payload);
    this.validateRecurrence(input.recurrence);
    const task = await this.prisma.connectTask.create({
      data: {
        userId: ctx.user.id, agentId: ctx.agent.id, connectionId: ctx.connection.id,
        taskType: `routine.${kind}`,
        taskPayload: input.payload as Prisma.InputJsonValue,
        routineKind: kind,
        name: (input.name ?? defaultName(kind)).slice(0, 120),
        recurrence: input.recurrence as unknown as Prisma.InputJsonValue,
        notify: (input.notify ?? {}) as Prisma.InputJsonValue,
        scheduledAt: nextRunAt(input.recurrence, new Date()) ?? new Date(),
      },
    });
    await this.connections.recordActivity({
      userId: ctx.user.id, agentId: ctx.agent.id, connectionId: ctx.connection.id,
      action: `routine.create.${kind}`, resourceType: 'connect_task', resourceId: task.id,
      executionStatus: 'SUCCEEDED',
    });
    return task;
  }

  /** The user's routines across all agents, with creator identity. */
  listMine(userId: string) {
    return this.prisma.connectTask.findMany({
      where: { userId, routineKind: { not: null } },
      include: { agent: { select: { clientId: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  listForAgent(ctx: AgentContext) {
    return this.prisma.connectTask.findMany({
      where: { agentId: ctx.agent.id, connectionId: ctx.connection.id, routineKind: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  private async owned(userId: string, taskId: string) {
    const task = await this.prisma.connectTask.findUnique({ where: { id: taskId } });
    if (!task || task.userId !== userId || !task.routineKind) {
      throw new NotFoundException('Routine not found');
    }
    return task;
  }

  async pause(user: User, taskId: string) {
    const task = await this.owned(user.id, taskId);
    if (task.status === 'CANCELLED') throw new BadRequestException('Routine is cancelled');
    if (task.status === 'PAUSED') return task;
    return this.prisma.connectTask.update({
      where: { id: task.id }, data: { status: 'PAUSED' },
    });
  }

  async resume(user: User, taskId: string) {
    const task = await this.owned(user.id, taskId);
    if (task.status !== 'PAUSED' && task.status !== 'FAILED') {
      throw new BadRequestException(`Only paused or failed routines resume (status: ${task.status.toLowerCase()})`);
    }
    const rec = (task.recurrence ?? { kind: 'once' }) as unknown as Recurrence;
    return this.prisma.connectTask.update({
      where: { id: task.id },
      data: {
        status: 'QUEUED', attempts: 0, lastError: null,
        scheduledAt: nextRunAt(rec, new Date()) ?? new Date(),
      },
    });
  }

  async update(user: User, taskId: string, patch: {
    name?: string; payload?: Record<string, unknown>;
    recurrence?: Recurrence; notify?: RoutineNotify;
  }) {
    const task = await this.owned(user.id, taskId);
    if (task.status === 'CANCELLED') throw new BadRequestException('Routine is cancelled');
    const kind = task.routineKind as RoutineKind;
    const payload = (patch.payload ?? task.taskPayload) as Record<string, unknown>;
    const recurrence = (patch.recurrence ?? task.recurrence ?? { kind: 'once' }) as Recurrence;
    this.validatePayload(kind, payload);
    this.validateRecurrence(recurrence);
    return this.prisma.connectTask.update({
      where: { id: task.id },
      data: {
        ...(patch.name !== undefined ? { name: patch.name.slice(0, 120) } : {}),
        taskPayload: payload as Prisma.InputJsonValue,
        recurrence: recurrence as unknown as Prisma.InputJsonValue,
        ...(patch.notify !== undefined ? { notify: patch.notify as Prisma.InputJsonValue } : {}),
        ...(task.status === 'PAUSED'
          ? { status: 'QUEUED', scheduledAt: nextRunAt(recurrence, new Date()) ?? new Date() }
          : {}),
      },
    });
  }

  /** User delete — CANCELLED keeps the audit trail intact. */
  async remove(user: User, taskId: string) {
    const task = await this.owned(user.id, taskId);
    if (task.status === 'CANCELLED') return { removed: true };
    await this.prisma.connectTask.update({
      where: { id: task.id },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });
    return { removed: true };
  }

  history(userId: string, taskId: string) {
    return this.owned(userId, taskId).then(() =>
      this.prisma.connectTaskRun.findMany({
        where: { taskId }, orderBy: { startedAt: 'desc' }, take: 50,
      }));
  }

  /* ---------------------------------------------------- scheduling */

  /** Due runnable tasks for the scheduler tick. */
  due(now: Date) {
    return this.prisma.connectTask.findMany({
      where: {
        status: 'QUEUED',
        scheduledAt: { lte: now },
        routineKind: { not: null },
      },
      orderBy: { scheduledAt: 'asc' },
      take: 50,
    });
  }

  /**
   * Execute one routine: claim → run executor → dedupe/cooldown/notify →
   * reschedule or complete. Failures retry with linear backoff and trip
   * to FAILED (+ one user notification) after three attempts.
   */
  async run(taskId: string, now = new Date()): Promise<'ran' | 'skipped'> {
    const task = await this.prisma.connectTask.findUnique({ where: { id: taskId } });
    if (!task || task.status !== 'QUEUED' || !task.routineKind) return 'skipped';
    const user = await this.prisma.user.findUnique({ where: { id: task.userId } });
    if (!user || user.deletedAt || user.status !== 'ACTIVE') {
      await this.prisma.connectTask.update({
        where: { id: task.id }, data: { status: 'CANCELLED', completedAt: now, lastError: 'Owner unavailable' },
      });
      return 'skipped';
    }
    // Claim — a racing tick on another replica flips the status first.
    const claimed = await this.prisma.connectTask.updateMany({
      where: { id: task.id, status: 'QUEUED' },
      data: { status: 'RUNNING', runAt: now, attempts: { increment: 1 } },
    });
    if (claimed.count === 0) return 'skipped';

    const run = await this.prisma.connectTaskRun.create({
      data: { taskId: task.id, status: 'SUCCEEDED', startedAt: now },
    });
    try {
      const outcome = await this.execute(task as never, user);
      // Cooldown — the executor computed notices, but the task stays quiet.
      const inCooldown = task.cooldownUntil && task.cooldownUntil > now;
      const notices = inCooldown ? [] : outcome.notices.slice(0, MAX_RUN_NOTICES);
      let notified = 0;
      const frequency = ((task.notify as RoutineNotify | null)?.frequency ?? 'INSTANT');
      for (const n of notices) {
        const delivered = await this.dispatch.notify({
          userId: task.userId, kind: 'SYSTEM',
          title: n.title, body: n.body,
          targetType: n.targetType, targetId: n.targetId,
          dedupeKey: `routine:${task.id}:${n.dedupeKey}`,
          frequency,
        });
        if (delivered) notified += 1;
      }
      const cooldownMin = (task.notify as RoutineNotify | null)?.cooldownMinutes ?? 120;
      const recurring = isRecurring((task.recurrence ?? {}) as unknown as Recurrence);
      await this.prisma.$transaction([
        this.prisma.connectTaskRun.update({
          where: { id: run.id },
          data: { summary: outcome.summary, findings: outcome.findings, notified, finishedAt: new Date() },
        }),
        this.prisma.connectTask.update({
          where: { id: task.id },
          data: {
            status: recurring ? 'QUEUED' : 'COMPLETED',
            completedAt: recurring ? undefined : new Date(),
            scheduledAt: recurring
              ? nextRunAt(task.recurrence as unknown as Recurrence, now) ?? now
              : task.scheduledAt,
            state: { ...((task.state as object) ?? {}), ...(outcome.state ?? {}) } as Prisma.InputJsonValue,
            lastResult: { summary: outcome.summary, findings: outcome.findings, notified, at: now.toISOString() } as Prisma.InputJsonValue,
            lastError: null, attempts: 0, // retry counter is consecutive-failures only
            ...(notified > 0 ? { cooldownUntil: new Date(now.getTime() + cooldownMin * 60_000) } : {}),
          },
        }),
        ...(!recurring ? [
          this.prisma.outboxEvent.create({
            data: {
              aggregateType: 'CONNECT_TASK', aggregateId: task.id,
              eventType: 'connect.agent.task_completed',
              payload: {
                connectionId: task.connectionId, userId: task.userId, agentId: task.agentId,
                taskType: task.taskType, routineKind: task.routineKind, name: task.name,
                summary: outcome.summary, findings: outcome.findings, notified,
              },
            },
          }),
        ] : []),
      ]);
      return 'ran';
    } catch (e) {
      const msg = (e as Error).message.slice(0, 500);
      const dead = task.attempts + 1 >= 3;
      const backoffMin = 5 * (task.attempts + 1);
      await this.prisma.$transaction([
        this.prisma.connectTaskRun.update({
          where: { id: run.id },
          data: { status: 'FAILED', error: msg, finishedAt: new Date() },
        }),
        this.prisma.connectTask.update({
          where: { id: task.id },
          data: dead
            ? { status: 'FAILED', lastError: msg }
            : { status: 'QUEUED', lastError: msg, scheduledAt: new Date(now.getTime() + backoffMin * 60_000) },
        }),
        ...(dead ? [
          this.prisma.outboxEvent.create({
            data: {
              aggregateType: 'CONNECT_TASK', aggregateId: task.id,
              eventType: 'connect.agent.task_failed',
              payload: {
                connectionId: task.connectionId, userId: task.userId, agentId: task.agentId,
                taskType: task.taskType, routineKind: task.routineKind, name: task.name,
                error: msg, attempts: task.attempts + 1,
              },
            },
          }),
        ] : []),
      ]);
      if (dead) {
        await this.dispatch.notify({
          userId: task.userId, kind: 'SYSTEM',
          title: `Routine paused: ${task.name ?? task.routineKind}`,
          body: `"${task.name ?? task.routineKind}" failed repeatedly — resume it from your routines when you're ready.`,
          dedupeKey: `routine-fail:${task.id}`,
        });
      }
      this.log.warn(`routine ${task.routineKind} ${task.id} attempt ${task.attempts + 1}${dead ? ' — FAILED' : ''}: ${msg}`);
      return 'ran';
    }
  }

  /* ---------------------------------------------------- executors */

  private execute(task: { routineKind: string; taskPayload: unknown; state: unknown }, user: User): Promise<RoutineOutcome> {
    const p = (task.taskPayload ?? {}) as Record<string, unknown>;
    const state = (task.state ?? {}) as Record<string, unknown>;
    switch (task.routineKind as RoutineKind) {
      case 'route_monitor': return this.execRouteMonitor(task as never, p, state, user);
      case 'neighbourhood_watch': return this.execNeighbourhoodWatch(task as never, p, state, user);
      case 'topic_monitor': return this.execTopicMonitor(task as never, p, state, user);
      case 'report_watch': return this.execReportWatch(task as never, p, state, user);
      case 'corroboration_scout': return this.execCorroborationScout(task as never, p, state, user);
      case 'digest': return this.execDigest(task as never, p, state, user);
      default: return Promise.resolve({ summary: 'unknown routine kind', findings: 0, notices: [] });
    }
  }

  /** Daily route check — alerts when corridor disruption crosses the
   *  configured floor, once per distinct disruption signature. */
  private async execRouteMonitor(
    task: { id: string; name: string | null; notify: unknown },
    p: Record<string, unknown>, state: Record<string, unknown>, user: User,
  ): Promise<RoutineOutcome> {
    const r = await this.routes.analyze(user, {
      routeId: p.routeId as string | undefined,
      origin: p.origin as never,
      destination: p.destination as never,
      corridorKm: p.corridorKm as number | undefined,
      categoryKeys: p.categoryKeys as string[] | undefined,
    }, { precise: false });

    const floor = DISRUPTION_RANK[
      (task.notify as RoutineNotify | null)?.minDisruption ?? 'SIGNIFICANT'
    ];
    const level = DISRUPTION_RANK[r.summary.disruption];
    const sig = `${r.summary.disruption}:${r.findings
      .filter((f) => !f.stale && !f.resolved)
      .map((f) => f.reportId).sort().slice(0, 8).join(',')}`;

    const notices: RoutineNotice[] = [];
    if (level >= floor && sig !== state.sig) {
      const top = r.findings.filter((f) => !f.stale && !f.resolved).slice(0, 3);
      notices.push({
        title: `Route alert — ${r.summary.disruption.toLowerCase()} disruption`,
        body: top.length
          ? top.map((f) => `${f.title ?? f.publicRef} (${f.distanceFromRouteM}m off-route)`).join('; ')
          : r.disclaimer,
        dedupeKey: `sig:${sig}`,
      });
    }
    return {
      summary: `${r.summary.disruption} — ${r.summary.activeFindings} active finding(s) along ${task.name ?? 'the route'}`,
      findings: r.summary.activeFindings,
      notices,
      state: { sig, seen: seenPush(state, r.findings.map((f) => f.reportId)) },
    };
  }

  /** Neighbourhood watch — significant new reports in a watched area,
   *  plus resolution transitions on previously-reported ones. */
  private async execNeighbourhoodWatch(
    task: { id: string; name: string | null },
    p: Record<string, unknown>, state: Record<string, unknown>, user: User,
  ): Promise<RoutineOutcome> {
    const area = await this.areaScope(user, p);
    if (!area) throw new BadRequestException('neighbourhood_watch needs an area (localityId, adminAreaId or geoFollowId)');
    const since = this.lastRun(state, 24);
    const restricted = await this.diplomatic.restrictedCountryIds(user);
    const rows = await this.prisma.$queryRaw<{ id: string; public_ref: string; title: string | null; verification_status: string; incident_status: string | null; confirmations: number; published_at: Date | null }[]>`
      SELECT r.id, r.public_ref, r.title, r.verification_status, r.incident_status,
             coalesce(cf.n, 0)::int AS confirmations, r.published_at
      FROM intel_reports r
      LEFT JOIN (SELECT report_id, count(*) n FROM intel_confirmations GROUP BY report_id) cf
             ON cf.report_id = r.id
      WHERE ${Prisma.raw(LIVE)} AND r.published_at > ${since}
        AND ${area}
        ${restricted.length ? Prisma.sql`AND r.country_id <> ALL(${restricted}::uuid[])` : Prisma.empty}
      ORDER BY r.published_at DESC LIMIT 50`;

    const seen = new Set(Array.isArray(state.seen) ? (state.seen as string[]) : []);
    const fresh = rows.filter((r) => !seen.has(r.id));
    const significant = fresh.filter((r) =>
      r.incident_status === 'DEVELOPING' || r.incident_status === 'ESCALATING'
      || r.verification_status === 'VERIFIED' || r.verification_status === 'CORROBORATED'
      || r.confirmations >= 2);
    const notices = significant.map((r) => ({
      title: `New report in your watched area`,
      body: `${r.title ?? r.public_ref} — ${r.verification_status.toLowerCase()}${r.confirmations ? `, ${r.confirmations} confirmations` : ''}`,
      targetType: 'REPORT' as const, targetId: r.id,
      dedupeKey: `rpt:${r.id}`,
    }));
    return {
      summary: `${fresh.length} new report(s), ${significant.length} significant`,
      findings: fresh.length,
      notices,
      state: { seen: seenPush(state, rows.map((r) => r.id)), lastRunAt: new Date().toISOString() },
    };
  }

  /** Topic monitor — new reports matching a query and/or category. */
  private async execTopicMonitor(
    task: { id: string; name: string | null },
    p: Record<string, unknown>, state: Record<string, unknown>, user: User,
  ): Promise<RoutineOutcome> {
    const q = (p.q as string | undefined)?.trim();
    const categoryKey = (p.categoryKey as string | undefined)?.toLowerCase();
    const countryId = p.countryId as string | undefined;
    if (!q && !categoryKey && !p.categoryId) {
      throw new BadRequestException('topic_monitor needs q, categoryKey or categoryId');
    }
    const since = this.lastRun(state, 24);
    const restricted = await this.diplomatic.restrictedCountryIds(user);
    const match: Prisma.Sql[] = [];
    if (q) match.push(Prisma.sql`(r.title ILIKE ${'%' + q + '%'} OR r.description ILIKE ${'%' + q + '%'})`);
    if (categoryKey) match.push(Prisma.sql`c.key = ${categoryKey}`);
    if (p.categoryId) match.push(Prisma.sql`r.category_id = ${p.categoryId as string}::uuid`);
    const rows = await this.prisma.$queryRaw<{ id: string; public_ref: string; title: string | null; verification_status: string }[]>`
      SELECT r.id, r.public_ref, r.title, r.verification_status
      FROM intel_reports r
      LEFT JOIN intel_categories c ON c.id = r.category_id
      WHERE ${Prisma.raw(LIVE)} AND r.published_at > ${since}
        AND (${Prisma.join(match, ' OR ')})
        ${countryId ? Prisma.sql`AND r.country_id = ${countryId}::uuid` : Prisma.empty}
        ${restricted.length ? Prisma.sql`AND r.country_id <> ALL(${restricted}::uuid[])` : Prisma.empty}
      ORDER BY r.published_at DESC LIMIT 50`;

    const seen = new Set(Array.isArray(state.seen) ? (state.seen as string[]) : []);
    const fresh = rows.filter((r) => !seen.has(r.id));
    return {
      summary: `${fresh.length} new report(s) on the watched topic`,
      findings: fresh.length,
      notices: fresh.map((r) => ({
        title: `New report on "${task.name ?? 'your topic'}"`,
        body: `${r.title ?? r.public_ref} — ${r.verification_status.toLowerCase()}`,
        targetType: 'REPORT' as const, targetId: r.id,
        dedupeKey: `rpt:${r.id}`,
      })),
      state: { seen: seenPush(state, rows.map((r) => r.id)), lastRunAt: new Date().toISOString() },
    };
  }

  /** Report follow-up — verification/status transitions, growth in
   *  community confirmations, lifecycle changes, resolution. */
  private async execReportWatch(
    task: { id: string; name: string | null },
    p: Record<string, unknown>, state: Record<string, unknown>, _user: User,
  ): Promise<RoutineOutcome> {
    const report = await this.prisma.intelReport.findUnique({
      where: { id: p.reportId as string },
      select: {
        id: true, publicRef: true, title: true, lifecycle: true,
        verificationStatus: true, incidentStatus: true,
        _count: { select: { confirmations: true } },
      },
    });
    if (!report) throw new NotFoundException('Watched report not found');
    const tallies = (state.tallies ?? {}) as Record<string, unknown>;
    const notices: RoutineNotice[] = [];
    const ref = report.title ?? report.publicRef;

    if (tallies.verification !== undefined && tallies.verification !== report.verificationStatus) {
      notices.push({
        title: `Verification changed on ${ref}`,
        body: `${String(tallies.verification).toLowerCase()} → ${report.verificationStatus.toLowerCase()}`,
        targetType: 'REPORT', targetId: report.id,
        dedupeKey: `ver:${report.verificationStatus}`,
      });
    }
    if ((report.incidentStatus === 'RESOLVED' || report.incidentStatus === 'CLOSED')
        && tallies.incident !== report.incidentStatus) {
      notices.push({
        title: `Resolved: ${ref}`,
        body: `The report was marked ${report.incidentStatus.toLowerCase()}.`,
        targetType: 'REPORT', targetId: report.id,
        dedupeKey: `resolved`,
      });
    }
    if ((report.lifecycle === 'CORRECTED' || report.lifecycle === 'RETRACTED')
        && tallies.lifecycle !== report.lifecycle) {
      notices.push({
        title: `${report.lifecycle === 'CORRECTED' ? 'Corrected' : 'Withdrawn'}: ${ref}`,
        targetType: 'REPORT', targetId: report.id,
        dedupeKey: `lc:${report.lifecycle}`,
      });
    }
    const confirmations = report._count.confirmations;
    const prevBucket = Math.floor(Number(tallies.confirmations ?? 0) / 3);
    const bucket = Math.floor(confirmations / 3);
    if (bucket > prevBucket && confirmations > 0) {
      notices.push({
        title: `${confirmations} confirmations on ${ref}`,
        body: 'Community corroboration is building on this report.',
        targetType: 'REPORT', targetId: report.id,
        dedupeKey: `cf:${bucket}`,
      });
    }
    return {
      summary: `ver=${report.verificationStatus} incident=${report.incidentStatus ?? '—'} confirmations=${confirmations}`,
      findings: notices.length,
      notices,
      state: {
        tallies: {
          verification: report.verificationStatus, incident: report.incidentStatus,
          lifecycle: report.lifecycle, confirmations,
        },
      },
    };
  }

  /** Corroboration scout — UNVERIFIED reports near the user's saved
   *  locations that need community confirmation. */
  private async execCorroborationScout(
    task: { id: string; name: string | null },
    _p: Record<string, unknown>, state: Record<string, unknown>, user: User,
  ): Promise<RoutineOutcome> {
    const follows = await this.prisma.geoFollow.findMany({
      where: { userId: user.id, targetType: { in: ['LOCALITY', 'ADMIN_AREA', 'LANDMARK'] } },
      select: { localityId: true, adminAreaId: true, landmarkId: true },
      take: 25,
    });
    if (follows.length === 0) {
      return { summary: 'no saved locations to scout', findings: 0, notices: [], state: { lastRunAt: new Date().toISOString() } };
    }
    const localityIds = follows.map((f) => f.localityId).filter(Boolean) as string[];
    const areaIds = follows.map((f) => f.adminAreaId).filter(Boolean) as string[];
    const landmarkIds = follows.map((f) => f.landmarkId).filter(Boolean) as string[];
    const since = new Date(Date.now() - 48 * 3_600_000);
    const restricted = await this.diplomatic.restrictedCountryIds(user);
    const near: Prisma.Sql[] = [];
    if (localityIds.length) near.push(Prisma.sql`r.locality_id = ANY(${localityIds}::uuid[])`);
    if (areaIds.length) near.push(Prisma.sql`r.admin_area_id = ANY(${areaIds}::uuid[])`);
    if (landmarkIds.length) near.push(Prisma.sql`r.landmark_id = ANY(${landmarkIds}::uuid[])`);
    const rows = await this.prisma.$queryRaw<{ id: string; public_ref: string; title: string | null }[]>`
      SELECT r.id, r.public_ref, r.title
      FROM intel_reports r
      WHERE ${Prisma.raw(LIVE)}
        AND r.verification_status = 'UNVERIFIED'
        AND r.published_at > ${since}
        AND (${Prisma.join(near, ' OR ')})
        ${restricted.length ? Prisma.sql`AND r.country_id <> ALL(${restricted}::uuid[])` : Prisma.empty}
      ORDER BY r.published_at DESC LIMIT 50`;

    const seen = new Set(Array.isArray(state.seen) ? (state.seen as string[]) : []);
    const fresh = rows.filter((r) => !seen.has(r.id));
    const notices: RoutineNotice[] = [];
    if (fresh.length > 0) {
      notices.push({
        title: `${fresh.length} report${fresh.length === 1 ? '' : 's'} near your saved places need corroboration`,
        body: fresh.slice(0, 3).map((r) => r.title ?? r.public_ref).join('; '),
        targetType: 'REPORT', targetId: fresh[0].id,
        dedupeKey: `scout:${fresh.map((r) => r.id).sort().slice(0, 5).join(',')}`,
      });
    }
    return {
      summary: `${fresh.length} new UNVERIFIED report(s) near saved places`,
      findings: fresh.length,
      notices,
      state: { seen: seenPush(state, rows.map((r) => r.id)), lastRunAt: new Date().toISOString() },
    };
  }

  /** Evening digest — one rollup of the last 24h across the user's
   *  followed places. */
  private async execDigest(
    task: { id: string; name: string | null },
    _p: Record<string, unknown>, _state: Record<string, unknown>, user: User,
  ): Promise<RoutineOutcome> {
    const follows = await this.prisma.geoFollow.findMany({
      where: { userId: user.id, targetType: { in: ['COUNTRY', 'ADMIN_AREA', 'LOCALITY', 'LANDMARK'] } },
      select: { countryId: true, localityId: true, adminAreaId: true, landmarkId: true },
      take: 25,
    });
    if (follows.length === 0) {
      return { summary: 'no saved locations — digest skipped', findings: 0, notices: [] };
    }
    const countryIds = follows.map((f) => f.countryId).filter(Boolean) as string[];
    const localityIds = follows.map((f) => f.localityId).filter(Boolean) as string[];
    const areaIds = follows.map((f) => f.adminAreaId).filter(Boolean) as string[];
    const landmarkIds = follows.map((f) => f.landmarkId).filter(Boolean) as string[];
    const since = new Date(Date.now() - 24 * 3_600_000);
    const restricted = await this.diplomatic.restrictedCountryIds(user);
    const near: Prisma.Sql[] = [];
    if (countryIds.length) near.push(Prisma.sql`r.country_id = ANY(${countryIds}::uuid[])`);
    if (localityIds.length) near.push(Prisma.sql`r.locality_id = ANY(${localityIds}::uuid[])`);
    if (areaIds.length) near.push(Prisma.sql`r.admin_area_id = ANY(${areaIds}::uuid[])`);
    if (landmarkIds.length) near.push(Prisma.sql`r.landmark_id = ANY(${landmarkIds}::uuid[])`);
    const rows = await this.prisma.$queryRaw<{ id: string; public_ref: string; title: string | null; verification_status: string; category_label: string | null }[]>`
      SELECT r.id, r.public_ref, r.title, r.verification_status, c.label AS category_label
      FROM intel_reports r LEFT JOIN intel_categories c ON c.id = r.category_id
      WHERE ${Prisma.raw(LIVE)} AND r.published_at > ${since}
        AND (${Prisma.join(near, ' OR ')})
        ${restricted.length ? Prisma.sql`AND r.country_id <> ALL(${restricted}::uuid[])` : Prisma.empty}
      ORDER BY r.published_at DESC LIMIT 30`;

    if (rows.length === 0) {
      return { summary: 'quiet day — no new reports near saved places', findings: 0, notices: [] };
    }
    const verified = rows.filter((r) => r.verification_status === 'VERIFIED' || r.verification_status === 'CORROBORATED').length;
    const dayBucket = new Date().toISOString().slice(0, 10);
    return {
      summary: `${rows.length} report(s) in the last 24h, ${verified} verified/corroborated`,
      findings: rows.length,
      notices: [{
        title: `Your intel digest — ${rows.length} new report${rows.length === 1 ? '' : 's'}`,
        body: rows.slice(0, 4).map((r) => `${r.title ?? r.public_ref}${r.category_label ? ` (${r.category_label})` : ''}`).join('; ')
          + `${verified ? ` · ${verified} verified/corroborated` : ''}`,
        targetType: 'REPORT', targetId: rows[0].id,
        dedupeKey: `digest:${dayBucket}`,
      }],
    };
  }

  /* ---------------------------------------------------- helpers */

  /** Area scope for neighbourhood_watch — geoFollow resolves to its place. */
  private async areaScope(user: User, p: Record<string, unknown>): Promise<Prisma.Sql | null> {
    let { localityId, adminAreaId, landmarkId } = p as { localityId?: string; adminAreaId?: string; landmarkId?: string };
    if (p.geoFollowId) {
      const follow = await this.prisma.geoFollow.findUnique({ where: { id: p.geoFollowId as string } });
      if (!follow || follow.userId !== user.id) throw new NotFoundException('Saved location not found');
      localityId = follow.localityId ?? undefined;
      adminAreaId = follow.adminAreaId ?? undefined;
      landmarkId = follow.landmarkId ?? undefined;
      if (!localityId && !adminAreaId && !landmarkId) return null; // country follow — too coarse
    }
    if (localityId) return Prisma.sql`r.locality_id = ${localityId}::uuid`;
    if (adminAreaId) return Prisma.sql`r.admin_area_id = ${adminAreaId}::uuid`;
    if (landmarkId) return Prisma.sql`r.landmark_id = ${landmarkId}::uuid`;
    return null;
  }

  private lastRun(state: Record<string, unknown>, fallbackHours: number): Date {
    const last = state.lastRunAt ? new Date(state.lastRunAt as string) : null;
    const floor = new Date(Date.now() - fallbackHours * 3_600_000);
    return last && last > floor ? last : floor;
  }

  /* ---------------------------------------------------- validation */

  private validatePayload(kind: RoutineKind, p: Record<string, unknown>) {
    const uuid = (k: string) => {
      const v = p[k];
      if (v !== undefined && !/^[0-9a-f-]{36}$/i.test(String(v))) {
        throw new BadRequestException(`${k} must be a uuid`);
      }
    };
    switch (kind) {
      case 'route_monitor':
        if (!p.routeId && !(p.origin && p.destination)) {
          throw new BadRequestException('route_monitor needs routeId or origin+destination');
        }
        uuid('routeId');
        break;
      case 'neighbourhood_watch':
        if (!p.localityId && !p.adminAreaId && !p.geoFollowId && !p.landmarkId) {
          throw new BadRequestException('neighbourhood_watch needs a localityId, adminAreaId, landmarkId or geoFollowId');
        }
        uuid('localityId'); uuid('adminAreaId'); uuid('landmarkId'); uuid('geoFollowId');
        break;
      case 'topic_monitor':
        if (!p.q && !p.categoryId && !p.categoryKey) {
          throw new BadRequestException('topic_monitor needs q, categoryKey or categoryId');
        }
        uuid('categoryId'); uuid('countryId');
        break;
      case 'report_watch':
        uuid('reportId');
        if (!p.reportId) throw new BadRequestException('report_watch needs reportId');
        break;
      case 'corroboration_scout':
      case 'digest':
        break;
    }
  }

  private validateRecurrence(r: Recurrence) {
    if (!r || !['once', 'interval', 'daily', 'weekly'].includes(r.kind)) {
      throw new BadRequestException('recurrence.kind must be once|interval|daily|weekly');
    }
    if (r.kind === 'interval' && (!r.everyMinutes || r.everyMinutes < 15 || r.everyMinutes > 24 * 60)) {
      throw new BadRequestException('interval routines need everyMinutes between 15 and 1440');
    }
    if ((r.kind === 'daily' || r.kind === 'weekly')) {
      if (r.hour !== undefined && (r.hour < 0 || r.hour > 23)) throw new BadRequestException('hour must be 0..23');
      if (r.minute !== undefined && (r.minute < 0 || r.minute > 59)) throw new BadRequestException('minute must be 0..59');
      if (r.tz) {
        try { new Intl.DateTimeFormat('en', { timeZone: r.tz }); }
        catch { throw new BadRequestException(`Unknown timezone: ${r.tz}`); }
      }
    }
  }
}

const defaultName = (kind: RoutineKind) => ({
  route_monitor: 'Route monitor',
  neighbourhood_watch: 'Neighbourhood watch',
  topic_monitor: 'Topic monitor',
  report_watch: 'Report follow-up',
  corroboration_scout: 'Corroboration scout',
  digest: 'Daily digest',
}[kind]);

const isRecurring = (r: Recurrence) => r.kind !== 'once';

/* ------------------------------------------------------------------
 * Recurrence math — wall-clock schedules evaluated in the user's tz via
 * Intl (no tz database column needed). Two-pass offset correction keeps
 * DST edges honest.
 * ------------------------------------------------------------------ */

function localParts(now: Date, tz: string) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: 'numeric', minute: 'numeric', weekday: 'short', hour12: false,
    }).formatToParts(now);
    const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    const wd: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return {
      y: +g('year'), m: +g('month'), d: +g('day'),
      hour: +g('hour') % 24, minute: +g('minute'), weekday: wd[g('weekday')] ?? 0,
    };
  } catch { return null; }
}

/** UTC instant whose local wall-clock is (y,m,d,h,mi) in tz. */
function wallToUtc(y: number, m: number, d: number, h: number, mi: number, tz: string): Date {
  const t = Date.UTC(y, m - 1, d, h, mi);
  const offset = (at: number) => {
    const l = localParts(new Date(at), tz);
    if (!l) return 0;
    return Date.UTC(l.y, l.m - 1, l.d, l.hour, l.minute) - at;
  };
  const o1 = offset(t);
  const res = t - o1;
  const o2 = offset(res);
  // Only re-correct when the offset actually differs across the boundary
  // (DST edge) — a second unconditional subtraction overshoots.
  return new Date(o2 === o1 ? res : t - o2);
}

/**
 * Next fire instant after `from` — null means the schedule is done
 * (one-shot). Interval anchors on `from`; daily/weekly walk forward in
 * the user's local calendar (≤370 days) until a wall-clock slot lands
 * after `from`.
 */
export function nextRunAt(r: Recurrence, from: Date): Date | null {
  if (r.kind === 'once') return null;
  if (r.kind === 'interval') {
    return new Date(from.getTime() + (r.everyMinutes ?? 60) * 60_000);
  }
  const tz = r.tz ?? 'UTC';
  const hour = r.hour ?? 7;
  const minute = r.minute ?? 0;
  const loc = localParts(from, tz);
  if (!loc) return new Date(from.getTime() + 24 * 3_600_000);
  const allowed = r.kind === 'weekly'
    ? [r.weekday ?? 1]
    : (r.weekdays && r.weekdays.length ? r.weekdays : [0, 1, 2, 3, 4, 5, 6]);
  // Walk the user's local calendar days — Date.UTC normalizes overflow,
  // and weekday is a pure function of the calendar date.
  for (let i = 0; i < 370; i++) {
    const dayUtc = Date.UTC(loc.y, loc.m - 1, loc.d + i);
    const day = new Date(dayUtc);
    if (!allowed.includes(day.getUTCDay())) continue;
    const slot = wallToUtc(
      day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hour, minute, tz,
    );
    if (slot > from) return slot;
  }
  return null;
}
