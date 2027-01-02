import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AgentContext } from './credentials.service';
import { CONNECT_ACTIONS } from './actions.registry';
import { scopeDef } from './scope-registry';

const DEFAULT_TTL_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Human approval workflow — an agent requests, the user decides.
 * Approval rows are immutable once decided; expiry is lazy (checked at
 * decide-time) plus the sweep for feed honesty.
 */
@Injectable()
export class ConnectApprovalsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Agent-side: raise an approval for an action. */
  async request(ctx: AgentContext, input: {
    action: string; payload: Prisma.InputJsonValue; reason?: string; ttlMs?: number;
  }) {
    const ttl = Math.min(input.ttlMs ?? DEFAULT_TTL_MS, 24 * 60 * 60 * 1000);
    const approval = await this.prisma.connectApproval.create({
      data: {
        userId: ctx.user.id,
        agentId: ctx.agent.id,
        connectionId: ctx.connection.id,
        requestedAction: input.action,
        actionPayload: input.payload,
        reason: input.reason?.trim() ?? null,
        expiresAt: new Date(Date.now() + ttl),
      },
    });
    return approval;
  }

  /** User-side: pending + recent decisions — each row enriched with the
   *  action catalog's category/scope/risk-tier/resourceType so the
   *  dashboard can label the target and gate high-risk approvals. */
  async listMine(userId: string, status?: string) {
    const rows = await this.prisma.connectApproval.findMany({
      where: { userId, ...(status ? { status: status as never } : {}) },
      include: { agent: { select: { clientId: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((r) => {
      const def = CONNECT_ACTIONS[r.requestedAction];
      const scope = def ? scopeDef(def.scope) : undefined;
      return {
        ...r,
        actionMeta: def ? {
          category: def.category,
          description: def.description,
          scope: def.scope,
          tier: scope?.tier ?? 'AUTO',
          resourceType: def.resourceType ?? null,
        } : null,
      };
    });
  }

  /**
   * Decide — the user alone. PENDING + unexpired only; expired rows
   * flip to EXPIRED instead of being decidable.
   */
  async decide(user: User, approvalId: string, approve: boolean) {
    const approval = await this.prisma.connectApproval.findUnique({ where: { id: approvalId } });
    if (!approval || approval.userId !== user.id) throw new NotFoundException('Approval not found');
    if (approval.status !== 'PENDING') {
      throw new BadRequestException(`Approval is already ${approval.status.toLowerCase()}`);
    }
    const now = new Date();
    if (approval.expiresAt <= now) {
      await this.prisma.connectApproval.update({
        where: { id: approvalId },
        data: { status: 'EXPIRED' },
      });
      throw new BadRequestException('Approval has expired');
    }
    const updated = await this.prisma.connectApproval.update({
      where: { id: approvalId },
      data: {
        status: approve ? 'APPROVED' : 'REJECTED',
        decidedById: user.id,
        approvedAt: approve ? now : null,
        rejectedAt: approve ? null : now,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: user.id,
        action: approve ? 'connect.approval.approved' : 'connect.approval.rejected',
        targetType: 'connect_approval',
        targetId: approvalId,
        metadata: { requestedAction: approval.requestedAction, agentId: approval.agentId },
      },
    });
    return updated;
  }

  /** Agent-side: check the decision on a request it raised. */
  async getForAgent(ctx: AgentContext, approvalId: string) {
    const approval = await this.prisma.connectApproval.findUnique({ where: { id: approvalId } });
    if (!approval || approval.agentId !== ctx.agent.id) {
      throw new NotFoundException('Approval not found');
    }
    return approval;
  }

  /** Sweep — flip stale PENDING rows to EXPIRED. */
  async sweepExpired(now = new Date()) {
    return this.prisma.connectApproval.updateMany({
      where: { status: 'PENDING', expiresAt: { lt: now } },
      data: { status: 'EXPIRED' },
    });
  }
}
