import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsString, IsUUID, MaxLength } from 'class-validator';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { MessagingService } from './messaging.service';

class CreateConversationDto {
  @IsUUID() otherUserId!: string;
}

class SendMessageDto {
  @IsString() @MaxLength(4000) body!: string;
}

@ApiTags('messaging')
@ApiBearerAuth()
@Controller({ path: 'messaging', version: '1' })
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get('conversations')
  @ApiOperation({ summary: 'My conversations' })
  conversations(@CurrentUser() user: User, @Query() q: CursorQueryDto) {
    return this.messaging.conversations(user.id, q);
  }

  @Post('conversations')
  @ApiOperation({ summary: 'Open (or reuse) a direct conversation' })
  openConversation(@CurrentUser() user: User, @Body() dto: CreateConversationDto) {
    return this.messaging.openDirect(user.id, dto.otherUserId);
  }

  @Get('conversations/:id/messages')
  @ApiOperation({ summary: 'Messages in a conversation — cursor paginated' })
  messages(@CurrentUser() user: User, @Param('id') id: string, @Query() q: CursorQueryDto) {
    return this.messaging.messages(user.id, id, q);
  }

  @Post('conversations/:id/messages')
  send(@CurrentUser() user: User, @Param('id') id: string, @Body() dto: SendMessageDto) {
    return this.messaging.send(user.id, id, dto.body);
  }
}
