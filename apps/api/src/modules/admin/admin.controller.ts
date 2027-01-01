import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  Allow, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  AppealStatus, PrivilegedResource, RestrictionKind, SensitivityTag,
  UserRole, UserStatus, Visibility, type User,
} from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { GEOGRAPHY, MODERATION, PLATFORM, STAFF_READ, TRUST_SAFETY } from '../../common/auth/staff-roles';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { AdminService } from './admin.service';

class SetUserStatusDto {
  @IsEnum(UserStatus) status!: UserStatus;
}

class SetUserRoleDto {
  @IsEnum(UserRole) role!: UserRole;
}

class AddRestrictionDto {
  @IsEnum(RestrictionKind) kind!: RestrictionKind;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @IsOptional() @IsString() expiresAt?: string;
}

class UsersQueryDto extends CursorQueryDto {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsEnum(UserRole) role?: UserRole;
  @IsOptional() @IsEnum(UserStatus) status?: UserStatus;
}

class AppealsQueryDto extends CursorQueryDto {
  @IsOptional() @IsEnum(AppealStatus) status?: AppealStatus;
}

class DecideAppealDto {
  @IsIn(['UPHELD', 'OVERTURNED', 'MODIFIED', 'RETURNED_FOR_REVIEW', 'ESCALATED'])
  outcome!: 'UPHELD' | 'OVERTURNED' | 'MODIFIED' | 'RETURNED_FOR_REVIEW' | 'ESCALATED';
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

class IntelQueryDto extends CursorQueryDto {
  @IsOptional() @IsIn(['DRAFT', 'PUBLISHED', 'UPDATED', 'CORRECTED', 'RETRACTED', 'REMOVED'])
  status?: 'DRAFT' | 'PUBLISHED' | 'UPDATED' | 'CORRECTED' | 'RETRACTED' | 'REMOVED';
  @IsOptional() @IsString() verification?: string;
  @IsOptional() @IsEnum(SensitivityTag) sensitive?: SensitivityTag;
  @IsOptional() @IsUUID() countryId?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

class SetVisibilityDto {
  @IsEnum(Visibility) visibility!: Visibility;
}

class SetSensitivityDto {
  @IsEnum(SensitivityTag, { each: true }) tags!: SensitivityTag[];
}

class RevealQueryDto {
  @IsOptional() @IsString() @MaxLength(500) justification?: string;
}

class MediaQueryDto extends CursorQueryDto {
  @IsOptional() @IsString() status?: string;
}

class GeoQueryDto extends CursorQueryDto {
  @IsOptional() @IsUUID() countryId?: string;
}

class CreateLocalityDto {
  @IsUUID() countryId!: string;
  @IsOptional() @IsUUID() adminAreaId?: string;
  @IsString() @MaxLength(200) name!: string;
  @IsOptional() @IsString() kind?: string;
}

class AnalyticsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(90) days?: number = 14;
}

class BroadcastDto {
  @IsString() @MaxLength(200) title!: string;
  @IsOptional() @IsString() @MaxLength(1000) body?: string;
}

class SetConfigDto {
  // Any JSON value — Allow() keeps it through whitelist validation.
  @Allow() value!: unknown;
}

@ApiTags('admin')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('overview')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'Dashboard overview counts (all staff)' })
  overview() {
    return this.admin.overview();
  }

  // --- users -----------------------------------------------------------

  @Get('users')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'User list — search + role/status filters' })
  users(@Query() q: UsersQueryDto) {
    return this.admin.users(q);
  }

  @Get('users/:id')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'User detail — restrictions, appeals, counts' })
  userDetail(@Param('id') id: string) {
    return this.admin.userDetail(id);
  }

  @Patch('users/:id/status')
  @Roles(...MODERATION)
  @ApiOperation({ summary: 'Suspend / activate / delete a user' })
  setUserStatus(@CurrentUser() actor: User, @Param('id') id: string, @Body() dto: SetUserStatusDto) {
    return this.admin.setUserStatus(actor.id, id, dto.status);
  }

  @Patch('users/:id/role')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Change a user role — hierarchical (platform admin)' })
  setUserRole(@CurrentUser() actor: User, @Param('id') id: string, @Body() dto: SetUserRoleDto) {
    return this.admin.setUserRole({ id: actor.id, role: actor.role }, id, dto.role);
  }

  @Post('users/:id/restrictions')
  @Roles(...MODERATION)
  @ApiOperation({ summary: 'Apply a scoped write restriction' })
  addRestriction(@CurrentUser() actor: User, @Param('id') id: string, @Body() dto: AddRestrictionDto) {
    return this.admin.addRestriction(actor.id, id, dto);
  }

  @Delete('restrictions/:id')
  @Roles(...MODERATION)
  @ApiOperation({ summary: 'Lift an active restriction' })
  liftRestriction(@CurrentUser() actor: User, @Param('id') id: string) {
    return this.admin.liftRestriction(actor.id, id);
  }

  // --- appeals ----------------------------------------------------------

  @Get('appeals')
  @Roles(...MODERATION, 'SUPPORT_AGENT')
  @ApiOperation({ summary: 'Appeals queue' })
  appeals(@Query() q: AppealsQueryDto) {
    return this.admin.appeals(q);
  }

  @Post('appeals/:id/decide')
  @Roles(...MODERATION)
  @ApiOperation({ summary: 'Decide an appeal — independent reviewer only (original officer excluded)' })
  decideAppeal(@CurrentUser() actor: User, @Param('id') id: string, @Body() dto: DecideAppealDto) {
    return this.admin.decideAppeal(actor.id, id, dto.outcome, dto.note);
  }

  // --- intel administration ---------------------------------------------

  @Get('intel')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'Intel list — lifecycle/verification/sensitivity/geo filters' })
  intel(@Query() q: IntelQueryDto) {
    return this.admin.intel(q);
  }

  @Patch('intel/:id/visibility')
  @Roles(...MODERATION)
  @ApiOperation({ summary: 'Set report visibility (restricted visibility)' })
  setIntelVisibility(@CurrentUser() actor: User, @Param('id') id: string, @Body() dto: SetVisibilityDto) {
    return this.admin.setIntelVisibility(actor.id, id, dto.visibility);
  }

  @Patch('intel/:id/sensitivity')
  @Roles(...TRUST_SAFETY)
  @ApiOperation({ summary: 'Set sensitivity tags (elections, victims, PII, restricted evidence)' })
  setIntelSensitivity(@CurrentUser() actor: User, @Param('id') id: string, @Body() dto: SetSensitivityDto) {
    return this.admin.setIntelSensitivity(actor.id, id, dto.tags);
  }

  @Get('intel/:id/reveal/:resource')
  @Roles(...TRUST_SAFETY)
  @ApiOperation({ summary: 'Privileged reveal — justification required, fully audited' })
  reveal(
    @CurrentUser() actor: User,
    @Param('id') id: string,
    @Param('resource') resource: PrivilegedResource,
    @Query() q: RevealQueryDto,
  ) {
    if (!Object.values(PrivilegedResource).includes(resource)) {
      throw new BadRequestException('Unknown resource');
    }
    return this.admin.privilegedReveal(actor.id, resource, id, q.justification);
  }

  // --- media + geographic data ------------------------------------------

  @Get('media')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'Media assets — processing-status filter' })
  media(@Query() q: MediaQueryDto) {
    return this.admin.media(q);
  }

  @Get('geo/:type')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'Geographic data — countries/areas/localities/landmarks' })
  geo(
    @Param('type') type: string,
    @Query() q: GeoQueryDto,
  ) {
    if (!['countries', 'areas', 'localities', 'landmarks'].includes(type)) {
      throw new BadRequestException('Unknown geo type');
    }
    return this.admin.geoList(type as 'countries' | 'areas' | 'localities' | 'landmarks', q);
  }

  @Post('geo/localities')
  @Roles(...GEOGRAPHY)
  @ApiOperation({ summary: 'Create a locality (geo admin)' })
  createLocality(@CurrentUser() actor: User, @Body() dto: CreateLocalityDto) {
    return this.admin.createLocality(actor.id, dto);
  }

  // --- analytics + notifications ----------------------------------------

  @Get('analytics')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'Activity analytics — daily series + category split' })
  analytics(@Query() q: AnalyticsQueryDto) {
    return this.admin.analytics(q.days ?? 14);
  }

  @Post('notifications/broadcast')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'SYSTEM broadcast to all active users (platform admin)' })
  broadcast(@CurrentUser() actor: User, @Body() dto: BroadcastDto) {
    return this.admin.broadcast(actor.id, dto);
  }

  // --- logs + configuration ----------------------------------------------

  @Get('audit-logs')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'Full audit log — cursor paginated' })
  auditLogs(@Query() q: CursorQueryDto) {
    return this.admin.auditLogs(q);
  }

  @Get('security-logs')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'Security-relevant audit slice' })
  securityLogs(@Query() q: CursorQueryDto) {
    return this.admin.securityLogs(q);
  }

  @Get('privileged-access')
  @Roles(...TRUST_SAFETY)
  @ApiOperation({ summary: 'Privileged-access log — who saw what, and why' })
  privilegedAccess(@Query() q: CursorQueryDto) {
    return this.admin.privilegedAccessLogs(q);
  }

  @Get('config')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'Platform configuration' })
  config() {
    return this.admin.config();
  }

  @Patch('config/:key')
  @Roles(...PLATFORM)
  @ApiOperation({ summary: 'Set a platform config key (audited)' })
  setConfig(@CurrentUser() actor: User, @Param('key') key: string, @Body() dto: SetConfigDto) {
    if (dto.value === undefined) throw new BadRequestException('value is required');
    return this.admin.setConfig(actor.id, key, dto.value);
  }
}
