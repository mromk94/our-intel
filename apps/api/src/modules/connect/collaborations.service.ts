import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CollabTaskStatus, ConnectCollabStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CursorQueryDto, paginateById } from '../../common/pagination/cursor';
import type { AgentContext } from './credentials.service';

/* ------------------------------------------------------------------ */
/* CONNECT-18 — multi-agent collaboration.                             */
/*                                                                     */
/* A coordinator agent opens a collaboration on ONE user's objective   */
/* and delegates bounded sub-tasks to other agents that same user has  */
/* authorized. The hard rules:                                         */
/*                                                                     */
/* - every participant is an (agent, connection) pair belonging to the */
/*   collab's owner — an agent acts ONLY through its own connection    */
/*   and its own granted scopes. Delegation transfers work, never      */
/*   permission.                                                       */
/* - the coordinator gets no special execution power — approval-       */
/*   floored actions inside delegated work still raise approvals the   */
/*   user must decide (surfaced via the consolidated approvals feed).  */
/* - runaway guards: per-collab task cap, delegation-chain depth cap,  */
/*   and cycle detection via chainAgentIds — an agent can never be     */
/*   handed a task it already delegated upstream.                      */
/* - everything lands in connect_collab_events — collaboration         */
/*   history is the audit trail.                                       */
/* ------------------------------------------------------------------ */

const MAX_OPEN_COLLABS = 5;   // per user
const MAX_TASKS = 20;         // per collab
const MAX_DEPTH = 3;          // delegation-chain depth

const AGENT_MINI = {
  select: { id: true, clientId: true, name: true, provider: true, agentType: true },
} as const;

const CONN_WITH_AGENT = {
  id: true, userId: true, status: true, authorizedScopes: true,
  agent: AGENT_MINI,
} as const;

export class CollabError extends BadRequestException {}

@Injectable()
export class CollaborationsService {
  constructor(private readonly prisma: PrismaService) {}

  private async event(
    collabId: string, action: string,
    opts?: { agentId?: string; taskId?: string; metadata?: Record<string, unknown> },
  ) {
    await this.prisma.connectCollabEvent.create({
      data: {
        collabId, action,
        agentId: opts?.agentId ?? null, taskId: opts?.taskId ?? null,
        metadata: (opts?.metadata ?? undefined) as never,
      },
    });
  }

  /** The collab the calling connection participates in (any role). */
  private async participantCollab(ctx: AgentContext, collabId: string) {
    const collab = await this.prisma.connectCollaboration.findUnique({
      where: { id: collabId },
      include: { participants: { include: { agent: AGENT_MINI } } },
    });
    if (!collab || collab.userId !== ctx.user.id) throw new NotFoundException('Collaboration not found');
    const me = collab.participants.find((p) => p.connectionId === ctx.connection.id);
    if (!me) {
      throw new ForbiddenException({
        code: 'NOT_A_PARTICIPANT',
        message: 'This connection is not a participant in the collaboration.',
      });
    }
    return { collab, me };
  }

  private assertLive(collab: { status: ConnectCollabStatus }) {
    if (collab.status === 'COMPLETED' || collab.status === 'FAILED' || collab.status === 'CANCELLED') {
      throw new CollabError(`Collaboration is ${collab.status.toLowerCase()} — it accepts no more work`);
    }
  }

  /**
   * Resolve a worker: the agent must have an ACTIVE connection to the
   * collab owner with collab:participate granted. Independent
   * authorization is the whole point — no scope is conferred by being
   * invited.
   */
  private async resolveWorkerConnection(userId: string, agentId: string) {
    const conn = await this.prisma.connectConnection.findFirst({
      where: { userId, agentId, status: 'ACTIVE' },
      include: {
        agent: AGENT_MINI,
        permissions: { where: { permissionKey: 'collab:participate', enabled: true } },
      },
    });
    if (!conn) {
      throw new BadRequestException({
        code: 'AGENT_NOT_CONNECTED',
        message: 'That agent has no active connection to this user — connect it first.',
      });
    }
    if (conn.permissions.length === 0) {
      throw new BadRequestException({
        code: 'SCOPE_DENIED',
        message: `Agent "${conn.agent.name}" lacks collab:participate — grant it on the connection.`,
        requiredScope: 'collab:participate',
      });
    }
    return conn;
  }

