import { Module } from '@nestjs/common';
import { ConnectAgentsService } from './agents.service';
import { ConnectionsService } from './connections.service';
import { CredentialsService } from './credentials.service';
import { ConnectApprovalsService } from './approvals.service';
import { ConnectTasksService } from './tasks.service';
import { AgentTokenGuard } from './agent-token.guard';
import { ConnectController } from './connect.controller';
import { ConnectAgentController, ConnectAgentAuthController } from './agent.controller';
import { ConnectAdminController } from './admin.controller';

/**
 * OUR INTEL CONNECT — delegated external-agent access.
 * The module owns identity (agents), grants (connections), credentials,
 * the permission registry, approvals and task scaffolding. Action
 * execution into domain services lands with the executor prompt.
 */
@Module({
  providers: [
    ConnectAgentsService,
    ConnectionsService,
    CredentialsService,
    ConnectApprovalsService,
    ConnectTasksService,
    AgentTokenGuard,
  ],
  controllers: [ConnectController, ConnectAgentController, ConnectAgentAuthController, ConnectAdminController],
  exports: [ConnectionsService, CredentialsService],
})
export class ConnectModule {}
