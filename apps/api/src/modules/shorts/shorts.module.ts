import { Module } from '@nestjs/common';
import { IntelModule } from '../intel/intel.module';
import { ShortsController } from './shorts.controller';
import { ShortsService } from './shorts.service';

@Module({
  imports: [IntelModule],
  controllers: [ShortsController],
  providers: [ShortsService],
})
export class ShortsModule {}
