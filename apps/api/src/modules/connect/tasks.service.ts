import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AgentContext } from './credentials.service';
import { ConnectionsService } from './connections.service';

const TASK_TYPES = new Set([
  'monitor.area', 'monitor.topic', 'draft.report', 'summarize.feed',
  'watch.incident', 'digest.daily', 'custom',
]);

/**
 * Delegated task scaffolding — the durable record an orchestrator
 * claims. Task rows are created by the agent (under its grant) or the
 * user, are owned by the user, and carry status lifecycle bookkeeping.
 * Execution wiring (queue/worker) lands with the orchestration prompt.
 */
@Injectable()
export class ConnectTasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: ConnectionsService,
  ) {}

  async create(ctx: AgentContext, input: {
    taskType: string; payload: Prisma.InputJsonValue; scheduledAt?: Date;
  }, requiredScope = 'tasks:manage') {
    if (!TASK_TYPES.has(input.taskType)) {
      throw new BadRequestException(`Unknown task type: ${input.taskType}`);
    }
    const scoped = await this.connections.checkScope(ctx.connection.id, requiredScope);
    if (!scoped) throw new BadRequestException(`Connection lacks the ${requiredScope} scope`);
    const task = await this.prisma.connectTask.create({
      data: {
        userId: ctx.user.id,
        agentId: ctx.agent.id,
        connectionId: ctx.connection.id,
        taskType: input.taskType,
        taskPayload: input.payload,
        scheduledAt: input.scheduledAt ?? new Date(),
      },
    });
    await this.connections.recordActivity({
      userId: ctx.user.id, agentId: ctx.agent.id, connectionId: ctx.connection.id,
      action: `task.create.${input.taskType}`, resourceType: 'connect_task', resourceId: task.id,
      executionStatus: 'SUCCEEDED',
    });
    return task;
  }

  /** User-side listing across all their agents. */
  listMine(userId: string, status?: string) {
    return this.prisma.connectTask.findMany({
      where: { userId, ...(status ? { status: status as never } : {}) },
      include: { agent: { select: { clientId: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  /** Agent-side listing — its own tasks on this connection. */
  listForAgent(ctx: AgentContext, status?: string) {
    return this.prisma.connectTask.findMany({
      where: { agentId: ctx.agent.id, connectionId: ctx.connection.id, ...(status ? { status: status as never } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  /** Owner cancel — QUEUED tasks only. */
  async cancel(user: User, taskId: string) {
    const task = await this.prisma.connectTask.findUnique({ where: { id: taskId } });
    if (!task || task.userId !== user.id) throw new NotFoundException('Task not found');
    if (task.status !== 'QUEUED') {
      throw new BadRequestException(`Only queued tasks can be cancelled (status: ${task.status.toLowerCase()})`);
    }
    return this.prisma.connectTask.update({
      where: { id: taskId },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });
  }
}
