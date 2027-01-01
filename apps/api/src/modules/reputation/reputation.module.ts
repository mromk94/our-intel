import { Module } from '@nestjs/common';
import { ReputationAdminController } from './reputation-admin.controller';
import { ReputationController } from './reputation.controller';
import { ReputationService } from './reputation.service';
import { RewardsService } from './rewards.service';

@Module({
  controllers: [ReputationController, ReputationAdminController],
  providers: [ReputationService, RewardsService],
  exports: [RewardsService],
})
export class ReputationModule {}
