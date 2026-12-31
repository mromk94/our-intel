import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import {
  IsBoolean,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { ShortsService } from './shorts.service';

class PublishShortDto {
  @IsString() @Length(1, 2000) description!: string;
  @IsOptional() @IsString() @MaxLength(200) title?: string;
  @IsUUID() countryId!: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() subcategoryId?: string;
  @IsOptional() @IsUUID() adminAreaId?: string;
  @IsOptional() @IsUUID() localityId?: string;
  @IsOptional() @IsUUID() landmarkId?: string;
  @IsLongitude() lng!: number;
  @IsLatitude() lat!: number;
  @IsOptional() @IsLongitude() restrictedLng?: number;
  @IsOptional() @IsLatitude() restrictedLat?: number;
  @IsOptional() @IsUUID() linkedReportId?: string;
  @IsOptional() @IsBoolean() anonymousDisplay?: boolean;
  @IsOptional() @IsString() @Length(2, 5) language?: string;
  @IsOptional() @IsString() @MaxLength(300) addressText?: string;
}

class ViewDto {
  @IsOptional() @IsInt() @Min(0) @Max(3_600_000) watchMs?: number;
}

class CaptionsDto {
  @IsString() @MaxLength(500) captionUrl!: string;
}

@ApiTags('shorts')
@Controller({ path: 'shorts', version: '1' })
export class ShortsController {
  constructor(private readonly shorts: ShortsService) {}

  @Post()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Publish an Intel Short — creates a SHORT report; attach video via media sign/complete (≤60s)' })
  publish(@CurrentUser() user: User, @Body() dto: PublishShortDto) {
    return this.shorts.publish(user, dto);
  }

  @Get()
  @Public()
  @ApiOperation({ summary: 'Shorts discovery feed — scored by follows/geo/categories/freshness/evidence, never raw engagement' })
  feed(@Query() q: CursorQueryDto, @CurrentUser() viewer?: User) {
    return this.shorts.feed(q, viewer);
  }

  @Get(':id')
  @Public()
  @ApiOperation({ summary: 'Single short + stream metadata (renditions, poster, captions)' })
  get(@Param('id') id: string, @CurrentUser() viewer?: User) {
    return this.shorts.get(id, viewer);
  }

  @Post(':id/view')
  @Public()
  @ApiOperation({ summary: 'Record a view — deduplicated per viewer per day; watchMs accumulates' })
  view(@Param('id') id: string, @CurrentUser() viewer: User | undefined, @Body() dto: ViewDto) {
    return this.shorts.view(id, viewer, dto.watchMs ?? 0);
  }

  @Put(':id/captions')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Set the caption track URL (WebVTT) — author only' })
  captions(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: CaptionsDto) {
    return this.shorts.setCaptions(id, user, dto.captionUrl);
  }
}
