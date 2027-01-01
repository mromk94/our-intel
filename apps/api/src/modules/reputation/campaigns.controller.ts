import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { CampaignsService } from './campaigns.service';

/** Civic campaigns — discovery, standings, winners archive. */
@ApiTags('campaigns')
@ApiBearerAuth()
@Controller({ path: 'campaigns', version: '1' })
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Get()
  @ApiOperation({ summary: 'Campaign discovery — public campaigns + your position' })
  list(@CurrentUser() user: User, @Query('status') status?: string) {
    return this.campaigns.list(user.id, status);
  }

  @Get('archive')
  @ApiOperation({ summary: 'Winners archive — completed campaigns keep their results forever' })
  archive() {
    return this.campaigns.archive();
  }

  @Get(':key')
  @ApiOperation({ summary: 'Campaign detail — standings, your position, winners' })
  detail(@CurrentUser() user: User, @Param('key') key: string) {
    return this.campaigns.detail(user.id, key);
  }
}
