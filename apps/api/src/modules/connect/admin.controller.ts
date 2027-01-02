import {
  Body, Controller, DefaultValuePipe, Get, Param, ParseIntPipe,
  ParseUUIDPipe, Post, Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { STAFF_READ, TRUST_SAFETY, PLATFORM } from '../../common/auth/staff-roles';
import { ConnectAgentsService } from './agents.service';
import { DeveloperService } from './developer.service';
import { AgentStatusDto, ApplicationStatusDto } from './connect.dto';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * CONNECT oversight — the admin-console read surface plus the
 * compromise-response writes (suspend/revoke are trust-tier).
 */
@ApiTags('connect-admin')
@Controller({ path: 'admin/connect', version: '1' })
export class ConnectAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly agents: ConnectAgentsService,
    private readonly developer: DeveloperService,
  ) {}

  @Get('agents')
  @Roles(...STAFF_READ)
  listAgents(@Query('status') status?: string) {
    return this.prisma.connectAgent.findMany({
      where: status ? { status: status as never } : undefined,
      include: {
        developer: { select: { id: true, handle: true } },
        _count: { select: { connections: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  @Post('agents/:id/status')
  @Roles(...TRUST_SAFETY, ...PLATFORM)
  @ApiOperation({ summary: 'Suspend/revoke/reactivate an agent — trust-tier' })
  setStatus(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AgentStatusDto,
  ) {
    return this.agents.setStatus(user, id, dto.status, dto.reason);
  }

  @Get('connections')
  @Roles(...STAFF_READ)
  connections(@Query('status') status?: string) {
    return this.prisma.connectConnection.findMany({
      where: status ? { status: status as never } : undefined,
      include: {
        user: { select: { id: true, handle: true } },
        agent: { select: { id: true, clientId: true, name: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  @Get('activity')
  @Roles(...STAFF_READ)
  activity(
    @Query('agentId') agentId?: string,
    @Query('userId') userId?: string,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit?: number,
  ) {
    return this.prisma.connectActivity.findMany({
      where: {
        ...(agentId ? { agentId } : {}),
        ...(userId ? { userId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit ?? 50, 200),
    });
  }

  // ---- developer portal oversight (CONNECT-13) ----------------------------

  @Get('developers')
  @Roles(...STAFF_READ)
  developers() {
    return this.prisma.connectDeveloper.findMany({
      include: {
        user: { select: { id: true, handle: true } },
        verifiedBy: { select: { id: true, handle: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  @Post('developers/:userId/verify')
  @Roles(...TRUST_SAFETY, ...PLATFORM)
  @ApiOperation({ summary: 'Verify a developer — unlocks PRODUCTION apps' })
  verifyDeveloper(
    @CurrentUser() user: User,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.developer.verifyDeveloper(user, userId);
  }

  @Get('applications')
  @Roles(...STAFF_READ)
  applications(@Query('status') status?: string) {
    return this.prisma.connectApplication.findMany({
      where: status ? { status } : undefined,
      include: {
        developer: { select: { id: true, handle: true } },
        _count: { select: { agents: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  @Post('applications/:id/status')
  @Roles(...TRUST_SAFETY, ...PLATFORM)
  @ApiOperation({ summary: 'Suspend/reactivate an application — cascades to agents' })
  setAppStatus(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplicationStatusDto,
  ) {
    return this.developer.setAppStatus(user, id, dto.status, dto.reason);
  }

  // ---- operational metrics (production audit) -------------------------

  /**
   * Ops snapshot — queue depth, delivery health, execution rates, auth
   * anomalies. Staff-read; aggregates only, no user rows. Feeds
   * dashboards/alerts (poll or scrape); thresholds live in the runbook.
   */
  @Get('ops/metrics')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'CONNECT ops snapshot — queues, deliveries, executions, anomalies' })
  async opsMetrics() {
    const hour = new Date(Date.now() - 3600_000);
    const day = new Date(Date.now() - 86_400_000);
    const [
      outboxPending, outboxDead, outboxFailed24h,
      deliveriesByStatus, webhooksByStatus, webhooksDisabled,
      executionsByStatus, authAnomalies, approvalsPending,
      connectionsByStatus, agentsByStatus,
    ] = await Promise.all([
      this.prisma.outboxEvent.count({ where: { processedAt: null } }),
      this.prisma.outboxEvent.count({ where: { attempts: { gte: 8 } } }),
      this.prisma.outboxEvent.count({ where: { lastError: { not: null }, occurredAt: { gte: day } } }),
      this.prisma.connectWebhookDelivery.groupBy({ by: ['status'], _count: true }),
      this.prisma.connectWebhook.groupBy({ by: ['status'], _count: true }),
      this.prisma.connectWebhook.count({ where: { status: 'DISABLED' } }),
      this.prisma.connectActivity.groupBy({ by: ['executionStatus'], where: { createdAt: { gte: hour } }, _count: true }),
      this.prisma.auditLog.count({ where: { action: { startsWith: 'connect.auth.' }, createdAt: { gte: day } } }),
      this.prisma.connectApproval.count({ where: { status: 'PENDING' } }),
      this.prisma.connectConnection.groupBy({ by: ['status'], _count: true }),
      this.prisma.connectAgent.groupBy({ by: ['status'], _count: true }),
    ]);
    const tally = (rows: { status?: string; executionStatus?: string; _count: number }[], key: 'status' | 'executionStatus') =>
      Object.fromEntries(rows.map((r) => [r[key] ?? 'UNKNOWN', r._count]));
    return {
      at: new Date().toISOString(),
      queue: { outboxPending, outboxDead, outboxFailed24h },
      webhooks: {
        byStatus: tally(webhooksByStatus as never, 'status'),
        circuitBroken: webhooksDisabled,
        deliveries: tally(deliveriesByStatus as never, 'status'),
      },
      executions1h: tally(executionsByStatus as never, 'executionStatus'),
      authAnomalies24h: authAnomalies,
      approvalsPending,
      connections: tally(connectionsByStatus as never, 'status'),
      agents: tally(agentsByStatus as never, 'status'),
    };
  }
}
