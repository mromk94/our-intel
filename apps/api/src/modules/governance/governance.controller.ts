import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { RestrictionKind, User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { CommissionsService } from './commissions.service';
import { ElectionsService } from './elections.service';
import { GovernanceService } from './governance.service';
import { SheriffService } from './sheriff.service';
import { SHERIFF_ACTION_KINDS, SHERIFF_OVERSIGHT, type SheriffActionKind } from './governance.policy';

class JurisdictionsQuery {
  @IsOptional() @IsString() countryId?: string;
  @IsOptional() @IsString() adminAreaId?: string;
  @IsOptional() @IsString() localityId?: string;
}

class QueueQuery {
  @IsOptional() @IsInt() @Min(1) @Max(50) take?: number;
}

class SheriffActDto {
  @IsIn([...SHERIFF_ACTION_KINDS]) kind!: SheriffActionKind;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) priority?: number;
  @IsOptional() @IsString() restrictionKind?: string;
  @IsOptional() @IsString() expiresAt?: string;
}

class ReverseDto {
  @IsString() @IsNotEmpty() @MaxLength(1000) reason!: string;
}

class ResignDto {
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

class OversightQuery {
  @IsOptional() @IsString() commissionId?: string;
  @IsOptional() @IsBoolean() reversed?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(100) take?: number;
}

@ApiTags('governance')
@Controller({ path: 'governance', version: '1' })
export class GovernanceController {
  constructor(
    private readonly governance: GovernanceService,
    private readonly elections: ElectionsService,
    private readonly sheriff: SheriffService,
    private readonly commissions: CommissionsService,
  ) {}

  @Get('sheriff/mine')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Caller’s active sheriff commissions (none for ordinary users)' })
  mine(@CurrentUser() user: User) {
    return this.governance.mine(user);
  }

  @Get('sheriff/queue')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Moderation cases routed to the caller’s commission jurisdiction' })
  queue(@CurrentUser() user: User, @Query() q: QueueQuery) {
    return this.sheriff.queue(user.id, { take: q.take });
  }

  @Post('sheriff/cases/:id/act')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Exercise a sheriff commission on a routed case' })
  act(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: SheriffActDto) {
    return this.sheriff.act(user.id, id, { ...dto, restrictionKind: dto.restrictionKind as RestrictionKind | undefined });
  }

  @Get('sheriff/actions/mine')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The caller’s own sheriff action ledger' })
  myActions(@CurrentUser() user: User) {
    return this.sheriff.myActions(user.id);
  }

  @Get('sheriff/actions')
  @Roles(...SHERIFF_OVERSIGHT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Oversight ledger — every sheriff action (ELECTORAL ∪ MODERATION)' })
  oversightActions(@Query() q: OversightQuery) {
    return this.sheriff.oversight(q);
  }

  @Post('sheriff/actions/:id/reverse')
  @Roles(...SHERIFF_OVERSIGHT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Reverse a sheriff action — reopens the case, audits, notifies' })
  reverse(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ReverseDto) {
    return this.sheriff.reverse({ id: user.id, role: user.role }, id, dto.reason);
  }

  @Post('sheriff/commissions/:id/resign')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Resign a commission — starts the succession workflow' })
  resign(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ResignDto) {
    return this.commissions.resign(user.id, id, dto.reason);
  }

  @Get('sheriff/commissions/:id/accountability')
  @Public()
  @ApiOperation({ summary: 'Per-commission accountability stats — actions, reversal rate' })
  accountability(@Param('id') id: string) {
    return this.sheriff.accountability(id);
  }

  @Get('sheriff/users/:userId/record')
  @Public()
  @ApiOperation({ summary: 'A member’s public sheriff record — commissions held or held historically' })
  record(@Param('userId') userId: string) {
    return this.sheriff.record(userId);
  }

  @Get('jurisdictions')
  @Public()
  @ApiOperation({ summary: 'Active commissions + open elections on a geo node' })
  jurisdictions(@Query() q: JurisdictionsQuery) {
    return this.elections.jurisdictions(q);
  }
}
