import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsDateString, IsEnum, IsInt, IsNumber, IsNumberString, IsOptional, IsUUID, Max, Min,
} from 'class-validator';
import { IncidentStatus, VerificationStatus, type User } from '@prisma/client';
import { Type } from 'class-transformer';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { MapService } from './map.service';

class MapQueryDto {
  @IsNumberString() minLng!: string;
  @IsNumberString() minLat!: string;
  @IsNumberString() maxLng!: string;
  @IsNumberString() maxLat!: string;
  /** MapLibre zoom — selects cluster-vs-marker mode server-side. */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(22) zoom?: number;
  @IsOptional() @IsUUID() categoryId?: string;
  /** ISO timestamp — only reports published after this. */
  @IsOptional() @IsDateString() since?: string;
  @IsOptional() @IsEnum(VerificationStatus) verification?: VerificationStatus;
  @IsOptional() @IsEnum(IncidentStatus) incidentStatus?: IncidentStatus;
}

class HotspotQueryDto extends MapQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}

enum AroundMode {
  AROUND = 'AROUND',
  NEIGHBOURHOOD = 'NEIGHBOURHOOD',
  CITY = 'CITY',
  REGION = 'REGION',
  CUSTOM = 'CUSTOM',
}

class AroundQueryDto {
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) lat?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) lng?: number;
  @IsOptional() @IsUUID() localityId?: string;
  @IsOptional() @IsUUID() adminAreaId?: string;
  @IsOptional() @IsEnum(AroundMode) mode?: AroundMode;
  /** Custom ring in km — only honoured when mode=CUSTOM. */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(2) @Max(500) radius?: number;
  @IsOptional() @IsUUID() categoryId?: string;
}

@ApiTags('map')
@Controller({ path: 'map', version: '1' })
export class MapController {
  constructor(private readonly map: MapService) {}

  @Get('markers')
  @Public()
  @ApiOperation({
    summary:
      'Reports inside a bounding box — clustered below zoom 10, raw markers above (public locations only)',
  })
  markers(@Query() q: MapQueryDto, @CurrentUser() user?: User) {
    return this.map.markers(q, user);
  }

  @Get('density')
  @Public()
  @ApiOperation({ summary: 'Report-volume density cells for heatmap rendering' })
  density(@Query() q: MapQueryDto, @CurrentUser() user?: User) {
    return this.map.density(q, user);
  }

  @Get('hotspots')
  @Public()
  @ApiOperation({
    summary: 'High-volume cells — volume and confirmed severity reported separately',
  })
  hotspots(@Query() q: HotspotQueryDto, @CurrentUser() user?: User) {
    return this.map.hotspots(q, user);
  }

  @Get('around')
  @Public()
  @ApiOperation({
    summary:
      'Around You — location-aware discovery: anchor + radius scope, tiered sections ' +
      '(incidents / developing / community), activity timeline, nearby-area + category ' +
      'suggestions. Browsable without precise location (entity anchors or home locality).',
  })
  around(@Query() q: AroundQueryDto, @CurrentUser() user?: User) {
    return this.map.around(q, user);
  }
}
