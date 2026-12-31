import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/auth/public.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { GeographyService } from './geography.service';

@ApiTags('geography')
@Controller({ path: 'geography', version: '1' })
export class GeographyController {
  constructor(private readonly geography: GeographyService) {}

  @Get('countries')
  @Public()
  @ApiOperation({ summary: 'List countries' })
  listCountries() {
    return this.geography.listCountries();
  }

  @Get('countries/:id/admin-areas')
  @Public()
  @ApiOperation({ summary: 'Administrative areas within a country' })
  listAdminAreas(@Param('id') countryId: string, @Query() q: CursorQueryDto) {
    return this.geography.listAdminAreas(countryId, q);
  }

  @Get('admin-areas/:id/localities')
  @Public()
  @ApiOperation({ summary: 'Localities within an administrative area' })
  listLocalities(@Param('id') adminAreaId: string, @Query() q: CursorQueryDto) {
    return this.geography.listLocalities(adminAreaId, q);
  }

  @Get('localities/:id/landmarks')
  @Public()
  @ApiOperation({ summary: 'Landmarks within a locality' })
  listLandmarks(@Param('id') localityId: string) {
    return this.geography.listLandmarks(localityId);
  }
}
