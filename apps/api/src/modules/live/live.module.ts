import { Module } from '@nestjs/common';
import { ModerationModule } from '../moderation/moderation.module';
import { LiveController, LiveWebhookController } from './live.controller';
import { LiveKitProvider } from './live.provider';
import { LiveService } from './live.service';

@Module({
  imports: [ModerationModule],
  controllers: [LiveController, LiveWebhookController],
  providers: [LiveService, LiveKitProvider],
})
export class LiveModule {}
