import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ReputationService } from './reputation.service';
import { TrustService } from './trust.service';

@ApiTags('reputation')
@ApiBearerAuth()
@Controller({ path: 'reputation', version: '1' })
export class ReputationController {
  constructor(
    private readonly reputation: ReputationService,
    private readonly trust: TrustService,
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
}
