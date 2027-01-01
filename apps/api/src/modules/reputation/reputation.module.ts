import { Module } from '@nestjs/common';
import { ArchiveController } from './archive.controller';
import { ArchiveService } from './archive.service';
import { BadgesService } from './badges.service';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import { ChampionsService } from './champions.service';
import { CivicIdentityService } from './identity.service';
import { DashboardService } from './dashboard.service';
import { HeritageController } from './heritage.controller';
import { HeritageService } from './heritage.service';
import { IntegrityService } from './integrity.service';
import { LeaderboardsService } from './leaderboards.service';
import { ReputationAdminController } from './reputation-admin.controller';
import { ReputationController } from './reputation.controller';
import { ReputationService } from './reputation.service';
import { RanksService } from './ranks.service';
import { RewardsService } from './rewards.service';
import { TrustService } from './trust.service';

@Module({
  controllers: [ReputationController, ReputationAdminController, HeritageController, CampaignsController, ArchiveController],
  providers: [ReputationService, RewardsService, TrustService, RanksService, BadgesService, LeaderboardsService, ChampionsService, CivicIdentityService, DashboardService, HeritageService, CampaignsService, IntegrityService, ArchiveService],
  exports: [RewardsService, TrustService, RanksService, BadgesService, LeaderboardsService, ChampionsService, CivicIdentityService, DashboardService, HeritageService, CampaignsService, IntegrityService, ArchiveService],
})
export class ReputationModule {}
