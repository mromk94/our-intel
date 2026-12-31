import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { CreateIntelDto, UpdateIntelDto } from './intel.dto';
import { IntelService } from './intel.service';

@ApiTags('intel')
@Controller({ path: 'intel', version: '1' })
export class IntelController {
  constructor(private readonly intel: IntelService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Public report feed — cursor paginated' })
  list(@Query() q: CursorQueryDto) {
    return this.intel.list(q);
  }

  @Get(':id')
  @Public()
  @ApiOperation({ summary: 'Report detail by UUID or public ref' })
  findOne(@Param('id') id: string, @CurrentUser() user?: User) {
    return this.intel.findOne(id, user);
  }

  @Post()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Publish a report' })
  create(@CurrentUser() user: User, @Body() dto: CreateIntelDto) {
    return this.intel.create(user, dto);
  }

  @Patch(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Edit a report (records a revision)' })
  update(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: UpdateIntelDto) {
    return this.intel.update(id, user, dto);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Retract a report (soft delete)' })
  remove(@Param('id') id: string, @CurrentUser() user: User) {
    return this.intel.remove(id, user);
  }
}
