import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiKeyGuard, RequireScope } from './apikey.guard';
import { ProDataService, type ProReportFilter } from './data.service';
import { Public } from '../../common/auth/public.decorator';

/**
 * Intelligence API (PROMPT 19.C) — permission-controlled commercial
 * endpoints. Authenticated by API key (see ApiKeyGuard), scoped per
 * route, rate-limited + quota'd per key and per org, and every call is
 * usage-logged.
 *
 * The projection served here is the commercial anonymization contract:
 * no contributor identity, no precise coordinates, no raw evidence —
 * refs, titles, excerpts, statuses, geo names and counts only.
 */

function filterFrom(q: Record<string, string | undefined>): ProReportFilter {
  return {
    countryId: q.countryId, adminAreaId: q.adminAreaId, localityId: q.localityId,
    categoryKey: q.category, keywords: q.keywords,
    verification: q.verification?.split(',').filter(Boolean),
    from: q.from ? new Date(q.from) : undefined,
    to: q.to ? new Date(q.to) : undefined,
  };
}

@ApiTags('intelligence-api')
@Public() // session guard bypassed — ApiKeyGuard authenticates instead
@UseGuards(ApiKeyGuard)
@Controller({ path: 'data', version: '1' })
export class DataController {
  constructor(private readonly data: ProDataService) {}

  @Get('intel')
  @RequireScope('intel:read')
  @ApiOperation({ summary: 'Public intel discovery — anonymized feed (scope: intel:read)' })
  intel(@Query() q: Record<string, string>) {
    return this.data.intelFeed(filterFrom(q), q.cursor, q.limit ? parseInt(q.limit, 10) : 25);
  }

  @Get('geo/summary')
  @RequireScope('geo:read')
  @ApiOperation({ summary: 'Aggregated geographic summary — counts by verification/category/area (scope: geo:read)' })
  geoSummary(@Query() q: Record<string, string>) {
    return this.data.geoSummary(filterFrom(q));
  }

  @Get('incidents')
  @RequireScope('incidents:read')
  @ApiOperation({ summary: 'Incident updates — active/recent incidents (scope: incidents:read)' })
  incidents(@Query('countryId') countryId?: string, @Query('status') status?: string) {
    return this.data.incidents({ countryId, status: status?.split(',') });
  }

  @Get('categories/stats')
  @RequireScope('stats:read')
  @ApiOperation({ summary: 'Category statistics — totals + verification mix (scope: stats:read)' })
  categoryStats(@Query() q: Record<string, string>) {
    return this.data.categoryStats(filterFrom(q));
  }

  @Get('history')
  @RequireScope('history:read')
  @ApiOperation({ summary: 'Historical intelligence — day-bucketed counts (scope: history:read)' })
  history(@Query() q: Record<string, string>, @Query('days') days?: string) {
    return this.data.history(filterFrom(q), days ? parseInt(days, 10) : 30);
  }
}
