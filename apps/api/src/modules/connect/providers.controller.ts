import {
  Body, Controller, Get, Param, Post, Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ProvidersService } from './providers.service';
import { ConfigService } from '@nestjs/config';
import { IsInt, IsOptional, IsBoolean, IsString, Max, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class ProvisionDto {
  @ApiPropertyOptional({ enum: ['observer', 'research_assistant', 'community_assistant', 'reporting_assistant'] })
  @IsOptional() @IsString() preset?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() secret?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(365) expiresInDays?: number;
}

/**
 * CONNECT-14 — the provider catalog + onboarding surface ("CONNECT YOUR
 * AI"). Session-authed: the catalog describes each supported ecosystem
 * (transport, auth, steps, troubleshooting, honest support status) and
 * /onboarding merges in the user's live state; /:key/provision creates
 * the provider-typed agent + grant + credentials a client needs.
 */
@ApiTags('connect-providers')
@Controller({ path: 'connect/providers', version: '1' })
export class ConnectProvidersController {
  constructor(
    private readonly providers: ProvidersService,
    private readonly config: ConfigService,
  ) {}

  private bases(req: Request) {
    return {
      apiBase: `${req.protocol}://${req.get('host')}/api`,
      webBase: this.config.get<string>('web.baseUrl') ?? 'http://localhost:3000',
    };
  }

  @Get()
  @ApiOperation({ summary: 'Provider catalog — adapters with setup instructions + support status' })
  catalog(@Req() req: Request) {
    const { apiBase, webBase } = this.bases(req);
    return this.providers.catalog(apiBase, webBase);
  }

  @Get('onboarding')
  @ApiOperation({ summary: 'Catalog merged with the user\'s live connection state per provider' })
  onboarding(@CurrentUser() user: User, @Req() req: Request) {
    const { apiBase, webBase } = this.bases(req);
    return this.providers.onboarding(user, apiBase, webBase);
  }

  @Post(':key/provision')
  @ApiOperation({
    summary: 'Provision the provider\'s agent + grant + credentials (idempotent — rotates on repeat)',
  })
  provision(
    @CurrentUser() user: User,
    @Param('key') key: string,
    @Body() dto: ProvisionDto,
  ) {
    return this.providers.provision(user, key, {
      preset: dto.preset, secret: dto.secret, expiresInDays: dto.expiresInDays,
    });
  }
}
