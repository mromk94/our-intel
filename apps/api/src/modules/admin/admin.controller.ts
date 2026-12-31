import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { UserStatus, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { AdminService } from './admin.service';

class SetUserStatusDto {
  @IsEnum(UserStatus) status!: UserStatus;
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller({ path: 'admin', version: '1' })
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('users')
  @ApiOperation({ summary: 'User list — cursor paginated' })
  users(@Query() q: CursorQueryDto) {
    return this.admin.users(q);
  }

  @Patch('users/:id/status')
  @ApiOperation({ summary: 'Suspend / activate a user' })
  setUserStatus(@CurrentUser() actor: User, @Param('id') id: string, @Body() dto: SetUserStatusDto) {
    return this.admin.setUserStatus(actor.id, id, dto.status);
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'Audit log — cursor paginated' })
  auditLogs(@Query() q: CursorQueryDto) {
    return this.admin.auditLogs(q);
  }
}
