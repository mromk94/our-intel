import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString,
  Max, MaxLength, Min,
} from 'class-validator';
import { CommissionStatus, JurisdictionLevel, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { ELECTORAL } from '../../common/auth/staff-roles';
import { ElectionsService } from './elections.service';

class ScheduleElectionDto {
  @IsEnum(JurisdictionLevel) level!: JurisdictionLevel;
  @IsString() countryId!: string;
  @IsOptional() @IsString() adminAreaId?: string;
  @IsOptional() @IsString() localityId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(10) seats?: number;
  @IsDateString() nominationsOpenAt!: string;
  @IsDateString() nominationsCloseAt!: string;
  @IsDateString() votingOpenAt!: string;
  @IsDateString() votingCloseAt!: string;
}

class ReasonDto {
  @IsString() @MaxLength(1000) reason!: string;
}

class DecideChallengeDto {
  @IsBoolean() upheld!: boolean;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

class AppointDto {
  @IsString() userId!: string;
  @IsEnum(JurisdictionLevel) level!: JurisdictionLevel;
  @IsString() countryId!: string;
  @IsOptional() @IsString() adminAreaId?: string;
  @IsOptional() @IsString() localityId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(3650) termDays?: number;
}

class ChallengesQuery {
  @IsOptional() @IsIn(['OPEN', 'UPHELD', 'REJECTED'])
  status?: 'OPEN' | 'UPHELD' | 'REJECTED';
}

class CommissionsQuery {
  @IsOptional() @IsEnum(CommissionStatus) status?: CommissionStatus;
  @IsOptional() @IsString() countryId?: string;
  @IsOptional() @IsString() adminAreaId?: string;
  @IsOptional() @IsString() localityId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(50) take?: number;
  @IsOptional() @IsString() cursor?: string;
}

/**
 * Electoral administration — every route is ELECTORAL-gated. This is the
 * ONLY write path to elections and commissions; sheriffs never reach it.
 */
@ApiTags('governance-admin')
@ApiBearerAuth()
@Controller({ path: 'governance/admin', version: '1' })
export class GovernanceAdminController {
  constructor(private readonly elections: ElectionsService) {}

  @Post('elections')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Schedule a community election' })
  schedule(@CurrentUser() user: User, @Body() dto: ScheduleElectionDto) {
    return this.elections.schedule(user.id, {
      level: dto.level, countryId: dto.countryId,
      adminAreaId: dto.adminAreaId, localityId: dto.localityId,
      seats: dto.seats,
      nominationsOpenAt: new Date(dto.nominationsOpenAt),
      nominationsCloseAt: new Date(dto.nominationsCloseAt),
      votingOpenAt: new Date(dto.votingOpenAt),
      votingCloseAt: new Date(dto.votingCloseAt),
    });
  }

  @Post('elections/:id/cancel')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Cancel an election before certification' })
  cancel(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.elections.cancel(user.id, id, dto.reason);
  }

  @Post('elections/:id/certify')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Certify a frozen tally — mints sheriff commissions' })
  certify(@CurrentUser() user: User, @Param('id') id: string) {
    return this.elections.certify(user.id, id);
  }

  @Post('candidacies/:id/disqualify')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Disqualify a candidacy (reason required, audited)' })
  disqualify(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.elections.disqualify(user.id, id, dto.reason);
  }

  @Post('challenges/:id/decide')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Decide an election challenge — uphold cancels the election' })
  decideChallenge(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: DecideChallengeDto) {
    return this.elections.decideChallenge(user.id, id, { upheld: dto.upheld, note: dto.note });
  }

  @Get('challenges')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Challenge oversight queue' })
  challenges(@Query() q: ChallengesQuery) {
    return this.elections.listChallenges(q.status);
  }

  @Get('commissions')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Commission registry — filterable by status and geo node' })
  commissions(@Query() q: CommissionsQuery) {
    return this.elections.listCommissions(q);
  }

  @Post('commissions')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Direct appointment — bootstrap path (no election), audited' })
  appoint(@CurrentUser() user: User, @Body() dto: AppointDto) {
    return this.elections.appoint(user.id, dto);
  }

  @Post('commissions/:id/suspend')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Suspend a commission — authority stops instantly' })
  suspend(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.elections.setCommissionStatus(user.id, id, 'SUSPENDED', dto.reason);
  }

  @Post('commissions/:id/revoke')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Revoke a commission — permanent, reason required' })
  revoke(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.elections.setCommissionStatus(user.id, id, 'REVOKED', dto.reason);
  }
}
