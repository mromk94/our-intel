import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString,
  Max, MaxLength, Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { AmendmentStatus, CommissionStatus, JurisdictionLevel, type ComplaintStatus, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { ELECTORAL, PLATFORM } from '../../common/auth/staff-roles';
import { SHERIFF_OVERSIGHT } from './governance.policy';
import { AccountabilityService } from './accountability.service';
import { CharterService, type CharterArticle } from './charter.service';
import { CommissionsService } from './commissions.service';
import { ElectionsService } from './elections.service';
import { GovernanceAssistantService } from './governance-assistant.service';
import { GovernanceFlagGuard } from './governance-flag.guard';
import { GovernanceMonitoringService } from './monitoring.service';

class ScheduleElectionDto {
  @IsEnum(JurisdictionLevel) level!: JurisdictionLevel;
  @IsString() countryId!: string;
  @IsOptional() @IsString() adminAreaId?: string;
  @IsOptional() @IsString() localityId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) seats?: number;
  @IsDateString() nominationsOpenAt!: string;
  @IsDateString() nominationsCloseAt!: string;
  @IsDateString() votingOpenAt!: string;
  @IsDateString() votingCloseAt!: string;
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @IsOptional() @IsIn(['PLURALITY', 'APPROVAL']) votingMethod?: 'PLURALITY' | 'APPROVAL';
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000) minParticipation?: number;
  @IsOptional() @IsIn(['EARLIEST_CANDIDACY', 'OLDEST_ACCOUNT']) tieBreak?: 'EARLIEST_CANDIDACY' | 'OLDEST_ACCOUNT';
  @IsOptional() @Type(() => Number) @IsInt() @Min(7) @Max(730) termDays?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(720) challengeWindowHours?: number;
  @IsOptional() voterRules?: { minAccountAgeDays?: number; requireVerifiedResidency?: boolean };
  @IsOptional() candidateRules?: { minAccountAgeDays?: number; requireVerifiedResidency?: boolean };
}

/** Material amendment — SCHEDULED drafts only; every change is audited. */
class AmendElectionDto {
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) seats?: number;
  @IsOptional() @IsIn(['PLURALITY', 'APPROVAL']) votingMethod?: 'PLURALITY' | 'APPROVAL';
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000) minParticipation?: number;
  @IsOptional() @IsIn(['EARLIEST_CANDIDACY', 'OLDEST_ACCOUNT']) tieBreak?: 'EARLIEST_CANDIDACY' | 'OLDEST_ACCOUNT';
  @IsOptional() @Type(() => Number) @IsInt() @Min(7) @Max(730) termDays?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(720) challengeWindowHours?: number;
  @IsOptional() voterRules?: { minAccountAgeDays?: number; requireVerifiedResidency?: boolean };
  @IsOptional() candidateRules?: { minAccountAgeDays?: number; requireVerifiedResidency?: boolean };
  @IsOptional() @IsDateString() nominationsOpenAt?: string;
  @IsOptional() @IsDateString() nominationsCloseAt?: string;
  @IsOptional() @IsDateString() votingOpenAt?: string;
  @IsOptional() @IsDateString() votingCloseAt?: string;
}

class ReasonDto {
  @IsString() @MaxLength(1000) reason!: string;
  /** Independent electoral reviewer — required when second-review is on. */
  @IsOptional() @IsString() reviewerId?: string;
}

class DecideChallengeDto {
  @IsBoolean() upheld!: boolean;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @IsOptional() @IsString() reviewerId?: string;
}

class ReviewerDto {
  @IsOptional() @IsString() reviewerId?: string;
}

class CaretakerDto {
  @IsString() userId!: string;
  @IsEnum(JurisdictionLevel) level!: JurisdictionLevel;
  @IsString() countryId!: string;
  @IsOptional() @IsString() adminAreaId?: string;
  @IsOptional() @IsString() localityId?: string;
  @IsString() @IsNotEmpty() @MaxLength(2000) justification!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) termDays?: number;
}

class AppointDto {
  @IsString() userId!: string;
  @IsEnum(JurisdictionLevel) level!: JurisdictionLevel;
  @IsString() countryId!: string;
  @IsOptional() @IsString() adminAreaId?: string;
  @IsOptional() @IsString() localityId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3650) termDays?: number;
}

class CharterDraftDto {
  @IsString() @MaxLength(200) title!: string;
  @IsString() @IsNotEmpty() body!: string;
  @IsNotEmpty() articles!: CharterArticle[];
  @IsOptional() @IsDateString() effectiveAt?: string;
  @IsOptional() @IsString() @MaxLength(500) changeNote?: string;
}

