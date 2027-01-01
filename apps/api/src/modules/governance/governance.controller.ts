import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { GovernanceService } from './governance.service';

@ApiTags('governance')
@Controller({ path: 'governance', version: '1' })
export class GovernanceController {
  constructor(private readonly governance: GovernanceService) {}

  @Get('sheriff/mine')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Caller’s active sheriff commissions (none for ordinary users)' })
  mine(@CurrentUser() user: User) {
    return this.governance.mine(user.id);
  }
}
