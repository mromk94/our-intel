import { Module, forwardRef } from '@nestjs/common';
import { ModerationModule } from '../moderation/moderation.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AccountabilityService } from './accountability.service';
import { CharterController } from './charter.controller';
import { CharterService } from './charter.service';
import { CommissionsService } from './commissions.service';
import { ElectionsController } from './elections.controller';
import { ElectionsService } from './elections.service';
import { GovernanceAssistantService } from './governance-assistant.service';
import { GovernanceGateService } from './governance-gate.service';
import { GovernanceMonitoringService } from './monitoring.service';
import { GovernanceAdminController } from './governance-admin.controller';
import { GovernanceController } from './governance.controller';
import { GovernanceService } from './governance.service';
import { GovernanceSweepService } from './sweep.service';
import { JurisdictionService } from './jurisdiction.service';
import { SheriffService } from './sheriff.service';

@Module({
  imports: [forwardRef(() => NotificationsModule), ModerationModule],
  controllers: [
    GovernanceController, ElectionsController, GovernanceAdminController, CharterController,
  ],
  providers: [
    GovernanceService, ElectionsService, GovernanceSweepService, CharterService,
    GovernanceGateService, GovernanceMonitoringService,
    JurisdictionService, SheriffService, CommissionsService, AccountabilityService,
    GovernanceAssistantService,
  ],
  exports: [
    GovernanceService, ElectionsService, CharterService, JurisdictionService,
    SheriffService, CommissionsService, AccountabilityService,
  ],
})
export class GovernanceModule {}
