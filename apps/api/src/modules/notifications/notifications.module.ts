import { Module, OnModuleInit } from '@nestjs/common';
import { NotificationDispatchService } from './dispatch.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { OutboxRelayService } from './outbox-relay.service';
import { LogPushProvider, PUSH_PROVIDER } from './push.provider';
import { RealtimeService } from '../realtime/realtime.service';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [AiModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationDispatchService,
    OutboxRelayService,
    { provide: PUSH_PROVIDER, useClass: LogPushProvider },
  ],
  exports: [NotificationDispatchService],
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
