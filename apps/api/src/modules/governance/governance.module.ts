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

@Module({
  imports: [NotificationsModule],
  controllers: [
    GovernanceController, ElectionsController, GovernanceAdminController, CharterController,
  ],
  providers: [GovernanceService, ElectionsService, GovernanceSweepService, CharterService],
  exports: [GovernanceService, ElectionsService, CharterService],
})
export class GovernanceModule {}
