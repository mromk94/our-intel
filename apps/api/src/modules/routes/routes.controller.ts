import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ArrayMaxSize, IsArray, IsIn, IsNumber, IsOptional, IsString,
  IsUUID, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { RoutesService, type RouteEndpoint } from './routes.service';

class EndpointDto {
  @IsIn(['point', 'locality', 'adminArea', 'landmark', 'geoFollow'])
  kind!: 'point' | 'locality' | 'adminArea' | 'landmark' | 'geoFollow';

  @IsOptional() @IsNumber() @Min(-90) @Max(90) lat?: number;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) lng?: number;
  @IsOptional() @IsString() @MaxLength(200) label?: string;
  @IsOptional() @IsUUID() localityId?: string;
  @IsOptional() @IsUUID() adminAreaId?: string;
  @IsOptional() @IsUUID() landmarkId?: string;
  @IsOptional() @IsUUID() geoFollowId?: string;
}

class AnalyzeDto {
  @IsOptional() @IsUUID() routeId?: string;
  @IsOptional() @ValidateNested() @Type(() => EndpointDto) origin?: EndpointDto;
  @IsOptional() @ValidateNested() @Type(() => EndpointDto) destination?: EndpointDto;
  @IsOptional() @IsNumber() @Min(0.5) @Max(15) corridorKm?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @IsString({ each: true }) categoryKeys?: string[];
  @IsOptional() includeStale?: boolean;
}

class SaveRouteDto {
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(200) originLabel?: string;
  @IsOptional() @IsString() @MaxLength(200) destLabel?: string;
  @IsNumber() @Min(-90) @Max(90) originLat!: number;
  @IsNumber() @Min(-180) @Max(180) originLng!: number;
  @IsNumber() @Min(-90) @Max(90) destLat!: number;
  @IsNumber() @Min(-180) @Max(180) destLng!: number;
  @IsOptional() @IsArray() @ArrayMaxSize(24) waypoints?: [number, number][];
  @IsOptional() @IsNumber() @Min(0.5) @Max(15) corridorKm?: number;
}

@ApiTags('routes')
@ApiBearerAuth()
@Controller({ path: 'routes', version: '1' })
export class RoutesController {
  constructor(private readonly routes: RoutesService) {}

  @Get()
  @ApiOperation({ summary: 'The user\'s saved route corridors' })
  list(@CurrentUser() user: User) {
    return this.routes.listSaved(user.id);
  }

  @Post()
  @ApiOperation({ summary: 'Save a route corridor' })
  save(@CurrentUser() user: User, @Body() dto: SaveRouteDto) {
    return this.routes.save(user.id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.routes.remove(user.id, id);
  }

  @Post('analyze')
  @ApiOperation({
    summary: 'Corridor intelligence — reports along the route, classified and labelled',
  })
  analyze(@CurrentUser() user: User, @Body() dto: AnalyzeDto) {
    return this.routes.analyze(user, dto as { origin?: RouteEndpoint; destination?: RouteEndpoint } & AnalyzeDto, { precise: true });
  }
}
