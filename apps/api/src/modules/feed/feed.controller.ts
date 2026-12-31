import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { FeedService } from './feed.service';

class FeedQueryDto extends CursorQueryDto {
  @IsOptional() @IsUUID() adminAreaId?: string;
  @IsOptional() @IsUUID() countryId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
}

@ApiTags('feed')
@Controller({ path: 'feed', version: '1' })
export class FeedController {
  constructor(private readonly feed: FeedService) {}

  @Get('global')
  @Public()
  @ApiOperation({ summary: 'Global feed — public reports, cursor paginated' })
  global(@Query() q: FeedQueryDto, @CurrentUser() user?: User) {
    return this.feed.list('global', q, user);
  }

  @Get('local')
  @ApiOperation({ summary: 'Local feed — reports in a followed/specified area' })
  local(@Query() q: FeedQueryDto, @CurrentUser() user: User) {
    return this.feed.list('local', q, user);
  }

  @Get('following')
  @ApiOperation({ summary: 'Following feed — reports from followed users/areas' })
  following(@Query() q: FeedQueryDto, @CurrentUser() user: User) {
    return this.feed.list('following', q, user);
  }
}
