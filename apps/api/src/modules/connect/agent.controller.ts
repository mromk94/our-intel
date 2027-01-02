import {
  Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/auth/public.decorator';
import { CredentialsService, AgentContext } from './credentials.service';
import { ConnectionsService } from './connections.service';
import { ConnectApprovalsService } from './approvals.service';
import { ConnectTasksService } from './tasks.service';
import { WebhooksService, WebhookFilters } from './webhooks.service';
import { AgentTokenGuard, Agent, RequireAgentScope } from './agent-token.guard';
import { AgentUsageInterceptor } from './usage.interceptor';
import { ConnectActionsService } from './actions.service';
import { ApprovalRequestDto, CreateTaskDto, ExecuteActionDto, RefreshCredentialDto } from './connect.dto';

/**
 * The agent plane — every route requires `Bearer oi_at_…`.
 * `@Public()` opts out of the session guard; AgentTokenGuard owns auth
 * and resolves the full authority context (agent + grant + real user).
 */
@ApiTags('connect-agent')
@Public()
@UseGuards(AgentTokenGuard)
@UseInterceptors(AgentUsageInterceptor)
@Controller({ path: 'agent', version: '1' })
export class ConnectAgentController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly connections: ConnectionsService,
    private readonly approvals: ConnectApprovalsService,
    private readonly tasks: ConnectTasksService,
    private readonly actions: ConnectActionsService,
    private readonly webhooks: WebhooksService,
  ) {}

  @Get('me')
  @ApiOperation({ summary: 'Resolve the agent identity, live grant and delegating user' })
  me(@Agent() ctx: AgentContext) {
    return {
      agent: {
        id: ctx.agent.id, clientId: ctx.agent.clientId, name: ctx.agent.name,
        provider: ctx.agent.provider, agentType: ctx.agent.agentType,
      },
      user: { id: ctx.user.id, handle: ctx.user.handle },
      connection: {
        id: ctx.connection.id, status: ctx.connection.status,
        permissionProfile: ctx.connection.permissionProfile,
        authorizedScopes: ctx.connection.authorizedScopes,
        connectedAt: ctx.connection.connectedAt,
        expiresAt: ctx.connection.expiresAt,
      },
    };
  }

  @Get('permissions')
  permissions(@Agent() ctx: AgentContext) {
    return ctx.connection.permissions.map((p) => ({
      key: p.permissionKey, level: p.permissionLevel,
      approvalRequired: p.approvalRequired, enabled: p.enabled,
    }));
  }

  @Get('activity')
  activity(@Agent() ctx: AgentContext) {
    return this.connections.activityForConnection(ctx.connection.id, 25);
  }

  @Post('approvals')
  @ApiOperation({ summary: 'Request human approval for an action' })
  requestApproval(@Agent() ctx: AgentContext, @Body() dto: ApprovalRequestDto) {
    return this.approvals.request(ctx, { action: dto.action, payload: dto.payload as never, reason: dto.reason });
  }

  @Get('approvals/:id')
  approvalStatus(@Agent() ctx: AgentContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.approvals.getForAgent(ctx, id);
  }

  @Post('tasks')
  @RequireAgentScope('tasks:manage')
  createTask(@Agent() ctx: AgentContext, @Body() dto: CreateTaskDto) {
    return this.tasks.create(ctx, {
      taskType: dto.taskType,
      payload: dto.payload as never,
      scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
    });
  }

  @Get('tasks')
  listTasks(@Agent() ctx: AgentContext, @Query('status') status?: string) {
    return this.tasks.listForAgent(ctx, status);
  }

  /* --------------------- Central action engine --------------------- */

  @Get('actions')
  @ApiOperation({ summary: 'The action catalog, personalized to this connection\'s grants' })
  actionCatalog(@Agent() ctx: AgentContext) {
    return this.actions.catalog(ctx);
  }

  @Post('actions')
  @ApiOperation({ summary: 'Execute a catalog action through the central engine' })
  executeAction(@Agent() ctx: AgentContext, @Body() dto: ExecuteActionDto) {
    return this.actions.execute(ctx, dto);
  }

  @Get('actions/:id')
  @ApiOperation({ summary: 'Retrieve a stored execution (this connection only)' })
  getExecution(@Agent() ctx: AgentContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.actions.getExecution(ctx, id);
  }

  /* --------------------- Webhook subscriptions --------------------- */

  @Get('webhooks')
  @RequireAgentScope('webhooks:read')
  listWebhooks(@Agent() ctx: AgentContext) {
    return this.webhooks.listForAgent(ctx);
  }

  @Post('webhooks')
  @RequireAgentScope('webhooks:manage')
  @ApiOperation({ summary: 'Register a push endpoint — the signing secret is returned once' })
  registerWebhook(@Agent() ctx: AgentContext, @Body() dto: {
    endpointUrl: string; events: string[]; filters?: WebhookFilters; precise?: boolean;
  }) {
    return this.webhooks.registerForAgent(ctx, dto);
  }

  @Patch('webhooks/:id')
  @RequireAgentScope('webhooks:manage')
  updateWebhook(@Agent() ctx: AgentContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: {
    endpointUrl?: string; events?: string[]; filters?: WebhookFilters; precise?: boolean; status?: string;
  }) {
    return this.webhooks.updateForAgent(ctx, id, dto);
  }

  @Delete('webhooks/:id')
  @RequireAgentScope('webhooks:manage')
  deleteWebhook(@Agent() ctx: AgentContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.removeForAgent(ctx, id);
  }

  @Get('webhooks/:id/deliveries')
  @RequireAgentScope('webhooks:read')
  webhookDeliveries(
    @Agent() ctx: AgentContext, @Param('id', ParseUUIDPipe) id: string,
    @Query('limit') limit?: string,
  ) {
    return this.webhooks.historyForAgent(ctx, id, limit ? parseInt(limit, 10) : undefined);
  }

  @Post('webhooks/:id/test')
  @RequireAgentScope('webhooks:manage')
  testWebhook(@Agent() ctx: AgentContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.testForAgent(ctx, id);
  }
}

/**
 * Credential self-service — the refresh grant authenticates by the
 * refresh token alone, so it must sit OUTSIDE the access-token guard
 * (an expired access token is exactly when refresh is needed).
 */
@ApiTags('connect-agent')
@Public()
@Controller({ path: 'agent', version: '1' })
export class ConnectAgentAuthController {
  constructor(private readonly credentials: CredentialsService) {}

  @Post('credentials/refresh')
  @ApiOperation({ summary: 'Rotate the credential pair — refresh-token reuse revokes the family' })
  refresh(@Body() dto: RefreshCredentialDto) {
    return this.credentials.rotate(dto.refreshToken);
  }
}
