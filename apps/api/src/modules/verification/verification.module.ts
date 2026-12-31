import { Module } from '@nestjs/common';
import { RateLimiter } from '../../common/rate-limit';
import { VerificationController } from './verification.controller';
import { VerificationService } from './verification.service';

@Module({
  controllers: [VerificationController],
  providers: [VerificationService, RateLimiter],
  exports: [VerificationService],
})
export class VerificationModule {}
