import { BadRequestException, Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { LeaderboardCategory, LeaderboardPeriod, LeaderboardScope } from '@prisma/client';
import { Public } from '../../common/auth/public.decorator';
import { ArchiveService } from './archive.service';

/**
 * Public recognition archive — the community's historical record.
 * Every route is token-optional; payloads are public-safe by construction.
 */
@ApiTags('archive')
@Controller({ path: 'reputation/archive', version: '1' })
export class ArchiveController {
  constructor(private readonly archive: ArchiveService) {}

  @Public()
  @Get('jurisdictions')
  @ApiOperation({ summary: 'Countries holding archived recognition (champions / closed campaigns)' })
  jurisdictions() {
    return this.archive.jurisdictions();
  }

  @Public()
  @Get('champions')
  @ApiOperation({ summary: 'Current + previous champions for a jurisdiction — honours visibility gates' })
  champions(@Query('scope') scope: LeaderboardScope, @Query('scopeId') scopeId: string) {
    if (!scope || !scopeId) throw new BadRequestException('scope and scopeId are required');
    return this.archive.championsFor(scope, scopeId);
  }

  @Public()
  @Get('board')
  @ApiOperation({
    summary:
      'A public board snapshot — opt-out + identity masking + integrity + visibility gates apply',
  })
  board(
    @Query('category') category: LeaderboardCategory,
    @Query('period') period: LeaderboardPeriod = 'MONTHLY',
    @Query('scope') scope: LeaderboardScope = 'GLOBAL',
    @Query('scopeId') scopeId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.archive.board({
      category, period, scope, scopeId,
      page: page ? parseInt(page, 10) : 1,
      pageSize: pageSize ? parseInt(pageSize, 10) : 25,
    });
  }

  @Public()
  @Get('community')
  @ApiOperation({
    summary:
      'A jurisdiction\'s community standing — champions, board preview, ' +
      'milestones + aggregate contribution summary (public-safe counts only)',
  })
  community(@Query('scope') scope: LeaderboardScope, @Query('scopeId') scopeId: string) {
    if (!scope || !scopeId) throw new BadRequestException('scope and scopeId are required');
    return this.archive.community(scope, scopeId);
  }

  @Public()
  @Get('ranks')
  @ApiOperation({ summary: 'Civic rank catalogue + aggregate distribution — no individual rows' })
  ranks() {
    return this.archive.rankDistribution();
  }

  @Public()
  @Get('milestones')
  @ApiOperation({ summary: 'Community milestones — achieved entries are permanent public record' })
  milestones() {
    return this.archive.milestones();
  }

  @Public()
  @Get('campaigns')
  @ApiOperation({ summary: 'Seasonal award winners — the immutable campaign archive' })
  campaigns() {
    return this.archive.seasonalWinners();
  }

  @Public()
  @Get('heritage')
  @ApiOperation({ summary: 'Heritage achievements — spotlights + mission completion counts' })
  heritage() {
    return this.archive.heritageAchievements();
  }

  @Public()
  @Get('badges')
  @ApiOperation({ summary: 'Public badge catalogue' })
  badges() {
    return this.archive.badgeShelf();
  }

  @Public()
  @Get('badges/:key/holders')
  @ApiOperation({ summary: 'Badge award holders + issue dates — historical record' })
  badgeHolders(@Param('key') key: string) {
    return this.archive.badgeHolders(key);
  }

  @Public()
  @Get('explained')
  @ApiOperation({ summary: 'How points, ranks, champions and history work — transparency copy' })
  explained() {
    return this.archive.explained();
  }
}
