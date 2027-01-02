import {
  Body, Controller, Delete, Get, Param, Patch, Post, Query, Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString,
  IsUrl, IsUUID, Matches, Max, MaxLength, Min, MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { Response } from 'express';
import type { OrgRole, User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { PLATFORM } from '../../common/auth/staff-roles';
import { ProService } from './pro.service';
import { ProDataService, type ProReportFilter } from './data.service';

const ORG_KINDS = ['NEWSROOM', 'NGO', 'RESEARCH', 'BUSINESS', 'LOGISTICS', 'HUMANITARIAN', 'PUBLIC_INTEREST'];
const ORG_ROLES = ['ADMIN', 'ANALYST', 'VIEWER'];
const VERIFICATION = ['UNVERIFIED', 'VERIFIED', 'CORROBORATED', 'DISPUTED', 'FALSE_OR_RETRACTED'];

class CreateOrgDto {
  @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @IsIn(ORG_KINDS) kind!: string;
  @IsOptional() @IsString() @Matches(/^[a-z0-9-]{2,60}$/) slug?: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsOptional() @IsUrl({ require_protocol: true }) @MaxLength(300) website?: string;
  @IsOptional() @IsUUID() countryId?: string;
}

class MemberDto {
  @IsString() @MinLength(1) @MaxLength(60) handle!: string;
  @IsIn(ORG_ROLES) role!: OrgRole;
}

class RoleDto {
  @IsIn(['OWNER', ...ORG_ROLES]) role!: OrgRole;
}

class VerifyDto {
  @IsBoolean() approve!: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

class MonitorDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsObject() filter!: Record<string, unknown>;
}

class CreateKeyDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsArray() @ArrayNotEmpty() @IsString({ each: true }) scopes!: string[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) ratePerMin?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(100) @Max(1_000_000) dailyQuota?: number;
  @IsOptional() @IsString() expiresAt?: string;
}

function filterFrom(q: Record<string, string | undefined>): ProReportFilter {
  return {
    countryId: q.countryId, adminAreaId: q.adminAreaId, localityId: q.localityId,
    categoryKey: q.category, keywords: q.keywords,
    verification: q.verification ? q.verification.split(',').filter((v) => VERIFICATION.includes(v)) : undefined,
    from: q.from ? new Date(q.from) : undefined,
    to: q.to ? new Date(q.to) : undefined,
  };
}

@ApiTags('pro')
@ApiBearerAuth()
@Controller({ path: 'pro', version: '1' })
export class ProController {
  constructor(
    private readonly pro: ProService,
    private readonly data: ProDataService,
  ) {}

  // ---- organizations ------------------------------------------------------

  @Post('orgs')
  @ApiOperation({ summary: 'Create an organization (newsroom, NGO, business…) — creator becomes OWNER' })
  createOrg(@CurrentUser() user: User, @Body() dto: CreateOrgDto) {
    return this.pro.createOrg(user, dto);
  }

  @Get('orgs')
  @ApiOperation({ summary: 'My organization memberships' })
  myOrgs(@CurrentUser() user: User) {
    return this.pro.myOrgs(user);
  }

  @Get('orgs/pending')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Staff: organizations pending verification' })
  pending() {
    return this.pro.verificationQueue();
  }

  @Get('orgs/:id')
  @ApiOperation({ summary: 'Organization detail + members + subscription (members only)' })
  getOrg(@CurrentUser() user: User, @Param('id') id: string) {
    return this.pro.getOrg(user, id);
  }

  @Post('orgs/:id/verify')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Staff: approve or reject organization verification (audited)' })
  verify(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: VerifyDto) {
    return this.pro.verifyOrg(user, id, dto.approve, dto.note);
  }

  // ---- members ------------------------------------------------------------

  @Post('orgs/:id/members')
  @ApiOperation({ summary: 'Add a member by handle (OWNER/ADMIN)' })
  addMember(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: MemberDto) {
    return this.pro.addMember(user, id, dto.handle, dto.role);
  }

  @Patch('orgs/:id/members/:userId')
  @ApiOperation({ summary: 'Change a member role (OWNER/ADMIN; owner actions need OWNER)' })
  setRole(@CurrentUser() user: User, @Param('id') id: string, @Param('userId') userId: string, @Body() dto: RoleDto) {
    return this.pro.setMemberRole(user, id, userId, dto.role);
  }

  @Delete('orgs/:id/members/:userId')
  @ApiOperation({ summary: 'Remove a member (OWNER/ADMIN; cannot remove OWNER)' })
  removeMember(@CurrentUser() user: User, @Param('id') id: string, @Param('userId') userId: string) {
    return this.pro.removeMember(user, id, userId);
  }

  // ---- dashboard data (member-gated, anonymized) ---------------------------

  @Get('orgs/:id/overview')
  @ApiOperation({ summary: 'Geographic intelligence overview — verification + category + area aggregates' })
  overview(@CurrentUser() user: User, @Param('id') id: string, @Query() q: Record<string, string>) {
    return this.memberThen(user, id, () => this.data.geoSummary(filterFrom(q)));
  }

  @Get('orgs/:id/incidents')
  @ApiOperation({ summary: 'Incident monitoring — active/recent incidents with linked-report counts' })
  incidents(@CurrentUser() user: User, @Param('id') id: string, @Query('countryId') countryId?: string) {
    return this.memberThen(user, id, () => this.data.incidents({ countryId }));
  }

  @Get('orgs/:id/stats')
  @ApiOperation({ summary: 'Category statistics — counts + verification mix' })
  stats(@CurrentUser() user: User, @Param('id') id: string, @Query() q: Record<string, string>) {
    return this.memberThen(user, id, () => this.data.categoryStats(filterFrom(q)));
  }

  @Get('orgs/:id/history')
  @ApiOperation({ summary: 'Historical intelligence — day-bucketed report + verified counts' })
  history(
    @CurrentUser() user: User, @Param('id') id: string,
    @Query() q: Record<string, string>, @Query('days') days?: string,
  ) {
    return this.memberThen(user, id, () => this.data.history(filterFrom(q), days ? parseInt(days, 10) : 30));
  }

  @Get('orgs/:id/reports')
  @ApiOperation({ summary: 'Anonymized intel feed for the dashboard (cursor-paginated)' })
  reports(
    @CurrentUser() user: User, @Param('id') id: string,
    @Query() q: Record<string, string>,
  ) {
    return this.memberThen(user, id, () =>
      this.data.intelFeed(filterFrom(q), q.cursor, q.limit ? parseInt(q.limit, 10) : 25));
  }

  @Get('orgs/:id/export')
  @ApiOperation({ summary: 'Export anonymized intel as CSV or JSON — logged' })
  async export(
    @CurrentUser() user: User, @Param('id') id: string,
    @Query() q: Record<string, string>, @Res({ passthrough: true }) res: Response,
  ) {
    return this.memberThen(user, id, async () => {
      const format = q.format === 'csv' ? 'csv' : 'json';
      const out = await this.data.export(filterFrom(q), format, q.limit ? parseInt(q.limit, 10) : 500);
      res.setHeader('content-type', out.contentType);
      res.setHeader('content-disposition', `attachment; filename="our-intel-export.${format}"`);
      return out.body;
    });
  }

  // ---- monitors -------------------------------------------------------------

  @Get('orgs/:id/monitors')
  @ApiOperation({ summary: 'Saved locations, category monitors and custom filters' })
  monitors(@CurrentUser() user: User, @Param('id') id: string) {
    return this.pro.monitors(user, id);
  }

  @Post('orgs/:id/monitors')
  @ApiOperation({ summary: 'Create a monitor (OWNER/ADMIN/ANALYST)' })
  createMonitor(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: MonitorDto) {
    return this.pro.createMonitor(user, id, dto.name, dto.filter);
  }

  @Delete('orgs/:id/monitors/:monitorId')
  @ApiOperation({ summary: 'Delete a monitor (OWNER/ADMIN/ANALYST)' })
  deleteMonitor(@CurrentUser() user: User, @Param('id') id: string, @Param('monitorId') monitorId: string) {
    return this.pro.deleteMonitor(user, id, monitorId);
  }

  // ---- API keys + usage ------------------------------------------------------

  @Get('orgs/:id/api-keys')
  @ApiOperation({ summary: 'List API keys (metadata only — secrets are never re-shown)' })
  keys(@CurrentUser() user: User, @Param('id') id: string) {
    return this.pro.listKeys(user, id);
  }

  @Post('orgs/:id/api-keys')
  @ApiOperation({ summary: 'Mint an API key — plaintext returned once' })
  createKey(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: CreateKeyDto) {
    return this.pro.createKey(user, id, {
      name: dto.name, scopes: dto.scopes,
      ratePerMin: dto.ratePerMin, dailyQuota: dto.dailyQuota,
      expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
    });
  }

  @Delete('orgs/:id/api-keys/:keyId')
  @ApiOperation({ summary: 'Revoke an API key (immediate)' })
  revokeKey(@CurrentUser() user: User, @Param('id') id: string, @Param('keyId') keyId: string) {
    return this.pro.revokeKey(user, id, keyId);
  }

  @Get('orgs/:id/usage')
  @ApiOperation({ summary: 'API usage — recent calls, per-endpoint totals, key activity' })
  usage(@CurrentUser() user: User, @Param('id') id: string) {
    return this.pro.usage(user, id);
  }

  private memberThen<T>(user: User, orgIdOrRef: string, fn: () => Promise<T>) {
    return this.pro.gate(user, orgIdOrRef).then(() => fn());
  }
}
