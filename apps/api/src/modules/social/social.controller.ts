import { Controller, Delete, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { SocialService } from './social.service';

@ApiTags('social')
@ApiBearerAuth()
@Controller({ path: 'social', version: '1' })
export class SocialController {
  constructor(private readonly social: SocialService) {}

  @Post('follow/:userId')
  @ApiOperation({ summary: 'Follow a user' })
  follow(@CurrentUser() user: User, @Param('userId') userId: string) {
    return this.social.follow(user.id, userId);
  }

  @Delete('follow/:userId')
  @ApiOperation({ summary: 'Unfollow a user' })
  unfollow(@CurrentUser() user: User, @Param('userId') userId: string) {
    return this.social.unfollow(user.id, userId);
  }

  @Post('block/:userId')
  @ApiOperation({ summary: 'Block a user' })
  block(@CurrentUser() user: User, @Param('userId') userId: string) {
    return this.social.block(user.id, userId);
  }

  @Delete('block/:userId')
  unblock(@CurrentUser() user: User, @Param('userId') userId: string) {
    return this.social.unblock(user.id, userId);
  }

  @Post('mute/:userId')
  @ApiOperation({ summary: 'Mute a user' })
  mute(@CurrentUser() user: User, @Param('userId') userId: string) {
    return this.social.mute(user.id, userId);
  }

  @Delete('mute/:userId')
  unmute(@CurrentUser() user: User, @Param('userId') userId: string) {
    return this.social.unmute(user.id, userId);
  }

  @Post('areas/:adminAreaId/follow')
  @ApiOperation({ summary: 'Follow a geographical area' })
  followArea(@CurrentUser() user: User, @Param('adminAreaId') adminAreaId: string) {
    return this.social.followArea(user.id, adminAreaId);
  }

  @Delete('areas/:adminAreaId/follow')
  unfollowArea(@CurrentUser() user: User, @Param('adminAreaId') adminAreaId: string) {
    return this.social.unfollowArea(user.id, adminAreaId);
  }
}
