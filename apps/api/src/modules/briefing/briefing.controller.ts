import { BadRequestException, Body, Controller, Get, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { BRIEFING_KINDS, BriefingService, type BriefingKind, type BriefingPrefs } from './briefing.service';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';

class GenerateDto {
  @IsIn(BRIEFING_KINDS) kind!: BriefingKind;
}

class PrefsDto {
  @IsOptional() enabled?: BriefingPrefs['enabled'];
  @IsOptional() times?: BriefingPrefs['times'];
  @IsOptional() weeklyDay?: number;
  @IsOptional() tz?: string;
  @IsOptional() include?: BriefingPrefs['include'];
}

@ApiTags('briefing')
@ApiBearerAuth()
@Controller({ path: 'briefing', version: '1' })
export class BriefingController {
  constructor(
    private readonly briefing: BriefingService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Personalized daily briefing — generated from real platform data only' })
  briefingGet(@CurrentUser() user: User, @Query('kind') kind?: string) {
    const k = (kind ?? 'MORNING').toUpperCase() as BriefingKind;
    if (!BRIEFING_KINDS.includes(k)) {
      throw new BadRequestException(`kind must be one of ${BRIEFING_KINDS.join(', ')}`);
    }
    return this.briefing.generate(user, k);
  }

  @Post('generate')
  @ApiOperation({ summary: 'Manually generate a briefing + emit a BRIEFING notification' })
  async generate(@CurrentUser() user: User, @Body() dto: GenerateDto) {
    const data = await this.briefing.generate(user, dto.kind ?? 'MANUAL');
    const eventId = randomUUID();
    await this.prisma.outboxEvent.create({
      data: {
        id: eventId,
        aggregateType: 'BRIEFING',
        aggregateId: eventId,
        eventType: 'briefing.ready',
        payload: { userId: user.id, kind: dto.kind ?? 'MANUAL', briefingId: eventId },
      },
    });
    return data;
  }

  @Get('preferences')
  @ApiOperation({ summary: 'Briefing schedule + included locations/categories' })
  preferences(@CurrentUser() user: User) {
    return this.briefing.getPrefs(user.id);
  }

  @Put('preferences')
  @ApiOperation({ summary: 'Merge-patch briefing preferences' })
  putPreferences(@CurrentUser() user: User, @Body() dto: PrefsDto) {
    return this.briefing.putPrefs(user.id, dto);
  }
}
