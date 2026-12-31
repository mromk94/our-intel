import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { STAFF_READ } from '../../common/auth/staff-roles';
import { AnalyticsService } from './analytics.service';

class TrackEventDto {
  @IsString() @MaxLength(80) eventType!: string;
  @IsOptional() @IsObject() metadata?: Record<string, unknown>;
}

@ApiTags('analytics')
@ApiBearerAuth()
@Controller({ path: 'analytics', version: '1' })
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Post('events')
  @ApiOperation({ summary: 'Client product-analytics event ingest' })
  track(@CurrentUser() user: User, @Body() dto: TrackEventDto) {
    return this.analytics.track(user.id, dto);
  }

  @Get('overview')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'Platform counters (admin)' })
  overview(@Query('days') days?: string) {
    return this.analytics.overview(Number(days) || 7);
  }
}
