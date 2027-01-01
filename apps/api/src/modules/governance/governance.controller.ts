import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { ElectionsService } from './elections.service';
import { GovernanceService } from './governance.service';

class JurisdictionsQuery {
  @IsOptional() @IsString() countryId?: string;
  @IsOptional() @IsString() adminAreaId?: string;
  @IsOptional() @IsString() localityId?: string;
}

@ApiTags('governance')
@Controller({ path: 'governance', version: '1' })
export class GovernanceController {
  constructor(
    private readonly governance: GovernanceService,
    private readonly elections: ElectionsService,
  ) {}

  @Get('sheriff/mine')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Caller’s active sheriff commissions (none for ordinary users)' })
  mine(@CurrentUser() user: User) {
    return this.governance.mine(user.id);
  }

  @Get('jurisdictions')
  @Public()
  @ApiOperation({ summary: 'Active commissions + open elections on a geo node' })
  jurisdictions(@Query() q: JurisdictionsQuery) {
    return this.elections.jurisdictions(q);
  }
}
