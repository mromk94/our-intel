import { Module } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiKeyGuard } from './apikey.guard';
import { DataController } from './data.controller';
import { ProController } from './pro.controller';
import { ProDataService } from './data.service';
import { ProService } from './pro.service';

@Module({
  controllers: [ProController, DataController],
  providers: [ProService, ProDataService, ApiKeyGuard, Reflector],
})
export class ProModule {}
