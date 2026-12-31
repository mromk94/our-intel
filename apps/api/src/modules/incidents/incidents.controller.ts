import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IncidentStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { MODERATION } from '../../common/auth/staff-roles';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { IncidentsService } from './incidents.service';

class CreateIncidentDto {
  @IsString() @MaxLength(200) title!: string;
  @IsOptional() @IsString() @MaxLength(2000) summary?: string;
  @IsUUID() countryId!: string;
  @IsOptional() @IsUUID() adminAreaId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
}

class UpdateIncidentStatusDto {
  @IsEnum(IncidentStatus) status!: IncidentStatus;
}

@ApiTags('incidents')
@Controller({ path: 'incidents', version: '1' })
export class IncidentsController {
  constructor(private readonly incidents: IncidentsService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Incident list — cursor paginated' })
  list(@Query() q: CursorQueryDto) {
    return this.incidents.list(q);
  }

  @Get(':id')
  @Public()
  @ApiOperation({ summary: 'Incident detail with linked reports' })
  findOne(@Param('id') id: string) {
    return this.incidents.findOne(id);
  }

  @Post()
  @ApiBearerAuth()
  @Roles(...MODERATION)
  @ApiOperation({ summary: 'Open an incident (moderator)' })
  create(@Body() dto: CreateIncidentDto) {
    return this.incidents.create(dto);
  }

  @Post(':id/reports/:reportId')
  @ApiBearerAuth()
  @Roles(...MODERATION)
  @ApiOperation({ summary: 'Link a report to an incident (moderator)' })
  linkReport(@Param('id') id: string, @Param('reportId') reportId: string, @CurrentUser() _u: User) {
    return this.incidents.linkReport(id, reportId);
  }

  @Patch(':id/status')
  @ApiBearerAuth()
  @Roles(...MODERATION)
  @ApiOperation({ summary: 'Update incident status — RESOLVED/CLOSED fans out resolution alerts' })
  updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateIncidentStatusDto,
    @CurrentUser() staff: User,
  ) {
    return this.incidents.updateStatus(id, dto.status, staff);
  }
}
