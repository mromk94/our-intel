import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import type {
  ContentReportReason, ModerationCaseSource, ModerationCaseStatus, RecallPetitionStatus,
  RestrictionKind, SheriffComplaintCategory, TargetType, User,
} from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { AccountabilityService } from './accountability.service';
import { GovernanceAssistantService } from './governance-assistant.service';
import { CommissionsService } from './commissions.service';
import { ElectionsService } from './elections.service';
import { GovernanceService } from './governance.service';
import { SheriffService } from './sheriff.service';
import { SHERIFF_ACTION_KINDS, SHERIFF_OVERSIGHT, type SheriffActionKind } from './governance.policy';
import { GovernanceFlagGuard } from './governance-flag.guard';

class JurisdictionsQuery {
  @IsOptional() @IsString() countryId?: string;
  @IsOptional() @IsString() adminAreaId?: string;
  @IsOptional() @IsString() localityId?: string;
}

class QueueQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) take?: number;
  @IsOptional() @IsString() reason?: ContentReportReason;
  @IsOptional() @IsString() status?: ModerationCaseStatus;
  @IsOptional() @IsString() targetType?: TargetType;
  @IsOptional() @IsString() source?: ModerationCaseSource;
}

class AnnounceDto {
  @IsString() @IsNotEmpty() @MaxLength(2000) body!: string;
  @IsOptional() @IsString() commissionId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(30) expiresInDays?: number;
}

class OpenCaseDto {
  @IsString() @IsNotEmpty() targetType!: TargetType;
  @IsString() @IsNotEmpty() targetId!: string;
  @IsString() @IsNotEmpty() reason!: ContentReportReason;
  @IsOptional() @IsIn(['OBSERVATION', 'DISPUTE']) source?: 'OBSERVATION' | 'DISPUTE';
  @IsOptional() @IsString() @MaxLength(1000) detail?: string;
}

class SheriffActDto {
  @IsIn([...SHERIFF_ACTION_KINDS]) kind!: SheriffActionKind;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) priority?: number;
  @IsOptional() @IsString() restrictionKind?: string;
  @IsOptional() @IsString() expiresAt?: string;
}

class ReverseDto {
  @IsString() @IsNotEmpty() @MaxLength(1000) reason!: string;
}

class DraftNoticeDto {
  @IsIn([...SHERIFF_ACTION_KINDS]) kind!: SheriffActionKind;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

class ResignDto {
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

class OversightQuery {
  @IsOptional() @IsString() commissionId?: string;
  @IsOptional() @IsBoolean() reversed?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) take?: number;
}

const COMPLAINT_CATEGORIES = [
  'ABUSE_OF_AUTHORITY', 'SELECTIVE_MODERATION', 'RETALIATION', 'HARASSMENT',
  'CORRUPTION', 'CONFLICT_OF_INTEREST', 'PRIVACY_VIOLATION',
  'ELECTION_MISCONDUCT', 'REPEATED_UNJUSTIFIED_ENFORCEMENT',
] as const;

class FileComplaintDto {
  @IsString() commissionId!: string;
  @IsIn([...COMPLAINT_CATEGORIES]) category!: SheriffComplaintCategory;
  @IsString() @IsNotEmpty() @MaxLength(4000) description!: string;
  @IsOptional() @IsString() @MaxLength(4000) evidence?: string;
}

class RespondComplaintDto {
  @IsString() @IsNotEmpty() @MaxLength(4000) response!: string;
}

class OpenPetitionDto {
  @IsString() commissionId!: string;
  @IsString() @IsNotEmpty() @MaxLength(2000) reason!: string;
}

class PetitionsQuery {
  @IsOptional() @IsIn(['COLLECTING', 'QUALIFIED', 'LAPSED', 'COMPLETED'])
  status?: RecallPetitionStatus;
  @IsOptional() @IsString() commissionId?: string;
  @IsOptional() @IsString() countryId?: string;
  @IsOptional() @IsString() adminAreaId?: string;
  @IsOptional() @IsString() localityId?: string;
}

@ApiTags('governance')
@UseGuards(GovernanceFlagGuard)
@Controller({ path: 'governance', version: '1' })
export class GovernanceController {
  constructor(
    private readonly governance: GovernanceService,
    private readonly elections: ElectionsService,
    private readonly sheriff: SheriffService,
    private readonly commissions: CommissionsService,
    private readonly accountabilitySvc: AccountabilityService,
    private readonly assistant: GovernanceAssistantService,
  ) {}

  @Get('sheriff/mine')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Caller’s active sheriff commissions (none for ordinary users)' })
  mine(@CurrentUser() user: User) {
    return this.governance.mine(user);
  }

  @Get('sheriff/overview')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Command dashboard — real case/appeal/announcement metrics for the caller’s jurisdiction' })
  overview(@CurrentUser() user: User) {
    return this.sheriff.overview(user.id);
  }

