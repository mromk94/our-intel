import { Module } from '@nestjs/common';
import { InteractionsModule } from '../interactions/interactions.module';
import { VerificationModule } from '../verification/verification.module';
import { IntelController } from './intel.controller';
import { IntelService } from './intel.service';

@Module({
  imports: [InteractionsModule, VerificationModule],
  controllers: [IntelController],
  providers: [IntelService],
  exports: [IntelService],
})
export class IntelModule {}
