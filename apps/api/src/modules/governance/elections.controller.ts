import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ChallengeKind, ElectionStatus, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { ElectionsService } from './elections.service';
import { GovernanceFlagGuard } from './governance-flag.guard';

class NominateDto {
  @IsOptional() @IsString() @MaxLength(2000) statement?: string;
}

class VoteDto {
  @IsOptional() @IsString() candidacyId?: string;
  /** Recall elections only — the confidential recall/retain choice. */
  @IsOptional() @IsIn(['RECALL', 'RETAIN']) recallChoice?: 'RECALL' | 'RETAIN';
}

class ChallengeDto {
  @IsEnum(ChallengeKind) kind!: ChallengeKind;
  @IsString() @MaxLength(2000) body!: string;
  @IsOptional() @IsString() @MaxLength(4000) evidence?: string;
}

class ReceiptQuery {
  @IsString() code!: string;
}

class ListQuery {
  @IsOptional() @IsString() countryId?: string;
  @IsOptional() @IsString() adminAreaId?: string;
  @IsOptional() @IsString() localityId?: string;
  @IsOptional() @IsEnum(ElectionStatus) status?: ElectionStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) take?: number;
  @IsOptional() @IsString() cursor?: string;
}

@ApiTags('governance')
@UseGuards(GovernanceFlagGuard)
@Controller({ path: 'governance/elections', version: '1' })
export class ElectionsController {
  constructor(private readonly elections: ElectionsService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Community elections — filterable by geo node and status' })
  list(@Query() q: ListQuery) {
    return this.elections.list(q);
  }

  @Get(':id')
  @Public()
  @ApiOperation({ summary: 'Election detail — candidacies + post-close tallies; never voter data' })
  get(@Param('id') id: string, @CurrentUser() user?: User) {
    return this.elections.get(id, user?.id);
  }

  @Post(':id/nominate')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Stand as a candidate (self-nomination, eligibility-checked)' })
  nominate(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: NominateDto) {
    return this.elections.nominate(user.id, id, dto.statement);
  }

  @Post(':id/withdraw')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Withdraw your candidacy' })
  withdraw(@CurrentUser() user: User, @Param('id') id: string) {
    return this.elections.withdraw(user.id, id);
  }

  @Post(':id/vote')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cast a ballot — candidacy for regular elections, recall choice for recalls; one per voter' })
  vote(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: VoteDto) {
    return this.elections.vote(user.id, id, { candidacyId: dto.candidacyId, recallChoice: dto.recallChoice });
  }

  @Get(':id/receipt')
  @Public()
  @ApiOperation({ summary: 'Verify a ballot receipt — possession of the one-time code is the credential' })
  verifyReceipt(@Param('id') id: string, @Query() q: ReceiptQuery) {
    return this.elections.verifyReceipt(id, q.code);
  }

  @Post(':id/challenge')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Challenge a frozen tally on published grounds (voters only — pauses certification)' })
  challenge(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ChallengeDto) {
    return this.elections.challenge(user.id, id, dto);
  }
}
