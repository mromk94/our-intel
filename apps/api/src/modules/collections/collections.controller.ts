import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { CollectionsService } from './collections.service';

class CreateCollectionDto {
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsBoolean() isPrivate?: boolean;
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
}
