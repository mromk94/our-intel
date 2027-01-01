import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { CommunityService } from './community.service';

class DigestOptInDto {
  @IsBoolean() enabled!: boolean;
}

@ApiTags('community')
@ApiBearerAuth()
@Controller({ path: 'community', version: '1' })
export class CommunityController {
  constructor(private readonly community: CommunityService) {}

  @Get('missions')
  @ApiOperation({ summary: 'Active community missions with progress + viewer contribution' })
  missions(@CurrentUser() user: User) {
    return this.community.missions(user.id);
  }

  @Get('achievements')
  @ApiOperation({ summary: 'Viewer achievement milestones (computed, honest progress)' })
  achievements(@CurrentUser() user: User) {
    return this.community.achievements(user.id);
  }

  @Get('contributions')
  @ApiOperation({ summary: 'Viewer contribution dashboard stats' })
  contributions(@CurrentUser() user: User) {
    return this.community.contributions(user.id);
  }

  @Get('digest')
  @ApiOperation({ summary: 'Weekly community digest — popular vs verified kept separate' })
  digest(@CurrentUser() user: User) {
    return this.community.digest(user.id);
  }

  @Patch('digest-optin')
  @ApiOperation({ summary: 'Toggle the weekly community digest' })
  digestOptIn(@CurrentUser() user: User, @Body() dto: DigestOptInDto) {
    return this.community.setDigestOptIn(user.id, dto.enabled);
  }
}
