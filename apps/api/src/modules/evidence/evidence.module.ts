import { Module } from '@nestjs/common';
import { RateLimiter } from '../../common/rate-limit';
import { StorageService } from '../../common/storage';
import { EvidenceController } from './evidence.controller';
import { EvidenceService } from './evidence.service';

@Module({
  controllers: [EvidenceController],
  providers: [EvidenceService, RateLimiter, StorageService],
  exports: [EvidenceService],
})
export class EvidenceModule {}
