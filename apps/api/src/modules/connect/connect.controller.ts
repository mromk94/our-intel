import {
  BadRequestException, Body, Controller, DefaultValuePipe, Delete, Get,
  Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ConnectAgentsService } from './agents.service';
import { ConnectionsService } from './connections.service';
import { CredentialsService } from './credentials.service';
import { ConnectApprovalsService } from './approvals.service';
import { ConnectTasksService } from './tasks.service';
import {
  AgentStatusDto, ApprovalDecisionDto, ConnectAgentToUserDto,
  CreateAgentDto, UpdateAgentDto, UpdatePermissionsDto,
} from './connect.dto';
import { CONNECT_SCOPES } from './scope-registry';

/**
 * The user-facing CONNECT surface — agent registry, connections,
 * permissions, approvals, activity. Session-authed; agents can never
 * reach these routes (their tokens aren't sessions).
 */
@ApiTags('connect')
@Controller({ path: 'connect', version: '1' })
export class ConnectController {
  constructor(
    private readonly agents: ConnectAgentsService,
    private readonly connections: ConnectionsService,
    private readonly credentials: CredentialsService,
    private readonly approvals: ConnectApprovalsService,
    private readonly tasks: ConnectTasksService,
  ) {}

  // ---- agent registry --------------------------------------------------

  @Post('agents')
  @ApiOperation({ summary: 'Register an external agent identity' })
  createAgent(@CurrentUser() user: User, @Body() dto: CreateAgentDto) {
    return this.agents.create(user, dto);
  }

  @Get('agents/mine')
  mine(@CurrentUser() user: User) {
    return this.agents.mine(user.id);
  }

  @Get('agents/directory')
  @ApiOperation({ summary: 'Connectable agent directory (active only)' })
  directory() {
    return this.agents.directory();
  }

  @Get('agents/:id')
  getAgent(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.get(id);
  }

  @Patch('agents/:id')
  updateAgent(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAgentDto) {
    return this.agents.update(user, id, dto);
  }

  @Post('agents/:id/status')
  @ApiOperation({ summary: 'Suspend/reactivate/revoke an agent (developer or trust staff)' })
  setAgentStatus(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AgentStatusDto,
  ) {
    return this.agents.setStatus(user, id, dto.status, dto.reason);
  }

  // ---- permission catalogue ---------------------------------------------

  @Get('scopes')
  @ApiOperation({ summary: 'The delegated-permission registry' })
  scopes() {
    return Object.entries(CONNECT_SCOPES).map(([key, def]) => ({ key, ...def }));
  }

  // ---- connections -------------------------------------------------------

  @Post('connections')
  @ApiOperation({ summary: 'Connect an agent — grants scopes + issues the first credential pair' })
  connect(@CurrentUser() user: User, @Body() dto: ConnectAgentToUserDto) {
    return this.connections.connect(user, dto);
  }

  @Get('connections')
  myConnections(@CurrentUser() user: User) {
    return this.connections.listMine(user.id);
  }

  @Get('connections/:id')
  connection(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.connections.getOwned(user, id);
  }

  @Put('connections/:id/permissions')
  @ApiOperation({ summary: 'Replace the permission set — owner only' })
  updatePermissions(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePermissionsDto,
  ) {
    return this.connections.updatePermissions(user, id, dto.permissions);
  }

  @Post('connections/:id/revoke')
  revokeConnection(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.connections.revoke(user, id);
  }

  @Post('connections/:id/resume')
  resumeConnection(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.agents.resumeConnection(user, id);
  }

  @Post('connections/:id/credentials/rotate')
  @ApiOperation({ summary: 'Rotate the credential pair — the old family dies' })
  async rotateCredentials(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    await this.connections.getOwned(user, id); // ownership check
    await this.credentials.revokeFamily(id);
    const pair = await this.credentials.issuePair(id);
    await this.connections.recordActivity({
      userId: user.id, agentId: (await this.connections.getOwned(user, id)).agentId,
      connectionId: id, action: 'credentials.rotated', executionStatus: 'SUCCEEDED',
    });
    return pair;
  }

  // ---- approvals ----------------------------------------------------------

  @Get('approvals')
  myApprovals(@CurrentUser() user: User, @Query('status') status?: string) {
    return this.approvals.listMine(user.id, status);
  }

  @Post('approvals/:id/decide')
  decideApproval(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApprovalDecisionDto,
  ) {
    return this.approvals.decide(user, id, dto.approve);
  }

  // ---- activity + tasks ----------------------------------------------------

  @Get('activity')
  activity(
    @CurrentUser() user: User,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
  ) {
    if (limit < 1 || limit > 200) throw new BadRequestException('limit must be 1..200');
    return this.connections.activityFeed(user.id, limit);
  }

  @Get('tasks')
  myTasks(@CurrentUser() user: User, @Query('status') status?: string) {
    return this.tasks.listMine(user.id, status);
  }

  @Delete('tasks/:id')
  cancelTask(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.tasks.cancel(user, id);
  }
}
