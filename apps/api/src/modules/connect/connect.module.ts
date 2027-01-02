import { Module } from '@nestjs/common';
import { RateLimiter } from '../../common/rate-limit';
import { SearchModule } from '../search/search.module';
import { IntelModule } from '../intel/intel.module';
import { MapModule } from '../map/map.module';
import { InteractionsModule } from '../interactions/interactions.module';
import { SocialModule } from '../social/social.module';
import { IncidentsModule } from '../incidents/incidents.module';
import { CollectionsModule } from '../collections/collections.module';
import { CollaborationsService } from './collaborations.service';
import { MemoryModule } from '../memory/memory.module';
import { EvidenceModule } from '../evidence/evidence.module';
import { VerificationModule } from '../verification/verification.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CategoriesModule } from '../categories/categories.module';
import { RoutesModule } from '../routes/routes.module';
import { DiplomaticModule } from '../diplomatic/diplomatic.module';
import { ConnectAgentsService } from './agents.service';
import { ConnectionsService } from './connections.service';
import { CredentialsService } from './credentials.service';
import { ConnectApprovalsService } from './approvals.service';
import { ConnectTasksService } from './tasks.service';
import { ConnectOAuthService } from './oauth.service';
import { ConnectActionsService } from './actions.service';
import { ConnectMcpService } from './mcp.service';
import { RoutinesService } from './routines.service';
import { RoutineScheduler } from './routines.scheduler';
import { WebhooksService } from './webhooks.service';
import { WebhooksWorker } from './webhooks.worker';
import { AgentTokenGuard } from './agent-token.guard';
import { AgentUsageInterceptor } from './usage.interceptor';
import { DeveloperService } from './developer.service';
import { ProvidersService } from './providers.service';
import { ConnectController } from './connect.controller';
import { ConnectOAuthController } from './oauth.controller';
import { ConnectAgentController, ConnectAgentAuthController } from './agent.controller';
import { ConnectAdminController } from './admin.controller';
import { ConnectMcpController, ConnectMcpMetadataController } from './mcp.controller';
import { ConnectDeveloperController } from './developer.controller';
import { ConnectProvidersController } from './providers.controller';

/**
 * OUR INTEL CONNECT — delegated external-agent access.
 * The module owns identity (agents), grants (connections), credentials,
 * the permission registry, approvals and task scaffolding. Action
 * execution into domain services lands with the executor prompt.
 */
@Module({
  // Domain modules the central action engine binds to — each exports the
  // service the first-party controllers use; the executor never builds a
  // second path around business logic.
  imports: [
    SearchModule, IntelModule, MapModule, InteractionsModule, SocialModule,
    IncidentsModule, CollectionsModule, MemoryModule, EvidenceModule, VerificationModule,
    NotificationsModule, CategoriesModule, RoutesModule, DiplomaticModule,
  ],
  providers: [
    ConnectAgentsService,
    ConnectionsService,
    CredentialsService,
    ConnectApprovalsService,
    ConnectTasksService,
    CollaborationsService,
    ConnectOAuthService,
    ConnectActionsService,
    ConnectMcpService,
    RoutinesService,
    RoutineScheduler,
    WebhooksService,
    WebhooksWorker,
    AgentTokenGuard,
    DeveloperService,
    AgentUsageInterceptor,
    ProvidersService,
    RateLimiter,
  ],
  controllers: [ConnectController, ConnectOAuthController, ConnectAgentController, ConnectAgentAuthController, ConnectAdminController, ConnectMcpController, ConnectMcpMetadataController, ConnectDeveloperController, ConnectProvidersController],
  exports: [ConnectionsService, CredentialsService],
})
export class ConnectModule {}
