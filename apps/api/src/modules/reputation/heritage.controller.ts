import { Controller, Get, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { HeritageService } from './heritage.service';

/** Civic Heritage Programme — member discovery + progress surface. */
@ApiTags('heritage')
@ApiBearerAuth()
@Controller({ path: 'heritage', version: '1' })
export class HeritageController {
  constructor(private readonly heritage: HeritageService) {}

  @Get('programmes')
  @ApiOperation({
    summary:
      'Active heritage programmes — localized for your country where a ' +
      'reviewed localization exists, neutral otherwise, with your progress',
  })
  programmes(@CurrentUser() user: User) {
    return this.heritage.list(user.id);
  }

  @Get('programmes/:key')
  @ApiOperation({
    summary:
      'Programme detail — missions with live progress (reading evaluates ' +
      'and records immutable completions), milestones, completion badge',
  })
  detail(@CurrentUser() user: User, @Param('key') key: string) {
    return this.heritage.detail(user.id, key);
  }

  @Get('milestones')
  @ApiOperation({ summary: 'Community milestones — collective progress against qualifying-contribution goals' })
  milestones() {
    return this.heritage.milestones();
  }

  @Get('spotlights')
  @ApiOperation({ summary: 'Recent contributor spotlights — audited editorial recognition' })
  spotlights() {
    return this.heritage.spotlights();
  }
}
