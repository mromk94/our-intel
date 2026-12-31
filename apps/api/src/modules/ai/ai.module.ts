import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AssistantService } from './assistant.service';
import { AiRetrievalService } from './retrieval';
import { AI_ADVISOR } from './ai-advisor';
import { HeuristicAiAdvisor } from './heuristic-advisor';
import { ExtractiveLlmProvider, HttpLlmProvider, LLM_PROVIDER, type LlmProvider } from './llm.provider';

@Module({
  controllers: [AiController],
  providers: [
    AiService,
    AssistantService,
    AiRetrievalService,
    { provide: AI_ADVISOR, useClass: HeuristicAiAdvisor },
    {
      provide: LLM_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService): LlmProvider => {
        const enabled = config.get<boolean>('llm.externalEnabled');
        const http = new HttpLlmProvider(
          config.get<string>('llm.baseUrl') ?? '',
          config.get<string>('llm.apiKey') ?? '',
          config.get<string>('llm.model') ?? '',
          config.get<number>('llm.timeoutMs') ?? 20000,
        );
        return enabled && http.available() ? http : new ExtractiveLlmProvider();
      },
    },
  ],
  exports: [AiService],
})
export class AiModule {}
