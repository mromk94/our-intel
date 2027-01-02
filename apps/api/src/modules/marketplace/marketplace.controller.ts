import {
  Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString,
  IsUUID, Max, MaxLength, Min, MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { MarketplaceCategory, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { STAFF_READ, TRUST_SAFETY } from '../../common/auth/staff-roles';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { MarketplaceService } from './marketplace.service';

class DirectoryQueryDto {
  @IsOptional() @IsIn(Object.values(MarketplaceCategory)) category?: MarketplaceCategory;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(['rating', 'installs', 'newest']) sort?: 'rating' | 'installs' | 'newest';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

class DeveloperProfileDto {
  @IsString() @MinLength(2) @MaxLength(80) displayName!: string;
  @IsOptional() @IsString() @MaxLength(500) bio?: string;
  @IsOptional() @IsString() @MaxLength(300) website?: string;
}

class CreateListingDto {
  @IsUUID() agentId!: string;
  @IsIn(Object.values(MarketplaceCategory)) category!: MarketplaceCategory;
  @IsString() @MinLength(10) @MaxLength(160) tagline!: string;
  @IsString() @MinLength(40) @MaxLength(10000) description!: string;
  @IsOptional() @IsString() @MaxLength(16) icon?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(200, { each: true }) capabilities?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(200, { each: true }) dataAccess?: string[];
  @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) @MaxLength(60, { each: true }) requestedScopes!: string[];
  @IsOptional() @IsString() @MaxLength(40) preset?: string;
  @IsOptional() @IsString() @MaxLength(500) backgroundActivity?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(200, { each: true }) externalDeps?: string[];
  @IsString() @MaxLength(20) version!: string;
  @IsOptional() @IsString() @MaxLength(2000) changelog?: string;
}

class UpdateListingDto {
  @IsOptional() @IsIn(Object.values(MarketplaceCategory)) category?: MarketplaceCategory;
  @IsOptional() @IsString() @MinLength(10) @MaxLength(160) tagline?: string;
  @IsOptional() @IsString() @MinLength(40) @MaxLength(10000) description?: string;
  @IsOptional() @IsString() @MaxLength(16) icon?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(200, { each: true }) capabilities?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(200, { each: true }) dataAccess?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) @MaxLength(60, { each: true }) requestedScopes?: string[];
  @IsOptional() @IsString() @MaxLength(40) preset?: string;
  @IsOptional() @IsString() @MaxLength(500) backgroundActivity?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(200, { each: true }) externalDeps?: string[];
}

class ReleaseDto {
  @IsString() @MaxLength(20) version!: string;
  @IsOptional() @IsString() @MaxLength(2000) changelog?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) @MaxLength(60, { each: true }) requestedScopes?: string[];
}

class ReviewDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(5) rating!: number;
  @IsOptional() @IsString() @MaxLength(2000) body?: string;
}

class ReplyDto {
  @IsString() @MinLength(2) @MaxLength(1000) reply!: string;
}

class StaffReviewDto {
  @IsBoolean() approve!: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

class SuspendDto {
  @IsString() @MinLength(5) @MaxLength(500) reason!: string;
}

class VerifyDto {
  @IsBoolean() verified!: boolean;
}

@ApiTags('marketplace')
@ApiBearerAuth()
@Controller({ path: 'marketplace', version: '1' })
export class MarketplaceController {
  constructor(private readonly svc: MarketplaceService) {}

  /* -------------------------------------------------- public directory */

  @Public()
  @Get('categories')
  @ApiOperation({ summary: 'The six marketplace agent categories' })
  categories() {
    return this.svc.categories();
  }

  @Public()
  @Get('agents')
  @ApiOperation({ summary: 'Agent directory — published listings, filter + sort' })
  directory(@Query() q: DirectoryQueryDto) {
    return this.svc.directory({ category: q.category, search: q.q, sort: q.sort, limit: q.limit });
  }

  @Public()
  @Get('developers/:id')
  @ApiOperation({ summary: 'Developer profile + their published agents' })
  devProfile(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.developerProfile(id);
  }

  @Public()
  @Get('agents/:id')
  @ApiOperation({ summary: 'Listing detail — full pre-install disclosure' })
  detail(@CurrentUser() user: User | undefined, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.detail(id, user ? { id: user.id, staff: user.role !== 'USER' } : undefined);
  }

