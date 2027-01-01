import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUrl, Length, Matches, Max, MaxLength, Min,
} from 'class-validator';
import { MediaKind, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { VERIFICATION } from '../../common/auth/staff-roles';
import { EvidenceService } from './evidence.service';

class SubmitEvidenceDto {
  @IsEnum(MediaKind) kind!: MediaKind;
  /** require_tld:false — dev object storage lives on localhost. */
  @IsUrl({ require_tld: false }) url!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsString() @MaxLength(500) storageKey?: string;
  @IsOptional() @IsString() @MaxLength(120) mimeType?: string;
  @IsOptional() @IsInt() @Min(0) byteSize?: number;
  /** SHA-256 hex of the original file — provenance + duplicate detection. */
  @IsOptional() @Matches(/^[0-9a-f]{64}$/i) @Length(64, 64) sha256?: string;
  /** Uploader opt-out — false hides the item from public viewers. */
  @IsOptional() @IsBoolean() allowPublicView?: boolean;
}

class SignEvidenceDto {
  @IsEnum(MediaKind) kind!: MediaKind;
  @IsString() @MaxLength(120) contentType!: string;
  @IsInt() @Min(1) @Max(200 * 1024 * 1024) byteSize!: number;
  @IsOptional() @Matches(/^[a-f0-9]{64}$/i) @Length(64, 64) sha256?: string;
}

class ReviewEvidenceDto {
  @IsIn(['ACCEPTED', 'REJECTED', 'SUBMITTED']) status!: 'ACCEPTED' | 'REJECTED' | 'SUBMITTED';
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

@ApiTags('evidence')
@Controller({ path: 'evidence', version: '1' })
export class EvidenceController {
  constructor(private readonly evidence: EvidenceService) {}

  @Post('reports/:reportId/sign')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Presigned PUT for an evidence upload (any signed-in member)' })
  sign(@CurrentUser() user: User, @Param('reportId') reportId: string, @Body() dto: SignEvidenceDto) {
    return this.evidence.signUpload(user.id, reportId, dto);
  }

  @Post('reports/:reportId')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Submit supporting evidence for a report (rate-limited)' })
  submit(@CurrentUser() user: User, @Param('reportId') reportId: string, @Body() dto: SubmitEvidenceDto) {
    return this.evidence.submit(user.id, reportId, dto);
  }

  @Get('reports/:reportId')
  @Public()
  @ApiOperation({ summary: 'Evidence trail for a report (with provenance + recent reviews)' })
  list(@Param('reportId') reportId: string) {
    return this.evidence.listForReport(reportId);
  }

  @Post(':evidenceId/review')
  @Roles(...VERIFICATION)
  @ApiOperation({ summary: 'Disposition a piece of evidence (staff, append-only review)' })
  review(@CurrentUser() user: User, @Param('evidenceId') evidenceId: string, @Body() dto: ReviewEvidenceDto) {
    return this.evidence.review(user.id, evidenceId, dto);
  }

  @Get(':evidenceId/history')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Full review history for a piece of evidence' })
  history(@Param('evidenceId') evidenceId: string) {
    return this.evidence.history(evidenceId);
  }
}
