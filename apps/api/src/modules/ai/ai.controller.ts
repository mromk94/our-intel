import { Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { VERIFICATION } from '../../common/auth/staff-roles';
import { AiService } from './ai.service';

@ApiTags('ai')
@Controller({ path: 'ai', version: '1' })
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Get('health')
  @Public()
  @ApiOperation({ summary: 'AI engine reachability' })
  health() {
    return this.ai.engineHealth();
  }

  @Post('triage/:reportId')
  @ApiBearerAuth()
  @Roles(...VERIFICATION)
  @ApiOperation({ summary: 'Request AI triage of a report (assistive — never auto-verifies)' })
  triage(@CurrentUser() user: User, @Param('reportId') reportId: string) {
    return this.ai.requestTriage(user.id, reportId);
  }

  @Get('analysis/:reportId')
  @ApiBearerAuth()
  @Roles(...VERIFICATION)
  @ApiOperation({
    summary:
      'Advisory analysis: duplicates, classification, evidence comparison, suspicious flags, location consistency — suggestions only, never verdicts',
  })
  analyze(@Param('reportId') reportId: string) {
    return this.ai.analyze(reportId);
  }
}