class CharterUpdateDto {
  @IsOptional() @IsString() @MaxLength(200) title?: string;
  @IsOptional() @IsString() body?: string;
  @IsOptional() articles?: CharterArticle[];
  @IsOptional() @IsDateString() effectiveAt?: string;
  @IsOptional() @IsString() @MaxLength(500) changeNote?: string;
}

class PublishDto {
  @IsOptional() @IsDateString() effectiveAt?: string;
}

class DecideAmendmentDto {
  @IsBoolean() approved!: boolean;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @IsOptional() @IsDateString() effectiveAt?: string;
}

class AmendmentsQuery {
  @IsOptional() @IsEnum(AmendmentStatus) status?: AmendmentStatus;
}

class PolicyDto {
  @IsString() @MaxLength(120) key!: string;
  @IsString() @MaxLength(20) articleRef!: string;
  @IsString() @MaxLength(200) title!: string;
  @IsString() @MaxLength(2000) description!: string;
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
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) take?: number;
  @IsOptional() @IsString() cursor?: string;
}

class ComplaintsQuery {
  @IsOptional() @IsIn(['FILED', 'UNDER_REVIEW', 'AWAITING_RESPONSE', 'SUBSTANTIATED', 'DISMISSED', 'ESCALATED'])
  status?: ComplaintStatus;
  @IsOptional() @IsString() commissionId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) take?: number;
}

class DecideComplaintDto {
  @IsIn(['SUBSTANTIATED', 'DISMISSED', 'ESCALATED']) outcome!: 'SUBSTANTIATED' | 'DISMISSED' | 'ESCALATED';
  @IsString() @IsNotEmpty() @MaxLength(2000) note!: string;
}

class ReviewSuspensionDto {
  @IsIn(['REINSTATED', 'UPHELD']) outcome!: 'REINSTATED' | 'UPHELD';
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

class OverrideDto {
  @IsString() @IsNotEmpty() @MaxLength(2000) reason!: string;
  /** Charter policy/article the intervention is authorized under. */
  @IsString() @IsNotEmpty() @MaxLength(200) policyRef!: string;
}

class PetitionsQuery {
  @IsOptional() @IsIn(['COLLECTING', 'QUALIFIED', 'LAPSED', 'COMPLETED'])
  status?: 'COLLECTING' | 'QUALIFIED' | 'LAPSED' | 'COMPLETED';
  @IsOptional() @IsString() commissionId?: string;
}

class GovernanceAuditQuery {
  @IsOptional() @IsString() @MaxLength(120) action?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) take?: number;
  @IsOptional() @IsString() cursor?: string;
}

/**
 * Electoral administration — every route is ELECTORAL-gated. This is the
 * ONLY write path to elections and commissions; sheriffs never reach it.
 */
class AssistAnnouncementDto {
  @IsIn(['nominations', 'voting', 'results']) phase!: 'nominations' | 'voting' | 'results';
}

@ApiTags('governance-admin')
@ApiBearerAuth()
@UseGuards(GovernanceFlagGuard)
@Controller({ path: 'governance/admin', version: '1' })
export class GovernanceAdminController {
  constructor(
    private readonly elections: ElectionsService,
    private readonly charter: CharterService,
    private readonly commissionSvc: CommissionsService,
    private readonly accountability: AccountabilityService,
    private readonly assistant: GovernanceAssistantService,
    private readonly monitoringSvc: GovernanceMonitoringService,
  ) {}

  @Post('elections')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Schedule a community election — created as an unpublished draft' })
  schedule(@CurrentUser() user: User, @Body() dto: ScheduleElectionDto) {
    return this.elections.schedule({ id: user.id, role: user.role }, {
      level: dto.level, countryId: dto.countryId,
      adminAreaId: dto.adminAreaId, localityId: dto.localityId,
      seats: dto.seats,
      nominationsOpenAt: new Date(dto.nominationsOpenAt),
      nominationsCloseAt: new Date(dto.nominationsCloseAt),
      votingOpenAt: new Date(dto.votingOpenAt),
      votingCloseAt: new Date(dto.votingCloseAt),
      name: dto.name, description: dto.description,
      votingMethod: dto.votingMethod, minParticipation: dto.minParticipation,
      tieBreak: dto.tieBreak, termDays: dto.termDays,
      challengeWindowHours: dto.challengeWindowHours,
      voterRules: dto.voterRules, candidateRules: dto.candidateRules,
    });
  }

  @Post('elections/:id/publish')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Publish a scheduled draft — the public announcement; sweep advances published only' })
  publishElection(@CurrentUser() user: User, @Param('id') id: string) {
    return this.elections.publish({ id: user.id, role: user.role }, id);
  }