  /* ------------------------------------------------------------ create */

  async create(ctx: AgentContext, dto: {
    objective: string;
    context?: Record<string, unknown>;
    participants?: string[]; // agent ids
  }) {
    const objective = dto.objective?.trim();
    if (!objective || objective.length < 5 || objective.length > 500) {
      throw new BadRequestException('objective must be 5–500 characters');
    }
    const open = await this.prisma.connectCollaboration.count({
      where: { userId: ctx.user.id, status: { in: ['OPEN', 'RUNNING'] } },
    });
    if (open >= MAX_OPEN_COLLABS) {
      throw new CollabError(`Collaboration limit reached (${MAX_OPEN_COLLABS} open) — close one first`);
    }

    const workerIds = [...new Set(dto.participants ?? [])].filter((a) => a !== ctx.agent.id);
    if (workerIds.length > MAX_TASKS) throw new BadRequestException(`At most ${MAX_TASKS} participants`);

    const collab = await this.prisma.connectCollaboration.create({
      data: {
        userId: ctx.user.id,
        coordinatorConnectionId: ctx.connection.id,
        coordinatorAgentId: ctx.agent.id,
        objective,
        context: (dto.context ?? {}) as never,
        maxTasks: MAX_TASKS, maxDepth: MAX_DEPTH,
        participants: {
          create: [
            { agentId: ctx.agent.id, connectionId: ctx.connection.id, role: 'COORDINATOR' },
          ],
        },
      },
      include: { participants: { include: { agent: AGENT_MINI } } },
    });
    await this.event(collab.id, 'collab.created', { agentId: ctx.agent.id });

    // Invite workers — each must be independently connected + scoped.
    for (const agentId of workerIds) {
      const conn = await this.resolveWorkerConnection(ctx.user.id, agentId);
      await this.prisma.connectCollabParticipant.create({
        data: {
          collabId: collab.id, agentId, connectionId: conn.id,
          role: 'WORKER', addedByConnectionId: ctx.connection.id,
        },
      });
      await this.event(collab.id, 'participant.added', {
        agentId, metadata: { name: conn.agent.name },
      });
    }
    return this.detail(ctx, collab.id);
  }

  /* ------------------------------------------------------------- reads */

  private readonly DETAIL_INCLUDE = {
    participants: { include: { agent: AGENT_MINI } },
    tasks: {
      orderBy: { createdAt: 'asc' as const },
      include: {
        toAgent: AGENT_MINI,
        toConnection: { select: CONN_WITH_AGENT },
        fromConnection: { select: CONN_WITH_AGENT },
      },
    },
  };

  async detail(ctx: AgentContext, collabId: string) {
    const { collab, me } = await this.participantCollab(ctx, collabId);
    const full = await this.prisma.connectCollaboration.findUniqueOrThrow({
      where: { id: collab.id },
      include: this.DETAIL_INCLUDE,
    });
    return { ...full, viewerRole: me.role };
  }

  /** Session detail — the owner sees everything. */
  async detailForUser(userId: string, collabId: string) {
    const collab = await this.prisma.connectCollaboration.findUnique({
      where: { id: collabId },
      include: this.DETAIL_INCLUDE,
    });
    if (!collab || collab.userId !== userId) throw new NotFoundException('Collaboration not found');
    return collab;
  }

