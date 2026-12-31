import { Module } from '@nestjs/common';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AI_ADVISOR } from './ai-advisor';
import { HeuristicAiAdvisor } from './heuristic-advisor';

@Module({
  controllers: [AiController],
  providers: [
    AiService,
    { provide: AI_ADVISOR, useClass: HeuristicAiAdvisor },
  ],
})
export class AiModule {}
