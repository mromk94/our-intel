import { Body, Controller, Get, HttpCode, Ip, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsNumber, IsOptional, IsString } from 'class-validator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { STAFF_READ } from '../../common/auth/staff-roles';
import { RateLimiter } from '../../common/rate-limit';
import { RedisService } from '../../redis/redis.service';
import { TelemetryService, type TelemetryEventInput } from './telemetry.service';

class TelemetryEventDto implements TelemetryEventInput {
  @IsString() type?: string;
  @IsString() name?: string;
  @IsOptional() @IsNumber() ms?: number;
  @IsOptional() @IsBoolean() ok?: boolean;
  @IsOptional() @IsString() platform?: string;
  @IsOptional() @IsNumber() ts?: number;
}

class IngestDto {
  @IsOptional() @IsString() platform?: string;
  @IsArray() @ArrayMaxSize(100) events!: TelemetryEventDto[];
}

/**
 * Client performance telemetry. Public ingest (sendBeacon can't carry auth
 * reliably on pagehide) but strictly capped: ≤100 events/batch, bounded metric
 * cardinality in the service, and a per-IP ingest budget so it can't be
 * spammed into memory pressure.
 */
@ApiTags('telemetry')
@Controller({ path: 'telemetry', version: '1' })
export class TelemetryController {
  private readonly limiter: RateLimiter;

  constructor(private readonly telemetry: TelemetryService, redis: RedisService) {
    this.limiter = new RateLimiter(redis);
  }

  @Public()
  @Post()
  @HttpCode(204)
  @ApiOperation({ summary: 'Ingest a client telemetry batch (capped + per-IP budgeted)' })
  async ingest(@Ip() ip: string, @Body() dto: IngestDto): Promise<void> {
    // 240 batches/min/IP — generous for real clients, cheap backstop for abuse.
    const within = await this.limiter.consume(`tel:ingest:${ip ?? 'anon'}`, 240, 60);
    if (!within || !dto?.events?.length) return;
    this.telemetry.ingest(dto.platform, dto.events);
  }

  @Get('summary')
  @ApiBearerAuth()
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'Aggregated client performance metrics (staff)' })
  summary() {
    return this.telemetry.snapshot();
  }
}
