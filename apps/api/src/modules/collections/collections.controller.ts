import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { CollectionKind, GeoTargetType, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { CollectionsService } from './collections.service';

class CreateCollectionDto {
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsBoolean() isPrivate?: boolean;
  /** CUSTOM groups saved reports; WATCH groups followed places. */
  @IsOptional() @IsEnum(CollectionKind) kind?: CollectionKind;
}

class AddAreaDto {
  @IsEnum(GeoTargetType) type!: GeoTargetType;
  @IsUUID() geoId!: string;
}

@ApiTags('collections')
@ApiBearerAuth()
@Controller({ path: 'collections', version: '1' })
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Get()
  @ApiOperation({ summary: 'My collections' })
  list(@CurrentUser() user: User, @Query() q: CursorQueryDto) {
    return this.collections.list(user.id, q);
  }

  @Post()
  create(@CurrentUser() user: User, @Body() dto: CreateCollectionDto) {
    return this.collections.create(user.id, dto);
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
