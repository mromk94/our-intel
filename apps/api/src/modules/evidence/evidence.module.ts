import { Module } from '@nestjs/common';
import { RateLimiter } from '../../common/rate-limit';
import { EvidenceController } from './evidence.controller';
import { EvidenceService } from './evidence.service';

@Module({
  controllers: [EvidenceController],
  providers: [EvidenceService, RateLimiter],
})
export class EvidenceModule {}
