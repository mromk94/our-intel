import { Module } from '@nestjs/common';
import { BriefingController } from './briefing.controller';
import { BriefingScheduler } from './briefing.scheduler';
import { BriefingService } from './briefing.service';

@Module({
  controllers: [BriefingController],
  providers: [BriefingService, BriefingScheduler],
  exports: [BriefingService],
})
export class BriefingModule {}