  @Patch('elections/:id')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Amend election design while SCHEDULED — audited; published changes notify followers' })
  amend(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: AmendElectionDto) {
    return this.elections.amend({ id: user.id, role: user.role }, id, {
      ...dto,
      nominationsOpenAt: dto.nominationsOpenAt ? new Date(dto.nominationsOpenAt) : undefined,
      nominationsCloseAt: dto.nominationsCloseAt ? new Date(dto.nominationsCloseAt) : undefined,
      votingOpenAt: dto.votingOpenAt ? new Date(dto.votingOpenAt) : undefined,
      votingCloseAt: dto.votingCloseAt ? new Date(dto.votingCloseAt) : undefined,
    });
  }

  @Post('elections/:id/cancel')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Cancel an election before certification' })
  cancel(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.elections.cancel({ id: user.id, role: user.role }, id, dto.reason, dto.reviewerId);
  }

  @Get('elections/:id/verification')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Pre-certification integrity report — recount, digest, participation, ballots, quorum' })
  async verification(@CurrentUser() user: User, @Param('id') id: string) {
    const election = await this.elections.getElection(id);
    return this.elections.verificationReport(election, { id: user.id, role: user.role });
  }

  @Post('elections/:id/certify')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Certify a frozen tally — mints sheriff commissions' })
  certify(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ReviewerDto) {
    return this.elections.certify({ id: user.id, role: user.role }, id, dto.reviewerId);
  }

  @Post('candidacies/:id/disqualify')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Disqualify a candidacy (reason required, audited)' })
  disqualify(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.elections.disqualify({ id: user.id, role: user.role }, id, dto.reason);
  }

  @Post('challenges/:id/decide')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Decide an election challenge — uphold cancels the election' })
  decideChallenge(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: DecideChallengeDto) {
    return this.elections.decideChallenge({ id: user.id, role: user.role }, id, { upheld: dto.upheld, note: dto.note, reviewerId: dto.reviewerId });
  }

  @Post('elections/:id/override')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Exceptional override — Global Admin only; voids the election, record preserved' })
  override(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: OverrideDto) {
    return this.elections.override({ id: user.id, role: user.role }, id, {
      reason: dto.reason, policyRef: dto.policyRef,
    });
  }

  @Get('overrides')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Override register — every exceptional intervention, with full state snapshots' })
  overrides(@Query('electionId') electionId?: string) {
    return this.elections.listOverrides(electionId);
  }

  @Get('petitions')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Recall petition register — oversight view (counts, never signer identities)' })
  petitions(@Query() q: PetitionsQuery) {
    return this.accountability.listPetitions({ status: q.status, commissionId: q.commissionId });
  }

  @Get('monitoring')
  @Roles(...SHERIFF_OVERSIGHT)
  @ApiOperation({ summary: 'Operational monitoring — elections, commissions, integrity signals, queues, outbox health' })
  monitoring() {
    return this.monitoringSvc.overview();
  }

  @Get('audit')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Electoral audit history — the governance.* audit slice' })
  audit(@Query() q: GovernanceAuditQuery) {
    return this.elections.governanceAudit({ action: q.action, take: q.take, cursor: q.cursor });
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
    return this.elections.appoint({ id: user.id, role: user.role }, dto);
  }

  @Post('commissions/:id/suspend')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Suspend a commission — authority stops instantly' })
  suspend(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.elections.setCommissionStatus({ id: user.id, role: user.role }, id, 'SUSPENDED', dto.reason, dto.reviewerId);
  }

