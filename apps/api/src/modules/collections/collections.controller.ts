import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsBoolean, IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CollectionKind, CollectionMemberRole, GeoTargetType, Visibility, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { CollectionsService, type RefreshSpec } from './collections.service';

class CreateCollectionDto {
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsBoolean() isPrivate?: boolean;
  /** CUSTOM groups saved reports; WATCH groups followed places. */
  @IsOptional() @IsEnum(CollectionKind) kind?: CollectionKind;
  /** RESTRICTED (private) or PUBLIC — share with members for collaboration. */
  @IsOptional() @IsEnum(Visibility) visibility?: Visibility;
}

class UpdateCollectionDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsEnum(Visibility) visibility?: Visibility;
}

class AddAreaDto {
  @IsEnum(GeoTargetType) type!: GeoTargetType;
  @IsUUID() geoId!: string;
}

class ShareDto {
  @IsString() @MaxLength(64) handle!: string;
  @IsOptional() @IsEnum(CollectionMemberRole) role?: CollectionMemberRole;
}

class RefreshSpecDto {
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @IsString() categoryId?: string;
  @IsOptional() @IsString() subcategoryId?: string;
  @IsOptional() @IsString() countryId?: string;
  @IsOptional() @IsString() adminAreaId?: string;
  @IsOptional() @IsString() localityId?: string;
  @IsOptional() @IsString() verification?: string;
  @IsOptional() @IsString() incidentStatus?: string;
  @Type(() => Number) @IsInt() @Min(15) @Max(10080) intervalMin!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) maxItems?: number;
}

@ApiTags('collections')
@ApiBearerAuth()
@Controller({ path: 'collections', version: '1' })
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Get()
  @ApiOperation({ summary: 'My collections + collections shared with me' })
  list(@CurrentUser() user: User, @Query() q: CursorQueryDto) {
    return this.collections.list(user.id, q);
  }

  @Post()
  create(@CurrentUser() user: User, @Body() dto: CreateCollectionDto) {
    return this.collections.create(user.id, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Collection detail — items, members, refresh config, provenance' })
  get(@CurrentUser() user: User, @Param('id') id: string) {
    return this.collections.get(user.id, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: UpdateCollectionDto) {
    return this.collections.update(user.id, id, dto);
  }

  @Post(':id/items/:reportId')
  @ApiOperation({ summary: 'Save a report into a collection' })
  addItem(@CurrentUser() user: User, @Param('id') id: string, @Param('reportId') reportId: string) {
    return this.collections.addItem(user.id, id, reportId);
  }

  @Delete(':id/items/:reportId')
  removeItem(@CurrentUser() user: User, @Param('id') id: string, @Param('reportId') reportId: string) {
    return this.collections.removeItem(user.id, id, reportId);
  }

  @Delete(':id')
  remove(@CurrentUser() user: User, @Param('id') id: string) {
    return this.collections.remove(user.id, id);
  }

  @Post(':id/members')
  @ApiOperation({ summary: 'Share the collection — VIEWER reads, EDITOR collaborates' })
  share(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: ShareDto) {
    return this.collections.share(user, id, dto.handle, dto.role ?? 'VIEWER');
  }

  @Delete(':id/members/:userId')
  @ApiOperation({ summary: 'Remove a member (owner) or leave (self)' })
  unshare(@CurrentUser() user: User, @Param('id') id: string, @Param('userId') memberUserId: string) {
    return this.collections.unshare(user, id, memberUserId);
  }

  @Put(':id/refresh')
  @ApiOperation({ summary: 'Configure auto-refresh — a saved search re-run on an interval' })
  configureRefresh(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: RefreshSpecDto) {
    return this.collections.configureRefresh(user.id, id, dto as RefreshSpec);
  }

  @Delete(':id/refresh')
  @ApiOperation({ summary: 'Disable auto-refresh' })
  disableRefresh(@CurrentUser() user: User, @Param('id') id: string) {
    return this.collections.configureRefresh(user.id, id, null);
  }

  @Post(':id/refresh/run')
  @ApiOperation({ summary: 'Run the refresh spec now' })
  async runRefresh(@CurrentUser() user: User, @Param('id') id: string) {
    await this.collections.configureRefreshGuard(user.id, id);
    return this.collections.runRefresh(id, new Date(), { manual: true });
  }

  @Get(':id/events')
  @ApiOperation({ summary: 'Activity history — who/what changed the collection' })
  events(@CurrentUser() user: User, @Param('id') id: string, @Query() q: CursorQueryDto) {
    return this.collections.events(user.id, id, q);
  }

  @Post(':id/areas')
  @ApiOperation({ summary: 'Follow a place and file it under a WATCH collection' })
  addArea(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: AddAreaDto) {
    return this.collections.addArea(user.id, id, dto.type, dto.geoId);
  }

  @Delete(':id/areas/:followId')
  @ApiOperation({ summary: 'Remove a followed place from a WATCH collection' })
  removeArea(@CurrentUser() user: User, @Param('id') id: string, @Param('followId') followId: string) {
    return this.collections.removeArea(user.id, id, followId);
  }
}
