import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsNumberString, IsOptional, IsUUID } from 'class-validator';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { MapService } from './map.service';

class MarkersQueryDto {
  @IsNumberString() minLng!: string;
  @IsNumberString() minLat!: string;
  @IsNumberString() maxLng!: string;
  @IsNumberString() maxLat!: string;
  @IsOptional() @IsUUID() categoryId?: string;
}

@ApiTags('map')
@Controller({ path: 'map', version: '1' })
export class MapController {
  constructor(private readonly map: MapService) {}

  @Get('markers')
  @Public()
  @ApiOperation({ summary: 'Report markers inside a bounding box (public locations only)' })
  markers(@Query() q: MarkersQueryDto, @CurrentUser() user?: User) {
    return this.map.markers(q, user);
  }
}
