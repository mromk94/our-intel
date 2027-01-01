import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { VERIFICATION } from '../../common/auth/staff-roles';
import { AiService } from './ai.service';
import { AssistantService } from './assistant.service';

class AskDto {
  @IsString() @MinLength(1) @MaxLength(2000) question!: string;
  @IsOptional() @IsUUID() conversationId?: string;
}

class TranslateDto {
  @IsString() @MinLength(1) @MaxLength(4000) text!: string;
  @IsString() @MinLength(2) @MaxLength(40) targetLang!: string;
}

class ComposeSuggestionsDto {
  @IsString() @MinLength(1) @MaxLength(2000) text!: string;
  @IsOptional() @IsString() @MaxLength(200) title?: string;
  @IsOptional() @IsUUID() countryId?: string;
  @IsOptional() @IsUUID() adminAreaId?: string;
}

@ApiTags('ai')
@Controller({ path: 'ai', version: '1' })
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly assistant: AssistantService,
  ) {}

  @Get('health')
  @Public()
  @ApiOperation({ summary: 'AI engine reachability' })
  health() {
    return this.ai.engineHealth();
  }

  @Get('provider')
  @Public()
  @ApiOperation({ summary: 'Which answer provider is active (extractive | external llm)' })
  provider() {
    return this.ai.providerStatus();
  }

  @Post('assistant')
  @Public()
  @ApiOperation({ summary: 'Ask the Intel AI assistant — cited answers from retrieved platform data' })
  ask(@Body() dto: AskDto, @CurrentUser() user: User | null) {
    return this.assistant.ask(dto.question, user ?? null, dto.conversationId);
  }

  @Get('assistant/conversations')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'My assistant conversations' })
  conversations(@CurrentUser() user: User) {
    return this.assistant.conversations(user);
  }

  @Get('assistant/conversations/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'A conversation with its message history' })
  conversation(@CurrentUser() user: User, @Param('id') id: string) {
    return this.assistant.conversation(user, id);
  }

  @Post('compose-suggestions')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Composer assist — suggested category/subcategories/title + related open incidents while drafting. Rejectable suggestions only.',
  })
  composeSuggestions(@Body() dto: ComposeSuggestionsDto) {
    return this.ai.composeSuggestions(dto);
  }

  @Post('translate')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Translate text — requires a configured external provider' })
  translate(@Body() dto: TranslateDto) {
    return this.ai.translate(dto.text, dto.targetLang);
  }

  @Post('triage/:reportId')
  @ApiBearerAuth()
  @Roles(...VERIFICATION)
  @ApiOperation({ summary: 'Request async AI triage of a report (assistive — never auto-verifies)' })
  triage(@CurrentUser() user: User, @Param('reportId') reportId: string) {
    return this.ai.requestTriage(user.id, reportId);
  }

  @Get('triage/:reportId')
  @ApiBearerAuth()
  @Roles(...VERIFICATION)
  @ApiOperation({ summary: 'Stored async triage results for a report' })
  triageResults(@Param('reportId') reportId: string) {
    return this.ai.triageResults(reportId);
  }

  @Get('clusters')
  @ApiBearerAuth()
  @Roles(...VERIFICATION)
  @ApiOperation({ summary: 'Incident clustering suggestions — same area+category reports within 72h' })
  clusters(@Query('daysBack') daysBack?: string, @Query('minSize') minSize?: string) {
    return this.ai.clusterIncidents({
      daysBack: daysBack ? parseInt(daysBack, 10) : undefined,
      minSize: minSize ? parseInt(minSize, 10) : undefined,
    });
  }

  @Get('analysis/:reportId')
  @ApiBearerAuth()
  @Roles(...VERIFICATION)
  @ApiOperation({
    summary:
      'Advisory analysis: duplicates, classification+subcategories, evidence comparison, suspicious flags, location consistency — suggestions only, never verdicts',
  })
  analyze(@Param('reportId') reportId: string) {
    return this.ai.analyze(reportId);
  }
}