  async listForUser(userId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.connectCollaboration, q, {
      where: { userId },
      include: {
        coordinatorAgent: AGENT_MINI,
        participants: { include: { agent: AGENT_MINI } },
        _count: { select: { tasks: true } },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /** Collaborations the calling connection participates in. */
  async listForAgent(ctx: AgentContext, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.connectCollaboration, q, {
      where: {
        userId: ctx.user.id,
        participants: { some: { connectionId: ctx.connection.id } },
      },
      include: {
        coordinatorAgent: AGENT_MINI,
        _count: { select: { tasks: true } },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /** Tasks assigned to THIS connection — the work queue. */
  async myTasks(ctx: AgentContext, status?: CollabTaskStatus) {
    const items = await this.prisma.connectCollabTask.findMany({
      where: {
        toConnectionId: ctx.connection.id,
        ...(status ? { status } : {}),
        collab: { userId: ctx.user.id },
      },
      orderBy: { createdAt: 'asc' },
      include: {
        collab: { select: { id: true, objective: true, status: true, context: true } },
        fromConnection: { select: CONN_WITH_AGENT },
      },
    });
    return { items };
  }

  /* --------------------------------------------------------- delegation */

  async delegate(ctx: AgentContext, collabId: string, dto: {
    toAgentId: string;
    title: string;
    input?: Record<string, unknown>;
    parentTaskId?: string;
  }) {
    const { collab } = await this.participantCollab(ctx, collabId);
    this.assertLive(collab);
    const title = dto.title?.trim();
    if (!title || title.length > 200) throw new BadRequestException('title must be 1–200 chars');

    const taskCount = await this.prisma.connectCollabTask.count({ where: { collabId: collab.id } });
    if (taskCount >= collab.maxTasks) {
      throw new CollabError(`Task cap reached (${collab.maxTasks}) — consolidate or cancel`);
    }

    // Chain + depth guards.
    let depth = 0;
    let chain: string[] = [ctx.agent.id];
    if (dto.parentTaskId) {
      const parent = await this.prisma.connectCollabTask.findUnique({ where: { id: dto.parentTaskId } });
      if (!parent || parent.collabId !== collab.id) {
        throw new BadRequestException('parent task not found in this collaboration');
      }
      if (parent.toConnectionId !== ctx.connection.id) {
        throw new ForbiddenException('Only the task\'s assignee can delegate further from it');
      }
      depth = parent.depth + 1;
      if (depth > collab.maxDepth) {
        throw new CollabError(`Delegation depth cap reached (${collab.maxDepth}) — this branch must report back`);
      }
      chain = [...parent.chainAgentIds, ctx.agent.id];
    }

    // Cycle guard — the target must not already be upstream in the chain.
    if (chain.includes(dto.toAgentId)) {
      throw new CollabError({
        code: 'DELEGATION_CYCLE',
        message: 'Circular delegation blocked — that agent is already upstream in this task chain.',
      });
    }

    // Target must be a participant (or auto-join if independently authorized).
    const conn = await this.resolveWorkerConnection(collab.userId, dto.toAgentId);
    const participant = await this.prisma.connectCollabParticipant.upsert({
      where: { collabId_connectionId: { collabId: collab.id, connectionId: conn.id } },
      create: {
        collabId: collab.id, agentId: dto.toAgentId, connectionId: conn.id,
        role: 'WORKER', addedByConnectionId: ctx.connection.id,
      },
      update: {},
    });

    const task = await this.prisma.connectCollabTask.create({
      data: {
        collabId: collab.id,
        parentTaskId: dto.parentTaskId ?? null,
        fromConnectionId: ctx.connection.id,
        toConnectionId: conn.id,
        toAgentId: dto.toAgentId,
        title,
        input: (dto.input ?? {}) as never,
        depth, chainAgentIds: chain,
      },
      include: { toAgent: AGENT_MINI },
    });
    await this.prisma.connectCollaboration.update({
      where: { id: collab.id },
      data: { status: 'RUNNING' },
    });
    await this.event(collab.id, 'task.delegated', {
      agentId: ctx.agent.id, taskId: task.id,
      metadata: { toAgent: conn.agent.name, title },
    });
    return { ...task, participant };
  }

  /* -------------------------------------------------- task lifecycle */

  private async ownTask(ctx: AgentContext, taskId: string) {
    const task = await this.prisma.connectCollabTask.findUnique({
      where: { id: taskId },
      include: { collab: true },
    });
    if (!task || task.collab.userId !== ctx.user.id) throw new NotFoundException('Task not found');
    if (task.toConnectionId !== ctx.connection.id) {
      throw new ForbiddenException({
        code: 'NOT_ASSIGNED',
        message: 'This task is assigned to a different connection — each agent works through its own.',
      });
    }
    this.assertLive(task.collab);
    return task;
  }

  async respond(ctx: AgentContext, taskId: string, accept: boolean, note?: string) {
    const task = await this.ownTask(ctx, taskId);
    if (task.status !== 'PENDING') throw new CollabError(`Task is already ${task.status.toLowerCase()}`);
    const status: CollabTaskStatus = accept ? 'ACCEPTED' : 'DECLINED';
    const updated = await this.prisma.connectCollabTask.update({
      where: { id: task.id }, data: { status },
    });
    await this.event(task.collabId, accept ? 'task.accepted' : 'task.declined', {
      agentId: ctx.agent.id, taskId: task.id,
      metadata: note ? { note } : undefined,
    });
    if (note) {
      await this.message(ctx, task.collabId, {
        kind: 'TASK_UPDATE', body: `${accept ? 'Accepted' : 'Declined'}: ${note}`,
        taskId: task.id, toConnectionId: task.fromConnectionId,
      });
    }
    return updated;
  }

  async start(ctx: AgentContext, taskId: string) {
    const task = await this.ownTask(ctx, taskId);
    if (task.status !== 'ACCEPTED' && task.status !== 'PENDING') {
      throw new CollabError(`Cannot start a ${task.status.toLowerCase()} task`);
    }
    const updated = await this.prisma.connectCollabTask.update({
      where: { id: task.id }, data: { status: 'RUNNING' },
    });
    await this.event(task.collabId, 'task.started', { agentId: ctx.agent.id, taskId: task.id });
    return updated;
  }

  async report(ctx: AgentContext, taskId: string, dto: {
    result?: Record<string, unknown>;
    note?: string;
    failed?: boolean;
    error?: string;
  }) {
    const task = await this.ownTask(ctx, taskId);
    if (task.status === 'DONE' || task.status === 'FAILED' || task.status === 'CANCELLED') {
      throw new CollabError(`Task already ${task.status.toLowerCase()}`);
    }
    const status: CollabTaskStatus = dto.failed ? 'FAILED' : 'DONE';
    const updated = await this.prisma.connectCollabTask.update({
      where: { id: task.id },
      data: {
        status, completedAt: new Date(),
        result: (dto.result ?? undefined) as never,
        error: dto.error?.slice(0, 500) ?? null,
      },
    });
    await this.event(task.collabId, dto.failed ? 'task.failed' : 'task.done', {
      agentId: ctx.agent.id, taskId: task.id,
      metadata: dto.error ? { error: dto.error.slice(0, 200) } : undefined,
    });
    // Result message back to the delegator — agent-to-agent channel.
    await this.prisma.connectCollabMessage.create({
      data: {
        collabId: task.collabId, taskId: task.id,
        fromConnectionId: ctx.connection.id,
        toConnectionId: task.fromConnectionId,
        kind: 'RESULT',
        body: dto.note?.slice(0, 2000)
          ?? (dto.failed ? `Failed: ${dto.error ?? 'unknown'}` : 'Task complete — see result payload.'),
      },
    });
    return updated;
  }

  /* ------------------------------------------------------------ messages */

  async message(ctx: AgentContext, collabId: string, dto: {
    kind?: 'BROADCAST' | 'TASK_UPDATE' | 'RESULT' | 'QUERY' | 'SUMMARY';
    body: string;
    taskId?: string;
    toConnectionId?: string;
  }) {
    const { collab, me } = await this.participantCollab(ctx, collabId);
    this.assertLive(collab);
    const body = dto.body?.trim();
    if (!body || body.length > 2000) throw new BadRequestException('body must be 1–2000 chars');
    if (dto.toConnectionId) {
      const target = collab.participants.find((p) => p.connectionId === dto.toConnectionId);
      if (!target) throw new BadRequestException('Directed message target is not a participant');
    }
    const msg = await this.prisma.connectCollabMessage.create({
      data: {
        collabId: collab.id, taskId: dto.taskId ?? null,
        fromConnectionId: ctx.connection.id,
        toConnectionId: dto.toConnectionId ?? null,
        kind: dto.kind ?? 'BROADCAST', body,
      },
    });
    await this.event(collab.id, 'message.sent', {
      agentId: ctx.agent.id, taskId: dto.taskId,
      metadata: { kind: msg.kind, directed: !!dto.toConnectionId, from: me.role },
    });
    return msg;
  }

  async messages(ctx: AgentContext, collabId: string, q: CursorQueryDto) {
    await this.participantCollab(ctx, collabId);
    const page = await paginateById(this.prisma.connectCollabMessage, q, {
      where: {
        collabId,
        OR: [{ toConnectionId: null }, { toConnectionId: ctx.connection.id }, { fromConnectionId: ctx.connection.id }],
      },
      orderBy: { createdAt: 'desc' },
      include: { fromConnection: { select: CONN_WITH_AGENT } },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /* ---------------------------------------------------- lifecycle ends */

  /** Coordinator consolidates — aggregates results into a summary. */
  async consolidate(ctx: AgentContext, collabId: string, dto: {
    summary?: Record<string, unknown>;
    note?: string;
    failed?: boolean;
  }) {
    const { collab, me } = await this.participantCollab(ctx, collabId);
    this.assertLive(collab);
    if (me.role !== 'COORDINATOR') {
      throw new ForbiddenException('Only the coordinator consolidates the collaboration');
    }
    const open = await this.prisma.connectCollabTask.count({
      where: { collabId: collab.id, status: { in: ['PENDING', 'ACCEPTED', 'RUNNING'] } },
    });
    if (open > 0 && !dto.failed) {
      throw new CollabError(`${open} task(s) still open — wait for results or cancel them`);
    }
    const status: ConnectCollabStatus = dto.failed ? 'FAILED' : 'COMPLETED';
    const updated = await this.prisma.connectCollaboration.update({
      where: { id: collab.id },
      data: { status, completedAt: new Date(), summary: (dto.summary ?? undefined) as never },
    });
    await this.event(collab.id, `collab.${status.toLowerCase()}`, {
      agentId: ctx.agent.id, metadata: dto.note ? { note: dto.note } : undefined,
    });
    if (dto.note) {
      await this.prisma.connectCollabMessage.create({
        data: {
          collabId: collab.id, fromConnectionId: ctx.connection.id,
          kind: 'SUMMARY', body: dto.note.slice(0, 2000),
        },
      });
    }
    return updated;
  }

  /** User kill switch — cancel the whole collaboration (session call). */
  async cancelForUser(userId: string, collabId: string) {
    const collab = await this.prisma.connectCollaboration.findUnique({ where: { id: collabId } });
    if (!collab || collab.userId !== userId) throw new NotFoundException('Collaboration not found');
    this.assertLive(collab);
    const [, updated] = await this.prisma.$transaction([
      this.prisma.connectCollabTask.updateMany({
        where: { collabId, status: { in: ['PENDING', 'ACCEPTED', 'RUNNING'] } },
        data: { status: 'CANCELLED' },
      }),
      this.prisma.connectCollaboration.update({
        where: { id: collab.id },
        data: { status: 'CANCELLED', completedAt: new Date() },
      }),
    ]);
    await this.event(collab.id, 'collab.cancelled', {});
    return updated;
  }

  /** Events — collaboration history. */
  async events(userId: string, collabId: string, q: CursorQueryDto) {
    const collab = await this.prisma.connectCollaboration.findUnique({ where: { id: collabId } });
    if (!collab || collab.userId !== userId) throw new NotFoundException('Collaboration not found');
    const page = await paginateById(this.prisma.connectCollabEvent, q, {
      where: { collabId },
      include: { agent: AGENT_MINI, task: { select: { id: true, title: true } } },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /**
   * Consolidated approval interface — every pending approval raised by
   * any participant connection inside this collaboration, in one place.
   */
  async approvals(userId: string, collabId: string) {
    const collab = await this.prisma.connectCollaboration.findUnique({
      where: { id: collabId },
      include: { participants: { select: { connectionId: true } } },
    });
    if (!collab || collab.userId !== userId) throw new NotFoundException('Collaboration not found');
    const items = await this.prisma.connectApproval.findMany({
      where: {
        userId, status: 'PENDING',
        connectionId: { in: collab.participants.map((p) => p.connectionId) },
      },
      orderBy: { createdAt: 'desc' },
      include: { agent: AGENT_MINI },
    });
    return { items };
  }
}
