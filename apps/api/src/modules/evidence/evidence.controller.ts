import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';
import { MediaKind, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { EvidenceService } from './evidence.service';

class SubmitEvidenceDto {
  @IsEnum(MediaKind) kind!: MediaKind;
  @IsUrl() url!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

@ApiTags('evidence')
@Controller({ path: 'evidence', version: '1' })
export class EvidenceController {
  constructor(private readonly evidence: EvidenceService) {}

  @Post('reports/:reportId')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Submit supporting evidence for a report' })
  submit(@CurrentUser() user: User, @Param('reportId') reportId: string, @Body() dto: SubmitEvidenceDto) {
    return this.evidence.submit(user.id, reportId, dto);
  }

  @Get('reports/:reportId')
  @Public()
  @ApiOperation({ summary: 'Evidence trail for a report' })
  list(@Param('reportId') reportId: string) {
    return this.evidence.listForReport(reportId);
  }
}
