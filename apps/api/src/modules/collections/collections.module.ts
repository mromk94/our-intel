import { Module } from '@nestjs/common';
import { SearchModule } from '../search/search.module';
import { CollectionsController } from './collections.controller';
import { CollectionsScheduler } from './collections.scheduler';
import { CollectionsService } from './collections.service';

@Module({
  imports: [SearchModule],
  controllers: [CollectionsController],
  providers: [CollectionsService, CollectionsScheduler],
  exports: [CollectionsService],
})
export class CollectionsModule {}
