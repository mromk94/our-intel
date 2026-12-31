import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { PulseService, type PulseQuery } from './pulse.service';

class PulseQueryDto {
  @IsOptional() @IsUUID() countryId?: string;
  /** State / region. */
  @IsOptional() @IsUUID() adminAreaId?: string;
  /** City / locality — deepest drill level. */
  @IsOptional() @IsUUID() localityId?: string;
}

class TrendsQueryDto extends PulseQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(168) windowHours?: number;
}

@ApiTags('pulse')
@Controller({ version: '1' })
export class PulseController {
  constructor(private readonly svc: PulseService) {}

  @Get('pulse')
  @Public()
  @ApiOperation({
    summary: 'Intel Pulse — area intelligence summary with drill-down (global → country → region → city → locality)',
  })
  pulse(@Query() q: PulseQueryDto, @CurrentUser() user?: User) {
    return this.svc.pulse(q as PulseQuery, user);
  }

  @Get('trends')
  @Public()
  @ApiOperation({
    summary: 'Trending intelligence — volume × concentration × contributor independence × evidence × momentum (spam-dampened)',
  })
  trends(@Query() q: TrendsQueryDto, @CurrentUser() user?: User) {
    return this.svc.trends(q, user);
  }

  @Get('pulse/summary')
  @Public()
  @ApiOperation({
    summary: 'Area summary generated from real retrieved reports — timestamped, sourced, honest about gaps',
  })
  summary(@Query() q: PulseQueryDto, @CurrentUser() user?: User) {
    return this.svc.summary(q as PulseQuery, user);
  }
}
