import { Body, Controller, Delete, Get, Param, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import type { ResidencyLevel, User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { STAFF_READ, TRUST_SAFETY } from '../../common/auth/staff-roles';
import { DiplomaticService } from './diplomatic.service';

class SetPolicyDto {
  @IsEnum(['UNDECLARED', 'TOURIST', 'RESIDENT', 'CITIZEN'])
  requiredResidency!: ResidencyLevel;
  @IsOptional() @IsBoolean() nationalsExempt?: boolean;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

@ApiTags('diplomatic')
@ApiBearerAuth()
@Controller({ path: 'diplomatic', version: '1' })
export class DiplomaticController {
  constructor(private readonly diplomatic: DiplomaticService) {}

  /** Self-check: is a country's data layer reachable for the current user? */
  @Get('check')
  @ApiOperation({ summary: 'Check whether a country data layer is accessible to you' })
  async check(@Query('iso2') iso2: string, @CurrentUser() user?: User) {
    const countryId = await this.diplomatic.countryIdByIso(iso2);
    return this.diplomatic.checkAccess(user ?? null, countryId);
  }

  @Get('policies')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: '[admin] List all country access policies' })
  policies() {
    return this.diplomatic.listPolicies();
  }

  @Put('policies/:iso2')
  @Roles(...TRUST_SAFETY)
  @ApiOperation({ summary: '[admin] Set/replace a country access policy' })
  setPolicy(@Param('iso2') iso2: string, @Body() dto: SetPolicyDto, @CurrentUser() admin: User) {
    return this.diplomatic.setPolicy(iso2, dto, admin);
  }

  @Delete('policies/:iso2')
  @Roles(...TRUST_SAFETY)
  @ApiOperation({ summary: '[admin] Remove a country access policy (country becomes open)' })
  clearPolicy(@Param('iso2') iso2: string, @CurrentUser() admin: User) {
    return this.diplomatic.clearPolicy(iso2, admin);
  }
}
