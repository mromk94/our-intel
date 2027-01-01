import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IncidentStatus, NotificationFrequency } from '@prisma/client';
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

class FollowIncidentDto {
  @IsOptional() @IsEnum(NotificationFrequency) frequency?: NotificationFrequency;
}

class SetFollowFrequencyDto {
  @IsEnum(NotificationFrequency) frequency!: NotificationFrequency;
}

class IncidentUpdateDto {
  @IsString() @MaxLength(2000) body!: string;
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

  @Get(':id/room')
  @Public()
  @ApiOperation({ summary: 'Incident Room — aggregate workspace payload (Prompt 16)' })
  room(@Param('id') id: string, @CurrentUser() viewer?: User) {
    return this.incidents.room(id, viewer);
  }

  @Post(':id/follow')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Follow an incident room — optional frequency (INSTANT/DIGEST/MUTED)' })
  follow(@Param('id') id: string, @Body() dto: FollowIncidentDto, @CurrentUser() user: User) {
    return this.incidents.follow(id, user, dto.frequency);
  }

  @Delete(':id/follow')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Unfollow an incident room' })
  unfollow(@Param('id') id: string, @CurrentUser() user: User) {
    return this.incidents.unfollow(id, user);
  }

  @Patch(':id/follow')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Change incident-follow notification frequency' })
  setFrequency(@Param('id') id: string, @Body() dto: SetFollowFrequencyDto, @CurrentUser() user: User) {
    return this.incidents.follow(id, user, dto.frequency);
  }

  @Post(':id/updates')
  @ApiBearerAuth()
  @Roles(...MODERATION)
  @ApiOperation({ summary: 'Post an incident-room update (staff) — fans out to followers' })
  addUpdate(@Param('id') id: string, @Body() dto: IncidentUpdateDto, @CurrentUser() staff: User) {
    return this.incidents.addUpdate(id, staff, dto.body);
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
