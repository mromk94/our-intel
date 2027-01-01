import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { Public } from '../../common/auth/public.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { GeographyService, type GeoEntityType } from './geography.service';

class SearchDto {
  @IsString() @Length(2, 120) q!: string;
  @IsOptional() @Type(() => Number) @Min(1) @Max(50) limit?: number;
}

class ResolveDto {
  @IsString() @Length(2, 300) text!: string;
}

class PathDto {
  @IsEnum({ COUNTRY: 'COUNTRY', ADMIN_AREA: 'ADMIN_AREA', LOCALITY: 'LOCALITY', LANDMARK: 'LANDMARK' })
  type!: GeoEntityType;
}

class RepresentativePointDto {
  @IsOptional() @IsUUID() localityId?: string;
  @IsOptional() @IsUUID() adminAreaId?: string;
  @IsOptional() @IsUUID() countryId?: string;
  @IsOptional() @IsUUID() landmarkId?: string;
}

@ApiTags('geography')
@Public()
@Controller({ path: 'geography', version: '1' })
export class GeographyController {
  constructor(private readonly geography: GeographyService) {}

  @Get('countries')
  @ApiOperation({ summary: 'All countries incl. territories (selector step 1)' })
  listCountries() {
    return this.geography.listCountries();
  }

  @Get('countries/:id/admin-areas')
  @ApiOperation({ summary: 'Top-level administrative areas of a country (selector step 2)' })
  listAdminAreas(@Param('id') countryId: string, @Query() q: CursorQueryDto) {
    return this.geography.listAdminAreas(countryId, q);
  }

  @Get('admin-areas/:id/children')
  @ApiOperation({ summary: 'Next level down — sub-areas or localities (level-agnostic)' })
  children(@Param('id') adminAreaId: string, @Query() q: CursorQueryDto) {
    return this.geography.children(adminAreaId, q);
  }

  @Get('admin-areas/:id/localities')
  @ApiOperation({ summary: 'Localities within an administrative area' })
  listLocalities(@Param('id') adminAreaId: string, @Query() q: CursorQueryDto) {
    return this.geography.listLocalities(adminAreaId, q);
  }

  @Get('localities/:id/landmarks')
  @ApiOperation({ summary: 'Landmarks within a locality (selector final step)' })
  listLandmarks(@Param('id') localityId: string) {
    return this.geography.listLandmarks(localityId);
  }

  @Get('search')
  @ApiOperation({ summary: 'Searchable selector — names + aliases across all geo levels' })
  search(@Query() q: SearchDto) {
    return this.geography.search(q.q, q.limit ?? 15);
  }

  @Get('resolve')
  @ApiOperation({ summary: 'Resolve location text into ranked hierarchy candidates' })
  resolve(@Query() q: ResolveDto) {
    return this.geography.resolve(q.text);
  }

  @Get('path')
  @ApiOperation({ summary: 'Full ancestor path for a geo entity (top-down names)' })
  path(@Query() q: PathDto, @Query('id') id: string) {
    return this.geography.pathOf(q.type, id);
  }

  @Get('representative-point')
  @ApiOperation({
    summary: 'Privacy-safe publish location — locality/area centroid, no exact GPS required',
  })
  representativePoint(@Query() q: RepresentativePointDto) {
    return this.geography.representativePoint(q);
  }
}
