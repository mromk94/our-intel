import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { IncidentStatus, VerificationStatus, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { SearchService } from './search.service';

class SearchQueryDto extends CursorQueryDto {
  /** Free text — may include "in <place>" and temporal words like "today". */
  @IsOptional() @IsString() @Length(1, 200) q?: string;
  @IsOptional() @IsUUID() countryId?: string;
  /** State / region. */
  @IsOptional() @IsUUID() adminAreaId?: string;
  /** City / locality. */
  @IsOptional() @IsUUID() localityId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() subcategoryId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsEnum(VerificationStatus) verification?: VerificationStatus;
  @IsOptional() @IsEnum(IncidentStatus) incidentStatus?: IncidentStatus;
}

@ApiTags('search')
@Controller({ path: 'search', version: '1' })
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  @Public()
  @ApiOperation({
    summary: 'Search reports, people and places — keyword + geo/category/date/status filters + location-aware NL queries',
  })
  run(@Query() q: SearchQueryDto, @CurrentUser() user?: User) {
    return this.search.run(q, user);
  }
}
