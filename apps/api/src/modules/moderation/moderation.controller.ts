import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ContentReportReason, ModerationActionKind, ModerationCaseStatus, RestrictionKind, TargetType, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { MODERATION } from '../../common/auth/staff-roles';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { ModerationService } from './moderation.service';

class FileReportDto {
  @IsEnum(TargetType) targetType!: TargetType;
  @IsUUID() targetId!: string;
  @IsEnum(ContentReportReason) reason!: ContentReportReason;
  @IsOptional() @IsString() @MaxLength(1000) detail?: string;
}

class TakeActionDto {
  @IsEnum(ModerationActionKind) kind!: ModerationActionKind;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) priority?: number;
  @IsOptional() @IsEnum(RestrictionKind) restrictionKind?: RestrictionKind;
  @IsOptional() @IsString() expiresAt?: string;
}

class FileAppealDto {
  @IsOptional() @IsUUID() actionId?: string;
  @IsString() @MaxLength(2000) body!: string;
}

class CasesQueryDto extends CursorQueryDto {
  @IsOptional() @IsEnum(ModerationCaseStatus) status?: ModerationCaseStatus;
}

@ApiTags('moderation')
@ApiBearerAuth()
@Controller({ path: 'moderation', version: '1' })
export class ModerationController {
  constructor(private readonly moderation: ModerationService) {}

  @Post('report')
  @ApiOperation({ summary: 'File a content report (any authenticated user)' })
  fileReport(@CurrentUser() user: User, @Body() dto: FileReportDto) {
    return this.moderation.fileReport(user.id, dto);
  }

  @Get('cases')
  @Roles(...MODERATION)
  @ApiOperation({ summary: 'Moderation case queue' })
  cases(@Query() q: CasesQueryDto) {
    return this.moderation.cases(q);
  }

  @Post('cases/:id/actions')
  @Roles(...MODERATION)
  @ApiOperation({ summary: 'Take a moderation action on a case' })
  takeAction(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: TakeActionDto) {
    return this.moderation.takeAction(user.id, id, dto);
  }

  @Post('appeals')
  @ApiOperation({ summary: 'File an appeal against a moderation outcome (any user)' })
  fileAppeal(@CurrentUser() user: User, @Body() dto: FileAppealDto) {
    return this.moderation.fileAppeal(user.id, dto);
  }

  @Get('appeals/mine')
  @ApiOperation({ summary: 'The caller’s appeals — reference, action, policy, status, reviewer, decision' })
  myAppeals(@CurrentUser() user: User) {
    return this.moderation.myAppeals(user.id);
  }
}
