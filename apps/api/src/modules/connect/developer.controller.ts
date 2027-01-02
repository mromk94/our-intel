import {
  Body, Controller, DefaultValuePipe, Delete, Get, Param, ParseIntPipe,
  ParseUUIDPipe, Patch, Post, Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { DeveloperService } from './developer.service';
import {
  ApplicationEnvironmentDto, ApplicationStatusDto, CreateApplicationDto,
  DeveloperProfileDto, UpdateApplicationDto, UpdateDeveloperProfileDto,
} from './connect.dto';

/**
 * CONNECT-13 — the developer plane ("BUILD WITH OUR INTEL").
 * Session-authed like the user surface: developers register a profile,
 * manage applications, attach agents, and read usage analytics. Agents
 * can never reach these routes — their tokens aren't sessions.
 */
@ApiTags('connect-developer')
@Controller({ path: 'connect/developer', version: '1' })
export class ConnectDeveloperController {
  constructor(private readonly developer: DeveloperService) {}

  // ---- developer profile ------------------------------------------------

  @Post('profile')
  @ApiOperation({ summary: 'Register (or update) the developer profile' })
  register(@CurrentUser() user: User, @Body() dto: DeveloperProfileDto) {
    return this.developer.register(user, dto);
  }

  @Get('profile')
  @ApiOperation({ summary: 'Own developer profile — null when unregistered' })
  profile(@CurrentUser() user: User) {
    return this.developer.profile(user.id);
  }

  @Patch('profile')
  @ApiOperation({ summary: 'Update developer profile fields' })
  updateProfile(@CurrentUser() user: User, @Body() dto: UpdateDeveloperProfileDto) {
    return this.developer.updateProfile(user, dto);
  }

  // ---- applications ------------------------------------------------------

  @Post('applications')
  @ApiOperation({ summary: 'Register an application (requires developer profile)' })
  createApp(@CurrentUser() user: User, @Body() dto: CreateApplicationDto) {
    return this.developer.createApp(user, dto);
  }

  @Get('applications')
  @ApiOperation({ summary: 'Own applications' })
  myApps(@CurrentUser() user: User) {
    return this.developer.myApps(user.id);
  }

  @Get('applications/:id')
  @ApiOperation({ summary: 'Application detail + attached agents' })
  getApp(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.developer.getApp(user, id);
  }

  @Patch('applications/:id')
  @ApiOperation({ summary: 'Update application metadata, scopes, redirect ceiling' })
  updateApp(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateApplicationDto,
  ) {
    return this.developer.updateApp(user, id, dto);
  }

  @Post('applications/:id/environment')
  @ApiOperation({ summary: 'Promote to PRODUCTION (verified devs) or demote' })
  setEnvironment(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplicationEnvironmentDto,
  ) {
    return this.developer.setEnvironment(user, id, dto.environment);
  }

  @Post('applications/:id/status')
  @ApiOperation({ summary: 'Suspend/reactivate an application — cascades to agents' })
  setAppStatus(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplicationStatusDto,
  ) {
    return this.developer.setAppStatus(user, id, dto.status, dto.reason);
  }

  @Post('applications/:id/agents/:agentId')
  @ApiOperation({ summary: 'Attach an owned agent to the application' })
  attachAgent(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
  ) {
    return this.developer.attachAgent(user, id, agentId);
  }

  @Delete('applications/:id/agents/:agentId')
  @ApiOperation({ summary: 'Detach an agent from the application' })
  detachAgent(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
  ) {
    return this.developer.detachAgent(user, id, agentId);
  }

  // ---- analytics ---------------------------------------------------------

  @Get('analytics')
  @ApiOperation({ summary: 'Usage analytics across the developer\'s agents' })
  analytics(
    @CurrentUser() user: User,
    @Query('agentId') agentId?: string,
    @Query('days', new DefaultValuePipe(30), ParseIntPipe) days?: number,
  ) {
    return this.developer.analytics(user, { agentId, days });
  }
}
