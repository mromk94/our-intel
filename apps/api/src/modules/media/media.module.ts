import { Module } from '@nestjs/common';
import { Queue } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { StorageService } from '../../common/storage';
import type { AppConfig } from '../../config/configuration';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';

export const MEDIA_QUEUE = 'media-processing';
export const MEDIA_QUEUE_TOKEN = 'MEDIA_QUEUE';

@Module({
  controllers: [MediaController],
  providers: [
    MediaService,
    StorageService,
    {
      provide: MEDIA_QUEUE_TOKEN,
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig, true>) =>
        new Queue(MEDIA_QUEUE, {
          connection: { url: config.get('redis', { infer: true }).url },
        }),
    },
  ],
  exports: [MediaService],
})
export class MediaModule {}
