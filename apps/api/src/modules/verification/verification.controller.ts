import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ConfirmationType, ReviewStatus, VerificationStatus, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { VERIFICATION } from '../../common/auth/staff-roles';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { VerificationService } from './verification.service';

class ConfirmDto {
  @IsOptional() @IsEnum(ConfirmationType) type?: ConfirmationType;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

class DecisionDto {
  @IsEnum(VerificationStatus) toStatus!: VerificationStatus;
  @IsString() @MaxLength(1000) rationale!: string;
}

class AppealDto {
  @IsString() @MaxLength(1000) reason!: string;
}

class ResolveReviewDto {
  @IsIn(['APPROVED', 'REJECTED', 'ESCALATED']) status!: 'APPROVED' | 'REJECTED' | 'ESCALATED';
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

class ReviewQueueQueryDto extends CursorQueryDto {
  @IsOptional() @IsEnum(ReviewStatus) status?: ReviewStatus;
}

@ApiTags('verification')
@ApiBearerAuth()
@Controller({ path: 'verification', version: '1' })
export class VerificationController {
  constructor(private readonly verification: VerificationService) {}

  @Post('reports/:reportId/confirm')
  @ApiOperation({
    summary: 'Evidence-weighted confirmation (one per user — type carries the proof value)',
  })
  confirm(@CurrentUser() user: User, @Param('reportId') reportId: string, @Body() dto: ConfirmDto) {
    return this.verification.confirm(user.id, reportId, dto);
  }

  @Delete('reports/:reportId/confirm')
  @ApiOperation({ summary: 'Withdraw your confirmation' })
  unconfirm(@CurrentUser() user: User, @Param('reportId') reportId: string) {
    return this.verification.unconfirm(user.id, reportId);
  }

  @Post('reports/:reportId/decision')
  @Roles(...VERIFICATION)
  @ApiOperation({ summary: 'Record a verification status transition (moderator)' })
  decide(@CurrentUser() user: User, @Param('reportId') reportId: string, @Body() dto: DecisionDto) {
    return this.verification.decide(user.id, reportId, dto.toStatus, dto.rationale);
  }

  @Get('reports/:reportId/explain')
  @Public()
  @ApiOperation({ summary: 'Why this report carries its verification status — plain language' })
  explain(@Param('reportId') reportId: string) {
    return this.verification.explain(reportId);
  }

  @Post('reports/:reportId/appeal')
  @ApiOperation({ summary: 'Appeal the current verification status (creates a review)' })
  appeal(@CurrentUser() user: User, @Param('reportId') reportId: string, @Body() dto: AppealDto) {
    return this.verification.appeal(user.id, reportId, dto.reason);
  }

  @Get('reviews')
  @Roles(...VERIFICATION)
  @ApiOperation({ summary: 'Verification review queue — priority ordered (staff)' })
  reviews(@Query() q: ReviewQueueQueryDto) {
    return this.verification.reviewQueue(q);
  }

  @Patch('reviews/:reviewId')
  @Roles(...VERIFICATION)
  @ApiOperation({ summary: 'Resolve or escalate a review (staff)' })
  resolve(@CurrentUser() user: User, @Param('reviewId') reviewId: string, @Body() dto: ResolveReviewDto) {
    return this.verification.resolveReview(user.id, reviewId, dto);
  }
}
