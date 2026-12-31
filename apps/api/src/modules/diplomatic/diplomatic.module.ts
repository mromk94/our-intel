import { Global, Module } from '@nestjs/common';
import { DiplomaticController } from './diplomatic.controller';
import { DiplomaticService } from './diplomatic.service';

@Global()
@Module({
  controllers: [DiplomaticController],
  providers: [DiplomaticService],
  exports: [DiplomaticService],
})
export class DiplomaticModule {}
