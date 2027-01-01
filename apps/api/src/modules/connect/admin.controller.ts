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
import { AgentStatusDto } from './connect.dto';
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
}
