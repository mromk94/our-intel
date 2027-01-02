import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { ConnectAgentStatus, ConnectAgentType, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PLATFORM, TRUST_SAFETY } from '../../common/auth/staff-roles';
import { AGENT_CLIENT_PREFIX } from './scope-registry';

/**
 * Agent identity registry — who the agent IS (its own identity, never
 * the user's). Developer users register agents; suspension is the
 * compromise response — it cascades to every connection and credential
 * without destroying the records.
 */
@Injectable()
export class ConnectAgentsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(developer: User, input: {
    name: string; description?: string; provider?: string; agentType?: ConnectAgentType;
  }) {
    const agent = await this.prisma.connectAgent.create({
      data: {
        name: input.name.trim(),
        description: input.description?.trim() ?? null,
        provider: input.provider?.trim() ?? 'custom',
        agentType: input.agentType ?? 'ASSISTANT',
        clientId: `${AGENT_CLIENT_PREFIX}${randomBytes(8).toString('hex')}`,
        developerId: developer.id,
      },
    });
    await this.audit(developer.id, 'connect.agent.created', agent.id, {
      name: agent.name, provider: agent.provider, agentType: agent.agentType,
    });
    return agent;
  }

  /** Developer-managed agents. */
  mine(developerId: string) {
    return this.prisma.connectAgent.findMany({
      where: { developerId },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { connections: true } } },
    });
  }

  /** The connectable directory — active agents only, lean fields. */
  directory() {
    return this.prisma.connectAgent.findMany({
      where: { status: 'ACTIVE' },
      select: {
        id: true, clientId: true, name: true, description: true,
        provider: true, agentType: true, createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async get(id: string) {
    // Explicit select — the row carries clientSecretHash, which must
    // never leave this service.
    const agent = await this.prisma.connectAgent.findUnique({
      where: { id },
      select: {
        id: true, clientId: true, name: true, description: true,
        provider: true, agentType: true, status: true,
        developerId: true, applicationId: true, redirectUris: true,
        statusReason: true, statusById: true, suspendedAt: true, revokedAt: true,
        createdAt: true, updatedAt: true,
        _count: { select: { connections: true } },
      },
    });
    if (!agent) throw new NotFoundException('Agent not found');
    return agent;
  }

  /** Attribution-facing identity — what a user sees when content is
   *  stamped "posted by this agent". Public-safe fields only. */
  async identity(id: string) {
    const agent = await this.prisma.connectAgent.findUnique({
      where: { id },
      select: {
        id: true, clientId: true, name: true, description: true,
        provider: true, agentType: true, status: true, createdAt: true,
        application: { select: { id: true, name: true } },
        _count: { select: { connections: true } },
      },
    });
    if (!agent) throw new NotFoundException('Agent not found');
    return agent;
  }

  async update(developer: User, id: string, input: { name?: string; description?: string }) {
    const agent = await this.get(id);
    if (agent.developerId !== developer.id) {
      throw new ForbiddenException('Only the registering developer can edit this agent');
    }
    const updated = await this.prisma.connectAgent.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() } : {}),
      },
    });
    await this.audit(developer.id, 'connect.agent.updated', id, {
      previous: { name: agent.name, description: agent.description },
      next: { name: updated.name, description: updated.description },
    });
    return updated;
  }

  /**
   * Suspend a compromised agent — every live connection is suspended
   * and its credential family revoked. Nothing is deleted; the user can
   * resume their connection once the agent is reactivated.
   */
  async setStatus(actor: User, agentId: string, status: ConnectAgentStatus, reason?: string) {
    const agent = await this.get(agentId);
    const isStaff = [...TRUST_SAFETY, ...PLATFORM].includes(actor.role);
    const isDeveloper = agent.developerId === actor.id;
    if (!isStaff && !isDeveloper) {
      throw new ForbiddenException('Only the developer or trust & safety can change agent status');
    }
    if (agent.status === 'REVOKED' && status !== 'REVOKED') {
      throw new BadRequestException('A revoked agent cannot be reactivated');
    }
    if (agent.status === status) {
      throw new BadRequestException(`Agent is already ${status.toLowerCase()}`);
    }
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const a = await tx.connectAgent.update({
        where: { id: agentId },
        data: {
          status,
          statusReason: reason?.trim() ?? null,
          statusById: actor.id,
          suspendedAt: status === 'SUSPENDED' ? now : agent.suspendedAt,
          revokedAt: status === 'REVOKED' ? now : agent.revokedAt,
        },
      });
      if (status === 'SUSPENDED' || status === 'REVOKED') {
        const next = status === 'SUSPENDED' ? 'SUSPENDED' : 'REVOKED';
        const conns = await tx.connectConnection.findMany({
          where: { agentId, status: { in: ['PENDING', 'ACTIVE'] } },
          select: { id: true },
        });
        await tx.connectConnection.updateMany({
          where: { id: { in: conns.map((c) => c.id) } },
          data: { status: next, revokedAt: next === 'REVOKED' ? now : null },
        });
        await tx.connectCredential.updateMany({
          where: { connectionId: { in: conns.map((c) => c.id) }, revokedAt: null },
          data: { revokedAt: now },
        });
      }
      return a;
    });
    await this.audit(actor.id, `connect.agent.${status.toLowerCase()}`, agentId, {
      previousStatus: agent.status, nextStatus: status, reason: reason?.trim() ?? null,
    });
    return updated;
  }

  /** User-initiated resume of a suspended connection — requires the agent itself be live. */
  async resumeConnection(user: User, connectionId: string) {
    const conn = await this.prisma.connectConnection.findUnique({
      where: { id: connectionId },
      include: { agent: true },
    });
    if (!conn || conn.userId !== user.id) throw new NotFoundException('Connection not found');
    if (conn.status !== 'SUSPENDED') {
      throw new BadRequestException('Only a suspended connection can be resumed');
    }
    if (conn.agent.status !== 'ACTIVE') {
      throw new BadRequestException('The agent itself is not active');
    }
    const now = new Date();
    const updated = await this.prisma.connectConnection.update({
      where: { id: connectionId },
      data: {
        status: conn.expiresAt && conn.expiresAt <= now ? 'EXPIRED' : 'ACTIVE',
        revokedAt: conn.expiresAt && conn.expiresAt <= now ? now : null,
      },
    });
    await this.audit(user.id, 'connect.connection.resumed', connectionId, {
      agentId: conn.agentId, resultingStatus: updated.status,
    });
    if (updated.status === 'ACTIVE') {
      await this.prisma.outboxEvent.create({
        data: {
          aggregateType: 'CONNECT_CONNECTION', aggregateId: connectionId,
          eventType: 'connect.agent.connected',
          payload: {
            userId: user.id, agentId: conn.agentId, agentClientId: conn.agent.clientId,
            agentName: conn.agent.name, provider: conn.agent.provider, via: 'resumed',
          },
        },
      });
    }
    return updated;
  }

  private audit(actorId: string, action: string, targetId: string, metadata: Record<string, unknown>) {
    return this.prisma.auditLog.create({
      data: { actorId, action, targetType: 'connect_agent', targetId, metadata: metadata as never },
    });
  }
}
