import { Module } from '@nestjs/common';
import { ReputationAdminController } from './reputation-admin.controller';
import { ReputationController } from './reputation.controller';
import { ReputationService } from './reputation.service';
import { RewardsService } from './rewards.service';
import { TrustService } from './trust.service';

@Module({
  controllers: [ReputationController, ReputationAdminController],
  providers: [ReputationService, RewardsService, TrustService],
  exports: [RewardsService, TrustService],
})
export class ReputationModule {}
