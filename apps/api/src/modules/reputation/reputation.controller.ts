import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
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
  ) {}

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
}
