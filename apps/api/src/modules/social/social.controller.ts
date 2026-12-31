import { Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GeoTargetType, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { SocialService } from './social.service';

@ApiTags('social')
@ApiBearerAuth()
@Controller({ path: 'social', version: '1' })
export class SocialController {
  constructor(private readonly social: SocialService) {}

  @Post('follow/:userId')
  @ApiOperation({ summary: 'Follow a user (idempotent; blocked pairs rejected)' })
  follow(@CurrentUser() user: User, @Param('userId') userId: string) {
    return this.social.follow(user.id, userId);
  }

  @Delete('follow/:userId')
  @ApiOperation({ summary: 'Unfollow a user' })
  unfollow(@CurrentUser() user: User, @Param('userId') userId: string) {
    return this.social.unfollow(user.id, userId);
  }

  @Post('block/:userId')
  @ApiOperation({ summary: 'Block a user — severs both follow edges' })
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

  // ---- geographic subscriptions (Prompt 09) --------------------------

  @Post('geo/:type/:id/follow')
  @ApiOperation({ summary: 'Follow a country / admin area / locality / landmark' })
  followGeo(@CurrentUser() user: User, @Param('type') type: GeoTargetType, @Param('id') id: string) {
    return this.social.followGeo(user.id, type, id);
  }

  @Delete('geo/:type/:id/follow')
  @ApiOperation({ summary: 'Unfollow a geographic entity' })
  unfollowGeo(@CurrentUser() user: User, @Param('type') type: GeoTargetType, @Param('id') id: string) {
    return this.social.unfollowGeo(user.id, type, id);
  }

  @Get('geo/following')
  @ApiOperation({ summary: 'My geographic subscriptions' })
  geoFollowing(@CurrentUser() user: User) {
    return this.social.myGeoFollows(user.id);
  }

  // ------------------------------------------------------------------
  // lists
  // ------------------------------------------------------------------

  @Get('followers')
  @ApiOperation({ summary: 'Your followers (cursor paginated)' })
  myFollowers(@CurrentUser() user: User, @Query() q: CursorQueryDto) {
    return this.social.followers(user.id, q);
  }

  @Get('followers/:userId')
  @ApiOperation({ summary: 'A user\'s followers (cursor paginated)' })
  userFollowers(@Param('userId') userId: string, @Query() q: CursorQueryDto) {
    return this.social.followers(userId, q);
  }

  @Get('following')
  @ApiOperation({ summary: 'Who you follow (cursor paginated)' })
  myFollowing(@CurrentUser() user: User, @Query() q: CursorQueryDto) {
    return this.social.following(user.id, q);
  }

  @Get('following/:userId')
  @ApiOperation({ summary: 'Who a user follows (cursor paginated)' })
  userFollowing(@Param('userId') userId: string, @Query() q: CursorQueryDto) {
    return this.social.following(userId, q);
  }

  @Get('blocked')
  @ApiOperation({ summary: 'Users you blocked' })
  blocked(@CurrentUser() user: User, @Query() q: CursorQueryDto) {
    return this.social.blocked(user.id, q);
  }

  @Get('muted')
  @ApiOperation({ summary: 'Users you muted' })
  muted(@CurrentUser() user: User, @Query() q: CursorQueryDto) {
    return this.social.muted(user.id, q);
  }

  @Get('relationship/:userId')
  @ApiOperation({ summary: 'Your edge state with another user (following/blocked/muted/followedBy)' })
  relationship(@CurrentUser() user: User, @Param('userId') userId: string) {
    return this.social.relationship(user.id, userId);
  }
}
