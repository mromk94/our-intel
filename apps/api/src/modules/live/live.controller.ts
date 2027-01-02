import {
  Body, Controller, Get, Headers, Param, Patch, Post, Query, UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsBoolean, IsEnum, IsIn, IsInt, IsLatitude, IsLongitude, IsOptional,
  IsString, IsUUID, Length, Max, MaxLength, Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { BroadcastAccess, ContentReportReason, GeoPrecision } from '@prisma/client';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { MODERATION, STAFF_READ } from '../../common/auth/staff-roles';
import { ModerationService } from '../moderation/moderation.service';
import { LiveKitProvider } from './live.provider';
import { LiveService } from './live.service';

class StartBroadcastDto {
  @IsString() @Length(3, 140) title!: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsUUID() countryId!: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() adminAreaId?: string;
  @IsOptional() @IsUUID() localityId?: string;
  @IsOptional() @IsLatitude() lat?: number;
  @IsOptional() @IsLongitude() lng?: number;
  /** Location precision — exact GPS is never required to broadcast. */
  @IsOptional() @IsEnum(GeoPrecision) precision?: GeoPrecision;
  @IsOptional() @IsEnum(BroadcastAccess) access?: BroadcastAccess;
  @IsOptional() @IsBoolean() anonymousDisplay?: boolean;
  @IsOptional() @IsBoolean() recordingEnabled?: boolean;
  @IsOptional() @IsBoolean() allowReplay?: boolean;
  @IsOptional() @IsUUID() linkedReportId?: string;
}

class FeedQueryDto {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsString() @Length(2, 2) country?: string;
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @IsIn(['live', 'replays', 'all']) status?: 'live' | 'replays' | 'all';
}

class MessageDto {
  @IsString() @Length(1, 1000) body!: string;
  @IsOptional() @IsIn(['CHAT', 'QUESTION']) kind?: 'CHAT' | 'QUESTION';
}

class RecordingDto { @IsBoolean() enabled!: boolean; }
class TerminateDto { @IsString() @Length(10, 500) reason!: string; }
class EjectDto { @IsString() @Length(1, 200) identity!: string; }
class ReportDto { @IsEnum(ContentReportReason) reason!: ContentReportReason; @IsOptional() @IsString() @MaxLength(1000) detail?: string; }

@ApiTags('live')
@Controller({ path: 'live', version: '1' })
export class LiveController {
  constructor(
    private readonly live: LiveService,
    private readonly moderation: ModerationService,
    private readonly provider: LiveKitProvider,
  ) {}

  @Post()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Start a broadcast — creates the room and returns it; host token via /:id/host-token' })
  start(@CurrentUser() user: User, @Body() dto: StartBroadcastDto) {
    return this.live.start(user, dto);
  }

  @Get()
  @Public()
  @ApiOperation({ summary: 'Live discovery feed — status/category/country/search filters, viewer counts' })
  feed(@Query() q: FeedQueryDto, @CurrentUser() viewer?: User) {
    return this.live.feed(q, viewer);
  }

  @Get('map')
  @Public()
  @ApiOperation({ summary: 'Geographic live map — coordinates degraded to broadcaster-chosen precision' })
  map(@CurrentUser() viewer?: User) {
    return this.live.map(viewer);
  }

  @Get('provider')
  @Public()
  @ApiOperation({ summary: 'Provider status — whether realtime video infra is configured' })
  providerStatus() {
    return { provider: this.provider.name, configured: this.provider.isConfigured() };
  }

  @Get('admin/list')
  @Roles(...STAFF_READ)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'All broadcasts incl. terminated — staff monitoring' })
  adminList(@Query() q: FeedQueryDto, @CurrentUser() viewer?: User) {
    return this.live.feed({ ...q, status: 'all' }, viewer);
  }

  @Get(':id')
  @Public()
  get(@Param('id') id: string, @CurrentUser() viewer?: User) {
    return this.live.get(id, viewer);
  }

  @Get(':id/host-token')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Host publish grant for the provider room' })
  hostToken(@Param('id') id: string, @CurrentUser() user: User) {
    return this.live.hostToken(id, user);
  }

  @Post(':id/join')
  @Public()
  @ApiOperation({ summary: 'Join as viewer — access-checked subscribe-only grant, or replay URL' })
  join(@Param('id') id: string, @CurrentUser() viewer?: User) {
    return this.live.join(id, viewer);
  }

  @Post(':id/end')
  @ApiBearerAuth()
  end(@Param('id') id: string, @CurrentUser() user: User) {
    return this.live.end(id, user);
  }

  @Patch(':id/recording')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Toggle recording mid-broadcast — host only' })
  recording(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: RecordingDto) {
    return this.live.setRecording(id, user, dto.enabled);
  }

  @Get(':id/messages')
  @Public()
  messages(@Param('id') id: string, @CurrentUser() viewer?: User, @Query('limit') limit?: string) {
    return this.live.messages(id, viewer, limit ? parseInt(limit, 10) : 50);
  }

  @Post(':id/messages')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Live chat / question — persisted + broadcast to the room' })
  message(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: MessageDto) {
    return this.live.postMessage(id, user, dto.body, dto.kind ?? 'CHAT');
  }

  @Post(':id/report')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Report a broadcast — opens a moderation case' })
  report(@Param('id') id: string, @CurrentUser() user: User, @Body() dto: ReportDto) {
    return this.moderation.fileReport(user.id, {
      targetType: 'BROADCAST', targetId: id, reason: dto.reason, detail: dto.detail,
    });
  }

  /* ------------------------- moderation ------------------------- */

  @Post(':id/terminate')
  @Roles(...MODERATION)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Emergency termination — moderator intervention, audited' })
  terminate(@Param('id') id: string, @CurrentUser() staff: User, @Body() dto: TerminateDto) {
    return this.live.terminate(id, staff, dto.reason);
  }

  @Post('messages/:messageId/hide')
  @Roles(...MODERATION)
  @ApiBearerAuth()
  hideMessage(@Param('messageId') messageId: string, @CurrentUser() staff: User) {
    return this.live.hideMessage(messageId, staff);
  }

  @Post(':id/eject')
  @Roles(...MODERATION)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Eject a participant from the provider room' })
  eject(@Param('id') id: string, @CurrentUser() staff: User, @Body() dto: EjectDto) {
    return this.live.eject(id, staff, dto.identity);
  }
}

/** LiveKit webhook receiver — Bearer-token authenticated. */
@ApiTags('live')
@Controller({ path: 'webhooks/livekit', version: '1' })
export class LiveWebhookController {
  constructor(
    private readonly live: LiveService,
    private readonly provider: LiveKitProvider,
  ) {}

  @Post()
  @Public()
  handle(
    @Headers('authorization') auth: string | undefined,
    @Body() event: Record<string, unknown>,
  ) {
    const expected = this.provider.config.webhookToken;
    if (expected && auth !== `Bearer ${expected}`) {
      throw new UnauthorizedException('Bad webhook token');
    }
    return this.live.handleWebhook(event);
  }
}
