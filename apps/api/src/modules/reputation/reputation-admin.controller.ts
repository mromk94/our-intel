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
import type { ChampionPeriodKind, LeaderboardCategory, LeaderboardPeriod, LeaderboardScope, Prisma, ReputationFlagStatus, User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { MODERATION, TRUST_SAFETY } from '../../common/auth/staff-roles';
import type { RewardRule } from '../../common/ledger';
import type { StandingCriteria } from '../../common/standing';
import { BadgesService } from './badges.service';
import { CampaignsService } from './campaigns.service';
import { IntegrityService } from './integrity.service';
import { ChampionsService } from './champions.service';
import { HeritageService } from './heritage.service';
import { LeaderboardsService } from './leaderboards.service';
import { RanksService, type RankCriteria } from './ranks.service';
import { ReputationService } from './reputation.service';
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
  constructor(
    private readonly rewards: RewardsService,
    private readonly ranks: RanksService,
    private readonly badges: BadgesService,
    private readonly leaderboards: LeaderboardsService,
    private readonly champions: ChampionsService,
    private readonly heritage: HeritageService,
    private readonly campaigns: CampaignsService,
    private readonly integrity: IntegrityService,
    private readonly reputation: ReputationService,
  ) {}

  // ---- console overview / analytics / audit -------------------------------

  @Get('overview')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'ANALYST', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Headline reputation-economy metrics for the console overview' })
  overview() {
    return this.reputation.overview();
  }

  @Get('transactions')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'ANALYST', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Paged point-ledger browser across all members' })
  adminTransactions(
    @Query('userId') userId?: string,
    @Query('type') type?: string,
    @Query('page') page?: string,
    @Query('take') take?: string,
  ) {
    return this.reputation.adminTransactions({
      userId, type,
      page: page ? parseInt(page, 10) : undefined,
      take: take ? parseInt(take, 10) : undefined,
    });
  }

  @Get('audit')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'ANALYST', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Reputation-domain audit history — actor, action, target, prev/next' })
  audit(
    @Query('action') action?: string,
    @Query('actorId') actorId?: string,
    @Query('page') page?: string,
    @Query('take') take?: string,
  ) {
    return this.reputation.audit({
      action, actorId,
      page: page ? parseInt(page, 10) : undefined,
      take: take ? parseInt(take, 10) : undefined,
    });
  }

  @Get('analytics')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'ANALYST', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Aggregate performance — 30d trends from real data only' })
  analytics() {
    return this.reputation.analytics();
  }

  // ---- system-wide configuration ------------------------------------------

  @Get('visibility')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'ANALYST', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Public visibility gates — boards / champions / campaigns' })
  visibility() {
    return this.reputation.visibility();
  }

  @Put('visibility')
  @Roles('PLATFORM_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({
    summary: 'Set public visibility gates — system-wide settings, PLATFORM-tier only (audited)',
  })
  updateVisibility(@CurrentUser() admin: User, @Body() patch: Record<string, unknown>) {
    return this.reputation.updateVisibility(admin, patch ?? {});
  }

  @Get('leaderboard-periods')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'ANALYST', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Which leaderboard periods are enabled for compute' })
  leaderboardPeriods() {
    return this.reputation.leaderboardPeriods();
  }

  @Put('leaderboard-periods')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Enable/disable leaderboard periods (audited)' })
  updateLeaderboardPeriods(@CurrentUser() admin: User, @Body() patch: Record<string, unknown>) {
    return this.reputation.updateLeaderboardPeriods(admin, patch ?? {});
  }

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
  @Roles('PLATFORM_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Manual balance correction — an audited ADMIN_CORRECTION ledger entry' })
  correct(
    @CurrentUser() admin: User,
    @Body() dto: { userId: string; amount: number; reason: string },
  ) {
    return this.rewards.adminCorrection(admin, dto);
  }

  // ---- civic ranks ---------------------------------------------------------

  @Get('ranks')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'ANALYST', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Full rank catalogue including disabled tiers' })
  rankCatalogue() {
    return this.ranks.catalogue();
  }

  @Post('ranks')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a rank configuration (audited)' })
  createRank(
    @CurrentUser() admin: User,
    @Body()
    dto: {
      key: string; name: string; description?: string; position: number;
      criteria: RankCriteria; icon?: string; artwork?: string; accent?: string;
      publicVisible?: boolean;
    },
  ) {
    return this.ranks.createRank(admin, dto);
  }

  @Put('ranks/:key')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({
    summary:
      'Edit a rank — criteria changes bump the version and apply to future ' +
      'awards only; earned holdings are never rewritten',
  })
  updateRank(@CurrentUser() admin: User, @Param('key') key: string, @Body() dto: {
    name?: string; description?: string; criteria?: RankCriteria;
    icon?: string; artwork?: string; accent?: string;
    publicVisible?: boolean; active?: boolean;
  }) {
    return this.ranks.updateRank(admin, key, dto);
  }

  @Get('ranks/:key/impact')
  @Roles(...MODERATION, 'ANALYST', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Holder counts + status distribution — review before changing a tier' })
  rankImpact(@Param('key') key: string) {
    return this.ranks.impact(key);
  }

  @Get('ranks/:key/preview')
  @Roles(...MODERATION, 'ANALYST', 'SUPPORT_AGENT', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Preview a specific user\'s qualification against a rank' })
  rankPreview(@Param('key') key: string, @Query('userId') userId: string) {
    if (!userId) throw new ForbiddenException('userId is required');
    return this.ranks.preview(userId, key);
  }

  @Post('holdings/:id/revoke')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Documented-review revocation — the only path that removes a rank (audited)' })
  revokeHolding(@CurrentUser() admin: User, @Param('id') id: string, @Body() dto: { reason?: string }) {
    return this.ranks.revoke(admin, id, dto.reason ?? '');
  }

  // ---- achievement badges ----------------------------------------------------

  @Get('badges')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'ANALYST', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Full badge catalogue including inactive definitions' })
  badgeCatalogue() {
    return this.badges.catalogue(false);
  }

  @Post('badges')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a badge definition (audited)' })
  createBadge(
    @CurrentUser() admin: User,
    @Body()
    dto: {
      key: string; name: string; description?: string; category: string;
      artwork?: Prisma.InputJsonValue; criteria?: StandingCriteria;
      issuingAuthority?: string; countryId?: string; uniqueTitle?: boolean;
      allowMultiple?: boolean; expiresAfterDays?: number;
      activeFrom?: string; activeTo?: string;
      publicVisible?: boolean; revealRevoked?: boolean;
    },
  ) {
    return this.badges.createBadge(admin, dto);
  }

  @Put('badges/:key')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({
    summary:
      'Edit a badge — criteria changes bump the version and apply to ' +
      'future awards only; earned awards are never rewritten',
  })
  updateBadge(@CurrentUser() admin: User, @Param('key') key: string, @Body() dto: {
    name?: string; description?: string; category?: string;
    artwork?: Prisma.InputJsonValue; criteria?: StandingCriteria;
    issuingAuthority?: string; countryId?: string | null;
    uniqueTitle?: boolean; allowMultiple?: boolean;
    expiresAfterDays?: number | null; activeFrom?: string | null;
    activeTo?: string | null; publicVisible?: boolean;
    revealRevoked?: boolean; active?: boolean;
  }) {
    return this.badges.updateBadge(admin, key, dto);
  }

  @Post('badges/:key/award')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({
    summary:
      'Manual special-recognition award — audited, reason required, ' +
      'self-award impossible',
  })
  awardBadge(
    @CurrentUser() admin: User,
    @Param('key') key: string,
    @Body() dto: { userId: string; reason: string; countryId?: string },
  ) {
    return this.badges.grant(admin, { badgeKey: key, ...dto });
  }

  @Get('badges/:key/preview')
  @Roles(...MODERATION, 'ANALYST', 'SUPPORT_AGENT', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Preview a specific user\'s qualification against a badge' })
  badgePreview(@Param('key') key: string, @Query('userId') userId: string) {
    if (!userId) throw new ForbiddenException('userId is required');
    return this.badges.preview(userId, key);
  }

  @Get('awards')
  @Roles(...MODERATION, 'ANALYST', 'SUPPORT_AGENT', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Award history across all badges — every status, issuer, reason' })
  awardHistory(@Query('badgeKey') badgeKey?: string) {
    return this.badges.awardHistory(badgeKey);
  }

  @Post('awards/:id/revoke')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Documented-review revocation — reason required, never exposed publicly' })
  revokeAward(@CurrentUser() admin: User, @Param('id') id: string, @Body() dto: { reason?: string }) {
    return this.badges.revoke(admin, id, dto.reason ?? '');
  }

  @Post('awards/expire')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Expiry sweep — ACTIVE awards past their window → EXPIRED' })
  expireAwards() {
    return this.badges.expireSweep();
  }

  // ---- leaderboards -------------------------------------------------------------

  @Post('leaderboards/compute')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Force-materialize a board snapshot now (ops + scheduled job entry point)' })
  computeBoard(@Body() dto: {
    category: LeaderboardCategory; period: LeaderboardPeriod;
    scope: LeaderboardScope; scopeId?: string;
  }) {
    return this.leaderboards.compute(dto);
  }

  @Get('leaderboards/runs')
  @Roles(...MODERATION, 'ANALYST', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Computation journal — when each board was materialized, entries written, duration' })
  boardRuns(@Query('limit') limit?: string) {
    return this.leaderboards.runs(limit ? parseInt(limit, 10) : 50);
  }

  // ---- community champions -----------------------------------------------------------

  @Post('champions/select')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({
    summary:
      'Run champion selection for a jurisdiction + period — idempotent ' +
      'per window (one champion per period, never overwritten)',
  })
  selectChampion(@Body() dto: {
    titleKey?: string; scope: LeaderboardScope; scopeId: string; periodKind?: ChampionPeriodKind;
  }) {
    return this.champions.select(dto);
  }

  @Post('champions/terms')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({
    summary:
      'Manual title award — audited, reason required, self-award forbidden, ' +
      'backdated awards marked',
  })
  grantChampion(@CurrentUser() admin: User, @Body() dto: {
    titleKey?: string; scope: LeaderboardScope; scopeId: string; userId: string;
    periodStart: string; periodEnd: string; reason: string;
  }) {
    return this.champions.grant(admin, dto);
  }

  @Post('champions/terms/:id/revoke')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Documented-review revocation — reason required, never exposed publicly' })
  revokeChampion(@CurrentUser() admin: User, @Param('id') id: string, @Body() dto: { reason?: string }) {
    return this.champions.revoke(admin, id, dto.reason ?? '');
  }

  @Post('champions/sweep')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Clock sweep — UPCOMING→ACTIVE, ACTIVE→COMPLETED' })
  championSweep() {
    return this.champions.sweep();
  }

  @Get('champions/terms')
  @Roles(...MODERATION, 'ANALYST', 'SUPPORT_AGENT', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Term history — filter by jurisdiction + status' })
  championTerms(
    @Query('scope') scope?: LeaderboardScope,
    @Query('scopeId') scopeId?: string,
    @Query('status') status?: string,
  ) {
    return this.champions.terms({ scope, scopeId, status });
  }

  // ---- civic heritage programme ---------------------------------------------------

  @Get('heritage/programmes')
  @Roles(...MODERATION, 'ANALYST', 'SUPPORT_AGENT', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'All programmes incl. inactive, with localization review states' })
  heritageList() {
    return this.heritage.adminList();
  }

  @Post('heritage/programmes')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a configurable programme (audited)' })
  heritageCreateProgramme(@CurrentUser() admin: User, @Body() dto: {
    key: string; category: string; name: string; description: string;
    completionBadgeKey?: string; activeFrom?: string; activeTo?: string; sortOrder?: number;
  }) {
    return this.heritage.createProgramme(admin, dto);
  }

  @Put('heritage/programmes/:key')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update programme — bumps version, never rewrites history (audited)' })
  heritageUpdateProgramme(@CurrentUser() admin: User, @Param('key') key: string, @Body() dto: {
    name?: string; description?: string; active?: boolean; sortOrder?: number;
    completionBadgeKey?: string | null; activeFrom?: string | null; activeTo?: string | null;
  }) {
    return this.heritage.updateProgramme(admin, key, dto);
  }

  @Post('heritage/programmes/:key/localizations')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({
    summary:
      'Upsert country cultural content — saved as DRAFT; only REVIEWED ' +
      'localizations are served. Sacred motifs/titles refused.',
  })
  heritageUpsertLocalization(@CurrentUser() admin: User, @Param('key') key: string, @Body() dto: {
    countryCode?: string | null; name: string; description: string;
    motif?: string | null; palette?: unknown;
  }) {
    return this.heritage.upsertLocalization(admin, key, dto);
  }

  @Post('heritage/localizations/:id/review')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve (REVIEWED) or reject cultural content — rejection needs a note (audited)' })
  heritageReviewLocalization(@CurrentUser() admin: User, @Param('id') id: string, @Body() dto: {
    status: 'REVIEWED' | 'REJECTED'; note?: string;
  }) {
    return this.heritage.reviewLocalization(admin, id, dto);
  }

  @Post('heritage/programmes/:key/missions')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a programme mission — safety note mandatory (audited)' })
  heritageCreateMission(@CurrentUser() admin: User, @Param('key') key: string, @Body() dto: {
    key: string; title: string; description: string; safetyNote: string;
    requirements: { contributionType: string; count: number; withinDays?: number; geoScoped?: boolean };
    sortOrder?: number;
  }) {
    return this.heritage.createMission(admin, key, dto);
  }

  @Put('heritage/missions/:id')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update a mission — safety note can never be emptied (audited)' })
  heritageUpdateMission(@CurrentUser() admin: User, @Param('id') id: string, @Body() dto: {
    title?: string; description?: string; safetyNote?: string;
    requirements?: { contributionType: string; count: number; withinDays?: number; geoScoped?: boolean };
    active?: boolean; sortOrder?: number;
  }) {
    return this.heritage.updateMission(admin, id, dto);
  }

  @Post('heritage/milestones')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create or update a community milestone (audited)' })
  heritageUpsertMilestone(@CurrentUser() admin: User, @Body() dto: {
    key: string; name?: string; description?: string; programmeKey?: string | null;
    scope?: string; countryCode?: string | null; contributionTypes?: string[]; threshold?: number;
  }) {
    return this.heritage.upsertMilestone(admin, dto);
  }

  @Post('heritage/milestones/sweep')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Recompute milestones from the ledger — crossing the threshold marks achieved + notifies contributors (scheduled-job entry point)' })
  heritageSweep() {
    return this.heritage.sweepMilestones();
  }

  @Post('heritage/spotlights')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Grant a contributor spotlight — public reason required (audited)' })
  heritageSpotlight(@CurrentUser() admin: User, @Body() dto: {
    userId: string; programmeKey?: string; period?: string; reason: string;
  }) {
    return this.heritage.spotlight(admin, dto);
  }

  // ---- civic campaigns ---------------------------------------------------------

  @Get('campaigns')
  @Roles(...MODERATION, 'ANALYST', 'SUPPORT_AGENT', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'All campaigns incl. drafts and unlisted, with entry/award counts' })
  campaignList() {
    return this.campaigns.adminList();
  }

  @Post('campaigns')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a campaign — jurisdiction resolved server-side (audited)' })
  campaignCreate(@CurrentUser() admin: User, @Body() dto: {
    key: string; type: string; name: string; description: string;
    scope?: string; countryId?: string; adminAreaId?: string; localityId?: string;
    startsAt: string; endsAt: string;
    eligibility?: { minTrust?: string; minAccountDays?: number; minQualifyingContributions?: number };
    scoring?: { types?: string[] };
    pointMultiplier?: number; rankBy?: string; winnerCount?: number;
    winnerBadgeKey?: string; participantBadgeKey?: string; visibility?: string;
  }) {
    return this.campaigns.create(admin, dto as never);
  }

  @Put('campaigns/:key')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Edit a live-configurable campaign — finished campaigns are immutable history (audited)' })
  campaignUpdate(@CurrentUser() admin: User, @Param('key') key: string, @Body() dto: Record<string, unknown>) {
    return this.campaigns.update(admin, key, dto);
  }

  @Post('campaigns/:key/transition')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Guarded lifecycle transition — COMPLETED writes the immutable winners archive (audited)' })
  campaignTransition(@CurrentUser() admin: User, @Param('key') key: string, @Body() dto: { to: string }) {
    return this.campaigns.transition(admin, key, dto.to);
  }

  @Post('campaigns/:key/compute')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Force-materialize campaign standings now (ops + scheduled job entry point)' })
  campaignCompute(@Param('key') key: string) {
    return this.campaigns.compute(key);
  }

  @Post('campaigns/sweep')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Clock sweep — SCHEDULED→ACTIVE, ACTIVE→COMPLETED with awards (scheduled-job entry point)' })
  campaignSweep() {
    return this.campaigns.sweep();
  }

  // ---- integrity engine ---------------------------------------------------------

  @Get('integrity/signals')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Automated signal queue enriched with each account\u2019s current risk level — advisory only' })
  integritySignals(@Query('status') status?: string) {
    return this.integrity.listSignals(status);
  }

  @Post('integrity/scan')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Run all detectors over recent platform data — flags only, never punishment' })
  integrityScan() {
    return this.integrity.scan();
  }

  @Post('integrity/assess/:userId')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Compute + persist a user\u2019s integrity assessment (updates the deferred-award gate)' })
  integrityAssess(@Param('userId') userId: string) {
    return this.integrity.assess(userId);
  }

  @Get('integrity/assessments/:userId')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Versioned risk-assessment history for one account' })
  integrityAssessmentHistory(@Param('userId') userId: string) {
    return this.integrity.assessmentHistory(userId);
  }

  @Get('integrity/holds')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Deferred reward queue — awards waiting for review or auto-release' })
  integrityHolds(@Query('status') status?: string) {
    return this.integrity.listHolds(status);
  }

  @Post('integrity/holds/:id/release')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Release a deferred award — posts the held points idempotently (audited)' })
  integrityRelease(@CurrentUser() admin: User, @Param('id') id: string) {
    return this.integrity.releaseHold(admin, id);
  }

  @Post('integrity/holds/:id/deny')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Deny a deferred award — the points never post (audited, note required)' })
  integrityDeny(@CurrentUser() admin: User, @Param('id') id: string, @Body() dto: { note?: string }) {
    return this.integrity.denyHold(admin, id, dto.note ?? '');
  }

  @Post('integrity/holds/sweep')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Auto-release every hold past its release deadline (scheduled-job entry point)' })
  integrityHoldSweep() {
    return this.integrity.sweepHolds();
  }

  @Get('integrity/violations')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Confirmed violations — the human-decision layer, incl. appeal outcomes' })
  integrityViolations(@Query('state') state?: string) {
    return this.integrity.listViolations(state);
  }

  @Post('integrity/violations')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({
    summary:
      'Confirm a violation — the only path from signal to consequence. Applies ' +
      'compensating reversals, resolves matching flags, notifies the member, ' +
      'recalculates trust + rank (audited)',
  })
  integrityConfirm(@CurrentUser() admin: User, @Body() dto: {
    userId: string; kind: string; note: string; severity?: string;
    contributionIds?: string[]; flagIds?: string[];
  }) {
    return this.integrity.confirmViolation(admin, dto);
  }

  @Get('integrity/appeals')
  @Roles(...MODERATION, 'SUPPORT_AGENT', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Integrity appeals awaiting independent decision' })
  integrityAppeals(@Query('status') status?: string) {
    return this.integrity.listAppeals(status);
  }

  @Post('integrity/appeals/:id/decide')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Decide an integrity appeal — OVERTURNED restores reversed points via compensating entry (audited)' })
  integrityDecide(@CurrentUser() admin: User, @Param('id') id: string, @Body() dto: { outcome?: string; note?: string }) {
    const outcome = dto.outcome?.toUpperCase();
    if (outcome !== 'UPHELD' && outcome !== 'OVERTURNED' && outcome !== 'MODIFIED') {
      throw new ForbiddenException('outcome must be UPHELD, OVERTURNED or MODIFIED');
    }
    return this.integrity.decideAppeal(admin, id, outcome, dto.note ?? '');
  }

  @Get('integrity/config')
  @Roles(...MODERATION, 'ANALYST', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Detector thresholds + scoring weights (integrity:scoring rule, merged over defaults)' })
  integrityConfig() {
    return this.integrity.config();
  }

  @Put('integrity/config')
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update detector thresholds / scoring weights (audited)' })
  integrityConfigUpdate(@CurrentUser() admin: User, @Body() dto: Record<string, unknown>) {
    return this.integrity.updateConfig(admin, dto as never);
  }
}
