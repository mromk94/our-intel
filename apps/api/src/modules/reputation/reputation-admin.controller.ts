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
import { ChampionsService } from './champions.service';
import { LeaderboardsService } from './leaderboards.service';
import { RanksService, type RankCriteria } from './ranks.service';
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
  ) {}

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
  @Roles(...TRUST_SAFETY, 'SUPER_ADMIN')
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
}
