import { Module } from '@nestjs/common';
import { BadgesService } from './badges.service';
import { LeaderboardsService } from './leaderboards.service';
import { ReputationAdminController } from './reputation-admin.controller';
import { ReputationController } from './reputation.controller';
import { ReputationService } from './reputation.service';
import { RanksService } from './ranks.service';
import { RewardsService } from './rewards.service';
import { TrustService } from './trust.service';

@Module({
  controllers: [ReputationController, ReputationAdminController],
  providers: [ReputationService, RewardsService, TrustService, RanksService, BadgesService, LeaderboardsService],
  exports: [RewardsService, TrustService, RanksService, BadgesService, LeaderboardsService],
})
export class ReputationModule {}
