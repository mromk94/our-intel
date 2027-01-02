import { Module, OnModuleInit, forwardRef } from '@nestjs/common';
import { NotificationDispatchService } from './dispatch.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { OutboxRelayService } from './outbox-relay.service';
import { LogPushProvider, PUSH_PROVIDER } from './push.provider';
import { RealtimeService } from '../realtime/realtime.service';
import { AiModule } from '../ai/ai.module';
import { GovernanceModule } from '../governance/governance.module';

@Module({
  // forwardRef — GovernanceModule already imports this module for the
  // dispatcher; the relay only needs JurisdictionService (geo resolution
  // for case-opened fan-out), which GovernanceModule exports.
  imports: [AiModule, forwardRef(() => GovernanceModule)],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationDispatchService,
    OutboxRelayService,
    { provide: PUSH_PROVIDER, useClass: LogPushProvider },
  ],
  // OutboxRelayService exported so CONNECT webhooks can subscribe to the
  // event stream (addListener) — the relay remains the single poller.
  exports: [NotificationDispatchService, NotificationsService, OutboxRelayService],
})
export class NotificationsModule implements OnModuleInit {
  constructor(
    private readonly realtime: RealtimeService,
    private readonly dispatch: NotificationDispatchService,
  ) {}

  /** Socket 'ack' frames → delivery DELIVERED. */
  onModuleInit() {
    this.realtime.onAck((eventId, userId) =>
      void this.dispatch.ackDelivery(eventId, userId).catch(() => undefined));
  }
}
