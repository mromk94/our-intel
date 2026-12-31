import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { CreateIntelDto, DraftIntelDto, LifecycleDto } from './intel.dto';
import { IntelService } from './intel.service';

@ApiTags('intel')
@Controller({ path: 'intel', version: '1' })
export class IntelController {
  constructor(private readonly intel: IntelService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Public report feed — cursor paginated' })
  list(@Query() q: CursorQueryDto, @CurrentUser() user?: User) {
    return this.intel.list(q, user);
  }

  @Get('drafts')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'My unfinished drafts (composer resume)' })
  drafts(@CurrentUser() user: User) {
    return this.intel.listDrafts(user);
  }

  @Post('drafts')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a draft — composer autosave target' })
  createDraft(@CurrentUser() user: User, @Body() dto: DraftIntelDto) {
    return this.intel.createDraft(user, dto);
  }

  @Post(':id/publish')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Publish a draft — validates location + category' })
  publish(@Param('id') id: string, @CurrentUser() user: User) {
    return this.intel.publish(id, user);
  }

  @Post(':id/correct')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Mark a published report as corrected' })
  correct(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: LifecycleDto) {
    return this.intel.correct(id, user, dto.reason);
  }

  @Get(':id/revisions')
  @Public()
  @ApiOperation({ summary: 'Append-only revision history' })
  revisions(@Param('id') id: string, @CurrentUser() user?: User) {
    return this.intel.revisions(id, user);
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
  @ApiOperation({ summary: 'Edit a report — drafts autosave; published records a revision' })
  update(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: DraftIntelDto) {
    return this.intel.update(id, user, dto);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Retract (author) or remove (staff) a report' })
  remove(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: LifecycleDto) {
    return this.intel.remove(id, user, dto.reason);
  }
}
