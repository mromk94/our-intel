import {
  Body, Controller, Delete, Get, Param, Patch, Post, Put, Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ContentReportReason, ReactionKind, type User } from '@prisma/client';
import {
  IsEnum, IsOptional, IsString, IsUUID, Length, MaxLength,
} from 'class-validator';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { InteractionsService } from './interactions.service';

class CommentBodyDto {
  @IsString() @Length(1, 1000) body!: string;
  @IsOptional() @IsUUID() parentId?: string;
}

class EditCommentDto {
  @IsString() @Length(1, 1000) body!: string;
}

class ReportContentDto {
  @IsEnum(ContentReportReason) reason!: ContentReportReason;
  @IsOptional() @IsString() @MaxLength(500) detail?: string;
}

@ApiTags('interactions')
@Controller({ version: '1' })
export class InteractionsController {
  constructor(private readonly interactions: InteractionsService) {}

  // ---- comments ----------------------------------------------------------
  @Get('intel/:id/comments')
  @Public()
  @ApiOperation({ summary: 'Top-level comments + reply previews — cursor paginated' })
  comments(@Param('id') id: string, @Query() q: CursorQueryDto, @CurrentUser() viewer?: User) {
    return this.interactions.comments(id, q, viewer);
  }

  @Get('comments/:id/replies')
  @Public()
  @ApiOperation({ summary: 'Replies to a comment — cursor paginated' })
  replies(@Param('id') id: string, @Query() q: CursorQueryDto, @CurrentUser() viewer?: User) {
    return this.interactions.replies(id, q, viewer);
  }

  @Post('intel/:id/comments')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Comment or reply on a report' })
  addComment(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: CommentBodyDto) {
    return this.interactions.addComment(id, user, dto);
  }

  // ---- incident-room discussion (Prompt 16) -------------------------------

  @Get('incidents/:id/comments')
  @Public()
  @ApiOperation({ summary: 'Incident room discussion — top-level comments + reply previews' })
  incidentComments(@Param('id') id: string, @Query() q: CursorQueryDto, @CurrentUser() viewer?: User) {
    return this.interactions.incidentComments(id, q, viewer);
  }

  @Post('incidents/:id/comments')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Comment or reply in an incident room' })
  addIncidentComment(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: CommentBodyDto) {
    return this.interactions.addIncidentComment(id, user, dto);
  }

  @Patch('comments/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Edit your comment' })
  editComment(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: EditCommentDto) {
    return this.interactions.editComment(id, user, dto.body);
  }

  @Delete('comments/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete your comment (soft) — staff can remove any' })
  deleteComment(@Param('id') id: string, @CurrentUser() user: User) {
    return this.interactions.deleteComment(id, user);
  }

  // ---- reactions -----------------------------------------------------------
  @Put('intel/:id/reactions/:kind')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'React to a report — idempotent per kind' })
  react(@Param('id') id: string, @Param('kind') kind: string, @CurrentUser() user: User) {
    return this.interactions.react('REPORT', id, kind as ReactionKind, user);
  }

  @Delete('intel/:id/reactions/:kind')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Remove your reaction' })
  unreact(@Param('id') id: string, @Param('kind') kind: string, @CurrentUser() user: User) {
    return this.interactions.unreact('REPORT', id, kind as ReactionKind, user);
  }

  @Put('comments/:id/reactions/:kind')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'React to a comment' })
  reactComment(@Param('id') id: string, @Param('kind') kind: string, @CurrentUser() user: User) {
    return this.interactions.react('COMMENT', id, kind as ReactionKind, user);
  }

  @Delete('comments/:id/reactions/:kind')
  @ApiBearerAuth()
  removeCommentReaction(@Param('id') id: string, @Param('kind') kind: string, @CurrentUser() user: User) {
    return this.interactions.unreact('COMMENT', id, kind as ReactionKind, user);
  }

  // ---- reposts / bookmarks / report ----------------------------------------
  @Post('intel/:id/repost')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Repost into your followers’ feeds (idempotent)' })
  repost(@Param('id') id: string, @CurrentUser() user: User) {
    return this.interactions.repost(id, user);
  }

  @Delete('intel/:id/repost')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Undo repost' })
  unrepost(@Param('id') id: string, @CurrentUser() user: User) {
    return this.interactions.unrepost(id, user);
  }

  @Post('intel/:id/bookmark')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Bookmark a report (idempotent)' })
  bookmark(@Param('id') id: string, @CurrentUser() user: User) {
    return this.interactions.bookmark(id, user);
  }

  @Delete('intel/:id/bookmark')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Remove bookmark' })
  unbookmark(@Param('id') id: string, @CurrentUser() user: User) {
    return this.interactions.unbookmark(id, user);
  }

  @Get('bookmarks')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'My bookmarks — cursor paginated' })
  myBookmarks(@CurrentUser() user: User, @Query() q: CursorQueryDto) {
    return this.interactions.myBookmarks(user, q);
  }

  @Post('intel/:id/report')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Report content to moderators' })
  report(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: ReportContentDto) {
    return this.interactions.reportContent('REPORT', id, dto, user);
  }

  @Post('comments/:id/report')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Report a comment to moderators' })
  reportComment(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: ReportContentDto) {
    return this.interactions.reportContent('COMMENT', id, dto, user);
  }
}
