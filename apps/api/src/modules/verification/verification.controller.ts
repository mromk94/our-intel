import { Body, Controller, Delete, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsString, MaxLength } from 'class-validator';
import { VerificationStatus, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { VerificationService } from './verification.service';

class DecisionDto {
  @IsEnum(VerificationStatus) toStatus!: VerificationStatus;
  @IsString() @MaxLength(1000) rationale!: string;
}

@ApiTags('verification')
@ApiBearerAuth()
@Controller({ path: 'verification', version: '1' })
export class VerificationController {
  constructor(private readonly verification: VerificationService) {}

  @Post('reports/:reportId/confirm')
  @ApiOperation({ summary: 'Confirm an observation (evidence-weighted, one per user)' })
  confirm(@CurrentUser() user: User, @Param('reportId') reportId: string) {
    return this.verification.confirm(user.id, reportId);
  }

  @Delete('reports/:reportId/confirm')
  @ApiOperation({ summary: 'Withdraw your confirmation' })
  unconfirm(@CurrentUser() user: User, @Param('reportId') reportId: string) {
    return this.verification.unconfirm(user.id, reportId);
  }

  @Post('reports/:reportId/decision')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOperation({ summary: 'Record a verification status transition (moderator)' })
  decide(@CurrentUser() user: User, @Param('reportId') reportId: string, @Body() dto: DecisionDto) {
    return this.verification.decide(user.id, reportId, dto.toStatus, dto.rationale);
  }
}
