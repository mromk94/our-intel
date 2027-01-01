import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { CharterController } from './charter.controller';
import { CharterService } from './charter.service';
import { ElectionsController } from './elections.controller';
import { ElectionsService } from './elections.service';
import { GovernanceAdminController } from './governance-admin.controller';
import { GovernanceController } from './governance.controller';
import { GovernanceService } from './governance.service';
import { GovernanceSweepService } from './sweep.service';
import { JurisdictionService } from './jurisdiction.service';

@Module({
  imports: [NotificationsModule],
  controllers: [
    GovernanceController, ElectionsController, GovernanceAdminController, CharterController,
  ],
  providers: [GovernanceService, ElectionsService, GovernanceSweepService, CharterService, JurisdictionService],
  exports: [GovernanceService, ElectionsService, CharterService, JurisdictionService],
})
export class GovernanceModule {}
