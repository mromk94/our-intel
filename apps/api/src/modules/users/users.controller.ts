import { Body, Controller, Delete, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import type { ResidencyLevel, User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { UsersService } from './users.service';

class UpdateProfileDto {
  @IsOptional() @IsString() @MaxLength(80) displayName?: string;
  @IsOptional() @IsString() @MaxLength(500) bio?: string;
  @IsOptional() @IsString() avatarUrl?: string;
  @IsOptional() @IsUUID() homeLocalityId?: string;
  @IsOptional() @IsUUID() countryId?: string;
  @IsOptional() @IsEnum(['UNDECLARED', 'TOURIST', 'RESIDENT', 'CITIZEN']) residencyLevel?: ResidencyLevel;
}

class PrivacyDto {
  @IsObject() privacy!: Record<string, unknown>;
}

class PersonalizationDto {
  @IsObject() personalization!: Record<string, unknown>;
}

class SearchQueryDto extends CursorQueryDto {
  @IsString() @MinLength(1) q!: string;
}

@ApiTags('users')
@Controller({ path: 'users', version: '1' })
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Current user + profile' })
  me(@CurrentUser() user: User) {
    return this.users.me(user.id);
  }

  @Get('search')
  @Public()
  @ApiOperation({ summary: 'Search users by handle/display name' })
  search(@Query() q: SearchQueryDto, @CurrentUser() viewer?: User) {
    return this.users.search(q.q, q, viewer);
  }

  @Get(':handle')
  @Public()
  @ApiOperation({ summary: 'Public profile by handle' })
  byHandle(@Param('handle') handle: string, @CurrentUser() viewer?: User) {
    return this.users.byHandle(handle, viewer);
  }

  @Get(':handle/civic')
  @Public()
  @ApiOperation({ summary: 'A member’s civic identity — rank, badges, distinctions (honors display prefs)' })
  civicByHandle(@Param('handle') handle: string, @CurrentUser() viewer?: User) {
    return this.users.civicByHandle(handle, viewer);
  }

  @Get(':handle/reports')
  @Public()
  @ApiOperation({ summary: 'A user\u2019s published public reports' })
  reportsByHandle(
    @Param('handle') handle: string,
    @Query() q: CursorQueryDto,
    @CurrentUser() viewer?: User,
  ) {
    return this.users.reportsByHandle(handle, q, viewer);
  }

  @Patch('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update own profile' })
  updateMe(@CurrentUser() user: User, @Body() dto: UpdateProfileDto) {
    return this.users.updateProfile(user.id, dto);
  }

  @Patch('me/privacy')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update own privacy settings (merged patch)' })
  updatePrivacy(@CurrentUser() user: User, @Body() dto: PrivacyDto) {
    return this.users.updatePrivacy(user.id, dto.privacy);
  }

  @Patch('me/personalization')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update interface/feed/media/shortcut preferences (merged patch)' })
  updatePersonalization(@CurrentUser() user: User, @Body() dto: PersonalizationDto) {
    return this.users.updatePersonalization(user.id, dto.personalization);
  }

  @Get('me/export')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Full personal-data export (data portability — never includes password/token hashes)' })
  exportData(@CurrentUser() user: User) {
    return this.users.exportData(user.id);
  }

  @Delete('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Permanently delete my account — anonymizes identity, revokes all sessions' })
  deleteAccount(@CurrentUser() user: User) {
    return this.users.deleteAccount(user.id);
  }
}
