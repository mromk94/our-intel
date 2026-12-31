import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength, ValidateNested, IsBoolean, IsObject } from 'class-validator';
import { Type } from 'class-transformer';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { STAFF_READ } from '../../common/auth/staff-roles';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { NotificationsService } from './notifications.service';
import { NotificationDispatchService } from './dispatch.service';
import type { NotificationPrefs } from './prefs';

class QuietHoursDto {
  @Matches(/^([01]?\d|2[0-3]):[0-5]\d$/) start!: string;
  @Matches(/^([01]?\d|2[0-3]):[0-5]\d$/) end!: string;
}

class PrefsDto {
  @IsOptional() @IsBoolean() muted?: boolean;
  @IsOptional() @IsObject() kinds?: Record<string, boolean>;
  @IsOptional() @ValidateNested() @Type(() => QuietHoursDto) quietHours?: QuietHoursDto;
  @IsOptional() @IsBoolean() emergencyAlerts?: boolean;
}

class DeviceDto {
  @IsIn(['ios', 'android', 'web']) kind!: string;
  @IsString() @MaxLength(512) pushToken!: string;
}

class AckDto {
  @IsString() eventId!: string;
}

@ApiTags('notifications')
@ApiBearerAuth()
@Controller({ path: 'notifications', version: '1' })
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly dispatch: NotificationDispatchService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'My notifications — cursor paginated' })
  list(@CurrentUser() user: User, @Query() q: CursorQueryDto) {
    return this.notifications.list(user.id, q);
  }

  @Get('preferences')
  @ApiOperation({ summary: 'My notification preferences — kinds, quiet hours, emergency' })
  prefs(@CurrentUser() user: User) {
    return this.notifications.getPrefs(user.id);
  }

  @Patch('preferences')
  @ApiOperation({ summary: 'Update notification preferences (merged)' })
  updatePrefs(@CurrentUser() user: User, @Body() dto: PrefsDto) {
    return this.notifications.updatePrefs(user.id, dto as NotificationPrefs);
  }

  @Post('devices')
  @ApiOperation({ summary: 'Register a device push token' })
  registerDevice(@CurrentUser() user: User, @Body() dto: DeviceDto) {
    return this.notifications.registerDevice(user.id, dto.kind, dto.pushToken);
  }

  @Get('queue/stats')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'Outbox + delivery + socket queue monitoring (staff)' })
  queueStats() {
    return this.dispatch.queueStats();
  }

  @Post('deliveries/ack')
  @ApiOperation({ summary: 'Acknowledge a delivery by eventId (REST alternative to socket ack)' })
  ack(@CurrentUser() user: User, @Body() dto: AckDto) {
    return this.dispatch.ackDelivery(dto.eventId, user.id);
  }

  @Post(':id/read')
  @ApiOperation({ summary: 'Mark one notification read' })
  markRead(@CurrentUser() user: User, @Param('id') id: string) {
    return this.notifications.markRead(user.id, id);
  }

  @Post('read-all')
  @ApiOperation({ summary: 'Mark all notifications read' })
  markAllRead(@CurrentUser() user: User) {
    return this.notifications.markAllRead(user.id);
  }
}