  @Post('commissions/:id/revoke')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'Revoke a commission — permanent, reason required' })
  revoke(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.elections.setCommissionStatus({ id: user.id, role: user.role }, id, 'REVOKED', dto.reason, dto.reviewerId);
  }

  // --------------------------- accountability — complaints, recall, review

  @Get('complaints')
  @Roles(...SHERIFF_OVERSIGHT)
  @ApiOperation({ summary: 'Complaint queue — full case files incl. evidence (reviewer-side only)' })
  complaints(@Query() q: ComplaintsQuery) {
    return this.accountability.listComplaints(q);
  }

  @Post('complaints/:id/claim')
  @Roles(...SHERIFF_OVERSIGHT)
  @ApiOperation({ summary: 'Claim a complaint for review — complainant and accused are structurally barred' })
  claimComplaint(@CurrentUser() user: User, @Param('id') id: string) {
    return this.accountability.claimComplaint({ id: user.id, role: user.role }, id);
  }

  @Post('complaints/:id/request-response')
  @Roles(...SHERIFF_OVERSIGHT)
  @ApiOperation({ summary: 'Open the accused’s response channel — an investigative step, not a verdict' })
  requestResponse(@CurrentUser() user: User, @Param('id') id: string) {
    return this.accountability.requestResponse({ id: user.id, role: user.role }, id);
  }

  @Post('complaints/:id/decide')
  @Roles(...SHERIFF_OVERSIGHT)
  @ApiOperation({ summary: 'Decide a complaint — substantiated/dismissed/escalated; independence re-verified' })
  decideComplaint(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: DecideComplaintDto) {
    return this.accountability.decideComplaint({ id: user.id, role: user.role }, id, {
      outcome: dto.outcome, note: dto.note,
    });
  }

  @Post('commissions/:id/review-suspension')
  @Roles(...SHERIFF_OVERSIGHT)
  @ApiOperation({ summary: 'Review a suspension — the suspender never reviews their own intervention' })
  reviewSuspension(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ReviewSuspensionDto) {
    return this.accountability.reviewSuspension({ id: user.id, role: user.role }, id, {
      outcome: dto.outcome, note: dto.note,
    });
  }

  @Post('commissions/caretaker')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Exceptional caretaker appointment — Global Admin only, short-termed, publicly flagged' })
  caretaker(@CurrentUser() user: User, @Body() dto: CaretakerDto) {
    return this.commissionSvc.appointCaretaker({ id: user.id, role: user.role }, dto);
  }

  // ---- Civic Charter — constitutional tier: PLATFORM-gated, not ELECTORAL.

  @Get('charter/versions')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'All charter versions incl. drafts' })
  charterVersions() {
    return this.charter.listVersions();
  }

  @Get('charter/versions/:id')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Full charter version incl. draft articles' })
  charterVersion(@Param('id') id: string) {
    return this.charter.getVersionById(id);
  }

  @Post('charter/versions')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Draft a new charter version' })
  createDraft(@CurrentUser() user: User, @Body() dto: CharterDraftDto) {
    return this.charter.createDraft(user.id, {
      title: dto.title, body: dto.body, articles: dto.articles,
      effectiveAt: dto.effectiveAt ? new Date(dto.effectiveAt) : undefined,
      changeNote: dto.changeNote,
    });
  }

  @Patch('charter/versions/:id')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Edit a draft — published versions are immutable' })
  updateDraft(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: CharterUpdateDto) {
    return this.charter.updateDraft(user.id, id, {
      title: dto.title, body: dto.body, articles: dto.articles,
      effectiveAt: dto.effectiveAt ? new Date(dto.effectiveAt) : undefined,
      changeNote: dto.changeNote,
    });
  }

  @Post('charter/versions/:id/publish')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Publish a draft — supersedes the current charter' })
  publish(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: PublishDto) {
    return this.charter.publish(user.id, id, dto.effectiveAt ? new Date(dto.effectiveAt) : undefined);
  }

  @Get('charter/amendments')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Amendment queue' })
  amendments(@Query() q: AmendmentsQuery) {
    return this.charter.listAmendments(q.status);
  }

  @Post('charter/amendments/:id/decide')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Decide an amendment — approval publishes a new version' })
  decideAmendment(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: DecideAmendmentDto) {
    return this.charter.decideAmendment(user.id, id, {
      approved: dto.approved, note: dto.note,
      effectiveAt: dto.effectiveAt ? new Date(dto.effectiveAt) : undefined,
    });
  }

  @Get('policies')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Full policy registry incl. retired' })
  policies() {
    return this.charter.listAllPolicies();
  }

  @Post('policies')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Register a machine-enforceable provision (key ↔ article link)' })
  registerPolicy(@CurrentUser() user: User, @Body() dto: PolicyDto) {
    return this.charter.registerPolicy(user.id, dto);
  }

  @Post('policies/:id/retire')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Retire a policy provision' })
  retirePolicy(@CurrentUser() user: User, @Param('id') id: string) {
    return this.charter.retirePolicy(user.id, id);
  }

  // ---- AI assistant (PROMPT 19) — advisory payloads only. The service
  // re-checks the electoral role for defense in depth; nothing here can
  // certify, disqualify or decide.

  @Get('assist/elections/:id/brief')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'AI election brief — activity, missing config, voting signals, challenges, certification checklist (advisory)' })
  assistElectionBrief(@CurrentUser() user: User, @Param('id') id: string) {
    return this.assistant.electionBrief(user, id);
  }

  @Get('assist/elections/:id/candidacies')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'AI candidacy summaries — flags for human eligibility review, never a decision' })
  assistCandidacies(@CurrentUser() user: User, @Param('id') id: string) {
    return this.assistant.candidacySummaries(user, id);
  }

  @Post('assist/elections/:id/announcement')
  @Roles(...ELECTORAL)
  @ApiOperation({ summary: 'AI-drafted election announcement — text only; posting is the admin’s act' })
  assistAnnouncement(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: AssistAnnouncementDto) {
    return this.assistant.draftAnnouncement(user, id, { phase: dto.phase });
  }
}
