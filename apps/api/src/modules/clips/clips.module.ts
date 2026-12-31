import { Module } from '@nestjs/common';
import { IntelModule } from '../intel/intel.module';
import { ClipsController } from './clips.controller';
import { ClipsService } from './clips.service';

@Module({
  imports: [IntelModule],
  controllers: [ClipsController],
  providers: [ClipsService],
})
export class ClipsModule {}
