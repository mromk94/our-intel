import {
  Body,
  Controller,
  Delete,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MediaKind } from '@prisma/client';
import { IsEnum, IsInt, IsNumber, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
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

class CompleteDto {
  /** Clips trim — rendition window in seconds; original stays intact. */
  @IsOptional() @IsNumber() @Min(0) @Max(3600) trimStartSec?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(3600) trimEndSec?: number;
}

class SignMultipartDto extends SignUploadDto {
  /** S3 part size in bytes — 5–64 MiB; last part may be smaller. */
  @IsInt() @Min(5 * 1024 * 1024) @Max(64 * 1024 * 1024) partSize!: number;
}

class ResignPartsDto {
  /** Part numbers needing fresh URLs; empty = all parts. */
  @IsOptional() @IsInt({ each: true }) parts?: number[];
}

class CompleteMultipartDto {
  @IsInt({ each: true }) partNumbers!: number[];
  @IsString({ each: true }) etags!: string[];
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

  @Post('sign-multipart')
  @ApiOperation({ summary: 'Initiate a resumable multipart upload — returns an uploadId plus one presigned URL per part' })
  signMultipart(
    @Param('reportId') reportId: string,
    @CurrentUser() user: User,
    @Body() dto: SignMultipartDto,
  ) {
    return this.media.signMultipart(reportId, user, dto);
  }

  @Post(':mediaId/multipart/sign-parts')
  @ApiOperation({ summary: 'Re-sign part URLs for an in-flight multipart session (resume after interruption)' })
  resignParts(
    @Param('reportId') reportId: string,
    @Param('mediaId') mediaId: string,
    @CurrentUser() user: User,
    @Body() dto: ResignPartsDto,
  ) {
    return this.media.resignParts(reportId, mediaId, user, dto.parts ?? []);
  }

  @Post(':mediaId/multipart/complete')
  @ApiOperation({ summary: 'Complete a multipart upload with the collected part etags; queues processing' })
  completeMultipart(
    @Param('reportId') reportId: string,
    @Param('mediaId') mediaId: string,
    @CurrentUser() user: User,
    @Body() dto: CompleteMultipartDto,
  ) {
    const parts = dto.partNumbers.map((partNumber, i) => ({ partNumber, etag: dto.etags[i] }));
    return this.media.completeMultipart(reportId, mediaId, user, parts);
  }

  @Post(':mediaId/multipart/abort')
  @ApiOperation({ summary: 'Abort an in-flight multipart session and clear its state' })
  abortMultipart(
    @Param('reportId') reportId: string,
    @Param('mediaId') mediaId: string,
    @CurrentUser() user: User,
  ) {
    return this.media.abortMultipart(reportId, mediaId, user);
  }

  @Post(':mediaId/complete')
  @ApiOperation({ summary: 'Confirm an uploaded object; queues processing. Optional trim bounds (seconds) apply to generated renditions — the original is preserved.' })
  complete(
    @Param('reportId') reportId: string,
    @Param('mediaId') mediaId: string,
    @CurrentUser() user: User,
    @Body() dto?: CompleteDto,
  ) {
    return this.media.complete(reportId, mediaId, user, dto);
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
