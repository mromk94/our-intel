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
import { RoutinesService, type Recurrence, type RoutineNotify } from './routines.service';
import { WebhooksService, type WebhookFilters } from './webhooks.service';
import { ConnectOAuthService } from './oauth.service';
import { CollaborationsService } from './collaborations.service';
import { CursorQueryDto } from '../../common/pagination/cursor';
import {
  AgentStatusDto, ApplyPresetDto, ApprovalDecisionDto, AuthorizeDecideDto,
  AuthorizeQueryDto, ConnectAgentToUserDto, CreateAgentDto, DeviceDecideDto,
  DeviceLookupDto, RedirectUrisDto, UpdateAgentDto, UpdatePermissionsDto,
} from './connect.dto';
import { CONNECT_PRESETS, CONNECT_SCOPES, presetScopes, scopeDef } from './scope-registry';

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
    private readonly routines: RoutinesService,
    private readonly webhooks: WebhooksService,
    private readonly oauth: ConnectOAuthService,
    private readonly collaborations: CollaborationsService,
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

  @Get('agents/:id/identity')
  @ApiOperation({
    summary: 'Public agent identity',
    description: 'Attribution-facing identity card for an agent — shown where content carries agent provenance. Public-safe fields only; no credentials, no user data.',
  })
  agentIdentity(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.identity(id);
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

  @Post('agents/:id/secret')
  @ApiOperation({ summary: 'Mint a client secret — plaintext returned once (developer only)' })
  mintSecret(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.oauth.mintClientSecret(user, id);
  }

  @Delete('agents/:id/secret')
  revokeSecret(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.oauth.revokeClientSecret(user, id);
  }

  @Put('agents/:id/redirect-uris')
  @ApiOperation({ summary: 'Set the OAuth redirect allowlist (developer only)' })
  setRedirectUris(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RedirectUrisDto,
  ) {
    return this.oauth.setRedirectUris(user, id, dto.uris);
  }

  // ---- OAuth consent (session-authed — the web consent screen calls these)

  @Get('oauth/authorize-info')
  @ApiOperation({ summary: 'Consent preview — validates the request, returns agent + scopes' })
  authorizeInfo(@CurrentUser() user: User, @Query() q: AuthorizeQueryDto) {
    return this.oauth.authorizeInfo(user, {
      clientId: q.client_id,
      redirectUri: q.redirect_uri,
      scopes: q.scopes,
      codeChallenge: q.code_challenge,
      codeChallengeMethod: q.code_challenge_method,
    });
  }

  @Post('oauth/decide')
  @ApiOperation({ summary: 'Consent decision — approve mints the grant + single-use code' })
  authorizeDecide(@CurrentUser() user: User, @Body() dto: AuthorizeDecideDto) {
    return this.oauth.authorizeDecide(user, {
      clientId: dto.client_id,
      redirectUri: dto.redirect_uri,
      scopes: dto.scopes,
      codeChallenge: dto.code_challenge!,
      codeChallengeMethod: dto.code_challenge_method,
      state: dto.state,
      approve: dto.approve,
    });
  }

  // ---- device authorization (user side)

  @Post('device/lookup')
  @ApiOperation({ summary: 'Preview a device user_code — binds the reviewing account' })
  deviceLookup(@CurrentUser() user: User, @Body() dto: DeviceLookupDto) {
    return this.oauth.deviceLookup(user, dto.userCode);
  }

  @Post('device/decide')
  deviceDecide(@CurrentUser() user: User, @Body() dto: DeviceDecideDto) {
    return this.oauth.deviceDecide(user, dto.userCode, dto.approve);
  }

  // ---- permission catalogue ---------------------------------------------

  @Get('scopes')
  @ApiOperation({ summary: 'The delegated-permission registry (canonical keys, risk tiers)' })
  scopes() {
    return Object.entries(CONNECT_SCOPES).map(([key, d]) => ({ key, ...d }));
  }

  @Get('profiles')
  @ApiOperation({ summary: 'The five permission presets, resolved to scope detail' })
  profiles() {
    return CONNECT_PRESETS.map((p) => ({
      key: p.key,
      name: p.name,
      description: p.description,
      extends: p.extends ?? null,
      custom: p.custom ?? false,
      scopes: presetScopes(p.key).map((key) => ({ key, ...scopeDef(key)! })),
    }));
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

  @Post('connections/:id/preset')
  @ApiOperation({ summary: 'Apply a permission preset — grant-only, never lowers floors' })
  applyPreset(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplyPresetDto,
  ) {
    return this.connections.applyPreset(user, id, dto.preset);
  }

  @Post('connections/:id/revalidate')
  @ApiOperation({ summary: 'Recompute the scope cache from permission rows; repairs drift' })
  revalidate(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.connections.revalidate(user, id);
  }

  @Post('connections/:id/suspend')
  @ApiOperation({ summary: 'Suspend a connection — grant survives, every scope check fails' })
  suspendConnection(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.connections.suspend(user, id);
  }

  @Post('connections/revoke-all')
  @ApiOperation({ summary: 'Disconnect every agent — revokes each live grant + credential family' })
  revokeAllConnections(@CurrentUser() user: User) {
    return this.connections.revokeAll(user);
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
    const conn = await this.connections.getOwned(user, id); // ownership check
    await this.credentials.revokeFamily(id);
    const pair = await this.credentials.issuePair(id);
    await this.connections.recordActivity({
      userId: user.id, agentId: conn.agentId,
      connectionId: id, action: 'credentials.rotated', executionStatus: 'SUCCEEDED',
    });
    await this.connections.auditEvent(user.id, 'connect.credentials.rotated', id, {
      agentId: conn.agentId, agentClientId: conn.agent.clientId,
    });
    return pair;
  }

  // ---- collaborations (CONNECT-18) ----------------------------------------

  @Get('collaborations')
  @ApiOperation({ summary: 'My multi-agent collaborations' })
  listCollabs(@CurrentUser() user: User, @Query() q: CursorQueryDto) {
    return this.collaborations.listForUser(user.id, q);
  }

  @Get('collaborations/:id')
  @ApiOperation({ summary: 'Collaboration detail — participants, tasks, results' })
  getCollab(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.collaborations.detailForUser(user.id, id);
  }

  @Get('collaborations/:id/events')
  @ApiOperation({ summary: 'Collaboration history — the audit trail' })
  collabEvents(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string, @Query() q: CursorQueryDto) {
    return this.collaborations.events(user.id, id, q);
  }

  @Get('collaborations/:id/approvals')
  @ApiOperation({ summary: 'Consolidated approvals — every pending ask from any participant, one place' })
  collabApprovals(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.collaborations.approvals(user.id, id);
  }

  @Post('collaborations/:id/cancel')
  @ApiOperation({ summary: 'Kill switch — cancel the collaboration and its open tasks' })
  cancelCollab(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.collaborations.cancelForUser(user.id, id);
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

  @Get('activity/timeline')
  @ApiOperation({
    summary: 'Merged delegation timeline — executions (delegated vs human-approved), routine runs and owner decisions with provenance labels',
  })
  activityTimeline(
    @CurrentUser() user: User,
    @Query('limit', new DefaultValuePipe(60), ParseIntPipe) limit: number,
  ) {
    if (limit < 1 || limit > 200) throw new BadRequestException('limit must be 1..200');
    return this.connections.timeline(user.id, limit);
  }

  @Get('security-events')
  @ApiOperation({ summary: 'Security + authorization events on the user\'s delegation surface (audit trail)' })
  securityEvents(
    @CurrentUser() user: User,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
  ) {
    if (limit < 1 || limit > 200) throw new BadRequestException('limit must be 1..200');
    return this.connections.securityEvents(user.id, limit);
  }

  @Get('tasks')
  myTasks(@CurrentUser() user: User, @Query('status') status?: string) {
    return this.tasks.listMine(user.id, status);
  }

  @Delete('tasks/:id')
  cancelTask(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.tasks.cancel(user, id);
  }

  // ---- personal intel routines (CONNECT-10) ------------------------------
  // User control surface — view, pause, resume, edit, delete, history.
  // Routines are created by agents under the routines:manage grant; these
  // endpoints are the owner's kill-switch.

  @Get('routines')
  @ApiOperation({ summary: 'The user\'s standing intelligence routines across all agents' })
  myRoutines(@CurrentUser() user: User) {
    return this.routines.listMine(user.id);
  }

  @Patch('routines/:id')
  @ApiOperation({ summary: 'Edit a routine — name, payload, schedule or notification preference' })
  editRoutine(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { name?: string; payload?: Record<string, unknown>; recurrence?: Recurrence; notify?: RoutineNotify },
  ) {
    return this.routines.update(user, id, body);
  }

  @Post('routines/:id/pause')
  pauseRoutine(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.routines.pause(user, id);
  }

  @Post('routines/:id/resume')
  resumeRoutine(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.routines.resume(user, id);
  }

  @Delete('routines/:id')
  deleteRoutine(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.routines.remove(user, id);
  }

  @Get('routines/:id/history')
  @ApiOperation({ summary: 'Execution history for a routine — last 50 runs' })
  routineHistory(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.routines.history(user.id, id);
  }

  // ---- webhook subscriptions (CONNECT-12) -------------------------------
  // Agents register endpoints under the webhooks:manage grant; these
  // endpoints are the owner's visibility + kill-switch.

  @Get('webhooks')
  @ApiOperation({ summary: 'Every webhook subscription across the user\'s agents' })
  myWebhooks(@CurrentUser() user: User) {
    return this.webhooks.listMine(user.id);
  }

  @Post('connections/:id/webhooks')
  @ApiOperation({ summary: 'Register a webhook on a connection — the signing secret is returned once' })
  registerWebhook(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { endpointUrl: string; events: string[]; filters?: WebhookFilters; precise?: boolean },
  ) {
    return this.webhooks.registerForUser(user, id, body);
  }

  @Patch('webhooks/:id')
  updateWebhook(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { endpointUrl?: string; events?: string[]; filters?: WebhookFilters; precise?: boolean; status?: string },
  ) {
    return this.webhooks.updateForUser(user, id, body);
  }

  @Delete('webhooks/:id')
  deleteWebhook(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.removeForUser(user, id);
  }

  @Get('webhooks/:id/deliveries')
  @ApiOperation({ summary: 'Delivery history — status, attempts, response codes, errors' })
  webhookDeliveries(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('limit') limit?: string,
  ) {
    return this.webhooks.historyForUser(user, id, limit ? parseInt(limit, 10) : undefined);
  }

  @Post('webhooks/:id/test')
  @ApiOperation({ summary: 'Queue a signed test delivery to the endpoint' })
  testWebhook(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.testForUser(user, id);
  }
}
