import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ReputationFlagStatus, User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { MODERATION, TRUST_SAFETY } from '../../common/auth/staff-roles';
import type { RewardRule } from '../../common/ledger';
import { RewardsService } from './rewards.service';

/**
 * Administrative reputation surface — reward rules, the suspicious-activity
 * review queue and audited manual corrections. Reputation config is
 * economy policy: TRUST_SAFETY for writes, MODERATION for review work.
 */
@ApiTags('admin:reputation')
@ApiBearerAuth()
@Controller({ path: 'admin/reputation', version: '1' })
export class ReputationAdminController {
  constructor(private readonly rewards: RewardsService) {}

  @Get('rules')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'ANALYST', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Effective reward rules (defaults merged with overrides)' })
  rules() {
    return this.rewards.listRules();
  }

  @Put('rules/:key')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create or update a reward rule (audited; never rewrites history)' })
  upsertRule(
    @CurrentUser() admin: User,
    @Param('key') key: string,
    @Body() value: Partial<RewardRule>,
  ) {
    return this.rewards.upsertRule(admin, decodeURIComponent(key), value ?? {});
  }

  @Get('flags')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Suspicious-activity review queue' })
  flags(@Query('status') status?: ReputationFlagStatus) {
    return this.rewards.listFlags(status);
  }

  @Post('flags/:id/resolve')
  @Roles(...MODERATION, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Resolve or dismiss a review flag (audited)' })
  resolveFlag(
    @CurrentUser() admin: User,
    @Param('id') id: string,
    @Body() dto: { status?: string; resolution?: string },
  ) {
    const status = dto.status === 'DISMISSED' ? 'DISMISSED' : 'RESOLVED';
    if (!dto.resolution?.trim()) {
      throw new ForbiddenException('A resolution note is required');
    }
    return this.rewards.resolveFlag(admin, id, dto.resolution, status);
  }

  @Post('corrections')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Manual balance correction — an audited ADMIN_CORRECTION ledger entry' })
  correct(
    @CurrentUser() admin: User,
    @Body() dto: { userId: string; amount: number; reason: string },
  ) {
    return this.rewards.adminCorrection(admin, dto);
  }
}
