import { Module } from '@nestjs/common';
import { DiplomaticModule } from '../diplomatic/diplomatic.module';
import { RoutesController } from './routes.controller';
import { RoutesService } from './routes.service';
import { RoutingService } from './routing.provider';

@Module({
  imports: [DiplomaticModule],
  controllers: [RoutesController],
  providers: [RoutesService, RoutingService],
  exports: [RoutesService, RoutingService],
})
export class RoutesModule {}
