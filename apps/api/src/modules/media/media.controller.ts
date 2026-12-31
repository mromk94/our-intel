import {
  Body,
  Controller,
  Delete,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MediaKind } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { MediaService } from './media.service';

class SignUploadDto {
  @IsEnum(MediaKind) kind!: MediaKind;
  @IsString() contentType!: string;
  @IsInt() @Min(1) @Max(200 * 1024 * 1024) byteSize!: number;
  /** Optional client-computed SHA-256 (hex) — stored for integrity audit. */
  @IsOptional() @Matches(/^[a-f0-9]{64}$/i) sha256?: string;
}

@ApiTags('media')
@ApiBearerAuth()
@Controller({ path: 'intel/:reportId/media', version: '1' })
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post('sign')
  @ApiOperation({ summary: 'Request a presigned PUT URL for a media attachment' })
  sign(
    @Param('reportId') reportId: string,
    @CurrentUser() user: User,
    @Body() dto: SignUploadDto,
  ) {
    return this.media.signUpload(reportId, user, dto);
  }

  @Post(':mediaId/complete')
  @ApiOperation({ summary: 'Confirm an uploaded object; queues processing' })
  complete(
    @Param('reportId') reportId: string,
    @Param('mediaId') mediaId: string,
    @CurrentUser() user: User,
  ) {
    return this.media.complete(reportId, mediaId, user);
  }

  @Delete(':mediaId')
  @ApiOperation({ summary: 'Remove a media attachment' })
  remove(
    @Param('reportId') reportId: string,
    @Param('mediaId') mediaId: string,
    @CurrentUser() user: User,
  ) {
    return this.media.remove(reportId, mediaId, user);
  }
}