  @Public()
  @Get('agents/:id/reviews')
  @ApiOperation({ summary: 'Listing reviews' })
  reviews(@Param('id', ParseUUIDPipe) id: string, @Query() q: CursorQueryDto) {
    return this.svc.reviews(id, q);
  }

  /* ------------------------------------------------------ user surface */

  @Post('agents/:id/install')
  @ApiOperation({ summary: 'Install — connect this agent under the listing\'s declared permissions' })
  install(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.install(user, id);
  }

  @Get('installed')
  @ApiOperation({ summary: 'My marketplace installs' })
  installed(@CurrentUser() user: User) {
    return this.svc.installed(user.id);
  }

  @Post('agents/:id/reviews')
  @ApiOperation({ summary: 'Rate + review — one per installer' })
  review(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewDto) {
    return this.svc.review(user, id, dto.rating, dto.body);
  }

  @Post('reviews/:id/reply')
  @ApiOperation({ summary: 'Developer reply to a review' })
  reply(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplyDto) {
    return this.svc.reply(user, id, dto.reply);
  }

  @Delete('reviews/:id')
  @ApiOperation({ summary: 'Delete my review' })
  deleteReview(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteReview(user, id);
  }

  /* ----------------------------------------------------- developer ops */

  @Put('developer/profile')
  @ApiOperation({ summary: 'Create/update my marketplace developer profile' })
  upsertProfile(@CurrentUser() user: User, @Body() dto: DeveloperProfileDto) {
    return this.svc.upsertDeveloperProfile(user, dto);
  }

  @Get('developer/profile')
  @ApiOperation({ summary: 'My developer profile + listings' })
  myProfile(@CurrentUser() user: User) {
    return this.svc.myDeveloperProfile(user);
  }

  @Post('developer/listings')
  @ApiOperation({ summary: 'List an agent I registered (starts DRAFT)' })
  createListing(@CurrentUser() user: User, @Body() dto: CreateListingDto) {
    return this.svc.createListing(user, dto);
  }

  @Patch('developer/listings/:id')
  @ApiOperation({ summary: 'Edit my listing' })
  updateListing(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateListingDto) {
    return this.svc.updateListing(user, id, dto);
  }

  @Post('developer/listings/:id/submit')
  @ApiOperation({ summary: 'Submit for staff review' })
  submit(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.submit(user, id);
  }

  @Post('developer/listings/:id/versions')
  @ApiOperation({ summary: 'Release a new version — published listings re-enter review' })
  release(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReleaseDto) {
    return this.svc.release(user, id, dto);
  }

  @Post('developer/listings/:id/unpublish')
  @ApiOperation({ summary: 'Pull the listing back to draft' })
  unpublish(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.unpublish(user, id);
  }

  @Get('developer/listings/:id/analytics')
  @ApiOperation({ summary: 'Listing usage analytics — installs, executions, rating' })
  analytics(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.analytics(user, id);
  }

  /* --------------------------------------------------------- staff ops */

  @Get('staff/queue')
  @Roles(...STAFF_READ)
  @ApiOperation({ summary: 'Listings awaiting review' })
  queue(@Query() q: CursorQueryDto) {
    return this.svc.reviewQueue(q);
  }

  @Post('staff/listings/:id/review')
  @Roles(...TRUST_SAFETY)
  @ApiOperation({ summary: 'Approve → published · reject → back to developer with note' })
  staffReview(@CurrentUser() staff: User, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StaffReviewDto) {
    return this.svc.reviewListing(staff, id, dto.approve, dto.note);
  }

  @Post('staff/listings/:id/suspend')
  @Roles(...TRUST_SAFETY)
  @ApiOperation({ summary: 'Suspend listing + agent — tokens die, installs stop' })
  suspend(@CurrentUser() staff: User, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SuspendDto) {
    return this.svc.suspend(staff, id, dto.reason);
  }

  @Post('staff/listings/:id/reinstate')
  @Roles(...TRUST_SAFETY)
  @ApiOperation({ summary: 'Reinstate a suspended listing + agent' })
  reinstate(@CurrentUser() staff: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.reinstate(staff, id);
  }

  @Post('staff/developers/:id/verify')
  @Roles(...TRUST_SAFETY)
  @ApiOperation({ summary: 'Verify / unverify a developer identity' })
  verify(@CurrentUser() staff: User, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VerifyDto) {
    return this.svc.verifyDeveloper(staff, id, dto.verified);
  }
}
