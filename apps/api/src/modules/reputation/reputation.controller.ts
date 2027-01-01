import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { LeaderboardCategory, LeaderboardPeriod, LeaderboardScope, User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { BadgesService } from './badges.service';
import { CivicIdentityService } from './identity.service';
import { DashboardService } from './dashboard.service';
import { IntegrityService } from './integrity.service';
import { ChampionsService } from './champions.service';
import { LeaderboardsService } from './leaderboards.service';
import { ReputationService } from './reputation.service';
import { RanksService } from './ranks.service';
import { TrustService } from './trust.service';

@ApiTags('reputation')
@ApiBearerAuth()
@Controller({ path: 'reputation', version: '1' })
export class ReputationController {
  constructor(
    private readonly reputation: ReputationService,
    private readonly trust: TrustService,
    private readonly ranks: RanksService,
    private readonly badges: BadgesService,
    private readonly leaderboards: LeaderboardsService,
    private readonly champions: ChampionsService,
    private readonly identity: CivicIdentityService,
    private readonly dashboard: DashboardService,
    private readonly integrity: IntegrityService,
  ) {}

  // ---- integrity standing + appeals --------------------------------------------

  @Get('integrity/me')
  @ApiOperation({
    summary:
      'Your integrity standing — risk level, deferred rewards, appealable ' +
      'violations and appeal history (no detector internals)',
  })
  myIntegrity(@CurrentUser() user: User) {
    return this.integrity.myStatus(user.id);
  }

  @Post('integrity/appeals')
  @ApiOperation({
    summary:
      'Appeal a confirmed reputation violation — one appeal per violation, ' +
      'decided by an independent reviewer',
  })
  appealViolation(@CurrentUser() user: User, @Body() dto: { violationId: string; body: string }) {
    return this.integrity.appeal(user.id, dto.violationId, dto.body ?? '');
  }

  // ---- contribution dashboard -----------------------------------------------------

  @Get('dashboard')
  @ApiOperation({
    summary:
      'Your contribution dashboard — standing, next-rank progress, board ' +
      'positions, validation performance, badges, distinctions, activity + history',
  })
  myDashboard(@CurrentUser() user: User) {
    return this.dashboard.dashboard(user.id);
  }

  @Get('me/history')
  @ApiOperation({
    summary:
      'Your contribution history — activity, points, outcome, date, ' +
      'jurisdiction, reward explanation and reversal status',
  })
  myHistory(@CurrentUser() user: User, @Query('limit') limit?: string) {
    return this.dashboard.history(user.id, limit ? parseInt(limit, 10) : 50);
  }

  // ---- civic identity ------------------------------------------------------------

  @Get('identity/me')
  @ApiOperation({
    summary:
      'Your complete civic identity — rank, points, trust, stats, badges, ' +
      'distinctions, board positions, achievement timeline, benefits + prefs',
  })
  myIdentity(@CurrentUser() user: User) {
    return this.identity.mine(user.id);
  }

  @Put('me/identity-prefs')
  @ApiOperation({
    summary:
      'Civic-identity display prefs — show/hide points, badges, stats, ' +
      'distinctions and board positions; hide specific badges; pick a frame',
  })
  setIdentityPrefs(@CurrentUser() user: User, @Body() dto: Record<string, unknown>) {
    return this.identity.setPrefs(user.id, dto ?? {});
  }

  @Get('me')
  @ApiOperation({ summary: 'Your own reputation breakdown (raw category counts — not a public score)' })
  me(@CurrentUser() user: User) {
    return this.reputation.breakdown(user.id);
  }

  @Get('me/recent')
  @ApiOperation({ summary: 'Your recent reputation events' })
  recent(@CurrentUser() user: User, @Query('limit') limit?: string) {
    return this.reputation.recent(user.id, limit ? parseInt(limit, 10) : 50);
  }

  @Get('me/account')
  @ApiOperation({ summary: 'Your reputation account — projected balance, counters, streak (derived, not authoritative)' })
  account(@CurrentUser() user: User) {
    return this.reputation.account(user.id);
  }

  @Get('me/contributions')
  @ApiOperation({ summary: 'Your evaluated contribution ledger' })
  contributions(@CurrentUser() user: User, @Query('limit') limit?: string) {
    return this.reputation.contributions(user.id, limit ? parseInt(limit, 10) : 50);
  }

  @Get('me/transactions')
  @ApiOperation({ summary: 'Your point ledger — the signed entries your balance is built from' })
  transactions(@CurrentUser() user: User, @Query('limit') limit?: string) {
    return this.reputation.transactions(user.id, limit ? parseInt(limit, 10) : 50);
  }

  @Get('me/trust')
  @ApiOperation({
    summary:
      'Your reliability classification — label, score, provisional flag, ' +
      'plain-language factors and the human review path',
  })
  myTrust(@CurrentUser() user: User) {
    return this.trust.explain(user.id);
  }

  @Get('me/rank')
  @ApiOperation({
    summary:
      'Your civic rank — evaluates eligibility and promotes when a higher ' +
      'tier is now satisfied (achievements are permanent)',
  })
  async myRank(@CurrentUser() user: User) {
    await this.ranks.promoteIfEligible(user.id);
    const [evaluation, history] = await Promise.all([
      this.ranks.evaluate(user.id),
      this.ranks.history(user.id),
    ]);
    return { eligible: evaluation.eligible, breakdown: evaluation.breakdown, history };
  }

  @Get('ranks')
  @ApiOperation({ summary: 'The civic rank catalogue — names, requirements, presentation metadata' })
  catalogue() {
    return this.ranks.catalogue(true);
  }

  @Get('me/badges')
  @ApiOperation({
    summary:
      'Your badge shelf — evaluates eligibility and awards newly-earned ' +
      'badges, then returns current + historical awards (period dates preserved)',
  })
  async myBadges(@CurrentUser() user: User) {
    await this.badges.awardIfEligible(user.id);
    return this.badges.mine(user.id);
  }

  @Get('badges')
  @ApiOperation({ summary: 'The published badge catalogue — artwork variants, categories, requirements' })
  badgeCatalogue() {
    return this.badges.catalogue();
  }

  @Get('badges/:key/holders')
  @ApiOperation({
    summary:
      'Current + former holders of a badge — former recognition dates stay ' +
      'visible; revocation reasons are never public',
  })
  badgeHolders(@Param('key') key: string) {
    return this.badges.holders(key);
  }

  // ---- leaderboards ------------------------------------------------------------

  @Get('leaderboards/:category')
  @ApiOperation({
    summary:
      'A leaderboard snapshot — paginated, scoped by geography, filtered ' +
      'by period. Served from computed snapshots (snapshotAt shows freshness)',
  })
  board(
    @Param('category') category: LeaderboardCategory,
    @Query('period') period: LeaderboardPeriod = 'MONTHLY',
    @Query('scope') scope: LeaderboardScope = 'GLOBAL',
    @Query('scopeId') scopeId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.leaderboards.board({
      category, period, scope, scopeId,
      page: page ? parseInt(page, 10) : 1,
      pageSize: pageSize ? parseInt(pageSize, 10) : 25,
    });
  }

  @Get('leaderboards/:category/me')
  @ApiOperation({ summary: 'Your position on a board — even mid-table' })
  myPosition(
    @CurrentUser() user: User,
    @Param('category') category: LeaderboardCategory,
    @Query('period') period: LeaderboardPeriod = 'MONTHLY',
    @Query('scope') scope: LeaderboardScope = 'GLOBAL',
    @Query('scopeId') scopeId?: string,
  ) {
    return this.leaderboards.position(user.id, { category, period, scope, scopeId });
  }

  @Get('me/leaderboard-prefs')
  @ApiOperation({ summary: 'Your public-ranking privacy prefs' })
  leaderboardPrefs(@CurrentUser() user: User) {
    return this.leaderboards.getPrefs(user.id);
  }

  @Put('me/leaderboard-prefs')
  @ApiOperation({
    summary:
      'Public-ranking privacy — opt out entirely, or appear under ' +
      'HANDLE | ALIAS | ANONYMOUS identity',
  })
  setLeaderboardPrefs(
    @CurrentUser() user: User,
    @Body() dto: { optOut?: boolean; identity?: string },
  ) {
    return this.leaderboards.setPrefs(user.id, dto ?? {});
  }

  // ---- community champions -------------------------------------------------------

  @Get('champions')
  @ApiOperation({
    summary:
      'A jurisdiction\'s champion wall — current title holder + previous ' +
      'champions with their recognition periods (permanently visible)',
  })
  championBoard(
    @Query('scope') scope: LeaderboardScope,
    @Query('scopeId') scopeId: string,
  ) {
    return this.champions.board(scope, scopeId);
  }

  @Get('me/championships')
  @ApiOperation({ summary: 'Your championship record — every term, permanently' })
  myChampionships(@CurrentUser() user: User) {
    return this.champions.mine(user.id);
  }
}