  @Get('sheriff/queue')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Moderation cases routed to the caller’s commission jurisdiction' })
  queue(@CurrentUser() user: User, @Query() q: QueueQuery) {
    return this.sheriff.queue(user.id, {
      take: q.take, reason: q.reason, status: q.status, targetType: q.targetType, source: q.source,
    });
  }

  @Get('sheriff/cases/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Case detail — content preview, history, policy trail (covered jurisdictions only)' })
  caseDetail(@CurrentUser() user: User, @Param('id') id: string) {
    return this.sheriff.caseDetail(user.id, id);
  }

  @Get('sheriff/appeals')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Appeals on actions in the caller’s jurisdiction (bodies confidential)' })
  appeals(@CurrentUser() user: User) {
    return this.sheriff.appeals(user.id);
  }

  @Get('sheriff/announcements')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Announcements the caller has issued under their commission' })
  myAnnouncements(@CurrentUser() user: User) {
    return this.sheriff.announcements(user.id);
  }

  @Post('sheriff/announcements')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Publish a community announcement — labelled as community Sheriff, never corporate' })
  announce(@CurrentUser() user: User, @Body() dto: AnnounceDto) {
    return this.sheriff.announce(user.id, dto);
  }

  @Post('sheriff/cases')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Open a case ex officio — sheriff observations and community disputes, jurisdiction-checked' })
  openCase(@CurrentUser() user: User, @Body() dto: OpenCaseDto) {
    return this.sheriff.openCase(user.id, dto);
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

  // --------------------------------------------- accountability (P16)

  @Post('complaints')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'File a complaint against a sheriff commission — published categories only' })
  fileComplaint(@CurrentUser() user: User, @Body() dto: FileComplaintDto) {
    return this.accountabilitySvc.fileComplaint(user.id, dto);
  }

  @Get('complaints/mine')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The caller’s complaint trail — status, reviewer handle, decision' })
  myComplaints(@CurrentUser() user: User) {
    return this.accountabilitySvc.myComplaints(user.id);
  }

  @Get('sheriff/complaints')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Complaints against the caller’s commissions — confidential material withheld' })
  complaintsAgainstMe(@CurrentUser() user: User) {
    return this.accountabilitySvc.complaintsAgainstMe(user.id);
  }

  @Post('sheriff/complaints/:id/respond')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Respond to a complaint — only while the reviewer has opened the channel' })
  respondComplaint(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: RespondComplaintDto) {
    return this.accountabilitySvc.respondToComplaint(user.id, id, dto.response);
  }

  @Post('recall/petitions')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Open a recall petition — initiator must clear the voter floor in the jurisdiction' })
  openPetition(@CurrentUser() user: User, @Body() dto: OpenPetitionDto) {
    return this.accountabilitySvc.openPetition(user.id, dto);
  }

  @Get('recall/petitions')
  @Public()
  @ApiOperation({ summary: 'Public recall petition register — counts only, never signer identities' })
  petitions(@Query() q: PetitionsQuery) {
    return this.accountabilitySvc.listPetitions(q);
  }

  @Get('recall/petitions/:id')
  @Public()
  @ApiOperation({ summary: 'Petition detail — signature count, election link, caller-signed flag' })
  petition(@Param('id') id: string, @CurrentUser() user?: User) {
    return this.accountabilitySvc.getPetition(id, user?.id);
  }

  @Post('recall/petitions/:id/sign')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Sign a recall petition — per-signer eligibility validation, one signature per member' })
  signPetition(@CurrentUser() user: User, @Param('id') id: string) {
    return this.accountabilitySvc.signPetition(user.id, id);
  }

  @Get('jurisdictions')
  @Public()
  @ApiOperation({ summary: 'Active commissions + open elections on a geo node' })
  jurisdictions(@Query() q: JurisdictionsQuery) {
    return this.elections.jurisdictions(q);
  }

  // ---- AI assistant (PROMPT 19) — advisory payloads only. Access is
  // enforced inside the service: the exact caller must hold an ACTIVE
  // commission covering the case/jurisdiction — a CONNECT link to a
  // sheriff confers nothing.

  @Get('sheriff/assist/cases/:id/brief')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'AI case brief — categorize, evidence, duplicates, charter provisions, conflicts, escalation advice (advisory)' })
  assistCaseBrief(@CurrentUser() user: User, @Param('id') id: string) {
    return this.assistant.caseBrief(user.id, id);
  }

  @Post('sheriff/assist/cases/:id/notice')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'AI-drafted moderation notice — text only; posting it is the sheriff’s act (advisory)' })
  assistNotice(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: DraftNoticeDto) {
    return this.assistant.draftNotice(user.id, id, { kind: dto.kind, reason: dto.reason });
  }

  @Get('sheriff/assist/community-health')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'AI community health summary — aggregate governance signals for the caller’s jurisdiction' })
  assistHealth(@CurrentUser() user: User, @Query('days') days?: string) {
    const d = Math.min(Math.max(parseInt(days ?? '30', 10) || 30, 1), 365);
    return this.assistant.communityHealth(user.id, d);
  }
}
