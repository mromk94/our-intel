import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ElectionsController } from './elections.controller';
import { ElectionsService } from './elections.service';
import { GovernanceAdminController } from './governance-admin.controller';
import { GovernanceController } from './governance.controller';
import { GovernanceService } from './governance.service';
import { GovernanceSweepService } from './sweep.service';

@Module({
  imports: [NotificationsModule],
  controllers: [GovernanceController, ElectionsController, GovernanceAdminController],
  providers: [GovernanceService, ElectionsService, GovernanceSweepService],
  exports: [GovernanceService, ElectionsService],
})
export class GovernanceModule {}
