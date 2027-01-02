import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { configuration } from './config/configuration';
import { validateEnv } from './config/env.validation';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { MailModule } from './common/mail/mail.module';
import { HealthModule } from './health/health.module';
import { AppController } from './app.controller';
import { AuthGuard } from './common/auth/auth.guard';
import { RolesGuard } from './common/auth/roles.guard';
import { GlobalRateLimitGuard } from './common/rate-limit.guard';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { SocialModule } from './modules/social/social.module';
import { GeographyModule } from './modules/geography/geography.module';
import { IntelModule } from './modules/intel/intel.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { EvidenceModule } from './modules/evidence/evidence.module';
import { VerificationModule } from './modules/verification/verification.module';
import { IncidentsModule } from './modules/incidents/incidents.module';
import { PulseModule } from './modules/pulse/pulse.module';
import { LiveModule } from './modules/live/live.module';
import { ClipsModule } from './modules/clips/clips.module';
import { ProModule } from './modules/pro/pro.module';
import { FeedModule } from './modules/feed/feed.module';
import { SearchModule } from './modules/search/search.module';
import { MapModule } from './modules/map/map.module';
import { RoutesModule } from './modules/routes/routes.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { CollectionsModule } from './modules/collections/collections.module';
import { MemoryModule } from './modules/memory/memory.module';
import { MarketplaceModule } from './modules/marketplace/marketplace.module';
import { MessagingModule } from './modules/messaging/messaging.module';
import { ModerationModule } from './modules/moderation/moderation.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AdminModule } from './modules/admin/admin.module';
import { AiModule } from './modules/ai/ai.module';
import { DiplomaticModule } from './modules/diplomatic/diplomatic.module';
import { ReputationModule } from './modules/reputation/reputation.module';
import { MediaModule } from './modules/media/media.module';
import { InteractionsModule } from './modules/interactions/interactions.module';
import { CommunityModule } from './modules/community/community.module';
import { TelemetryModule } from './modules/telemetry/telemetry.module';
import { BriefingModule } from './modules/briefing/briefing.module';
import { GovernanceModule } from './modules/governance/governance.module';
import { ConnectModule } from './modules/connect/connect.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Local .env overrides the repository-root template; process.env wins.
      envFilePath: ['.env', '../../.env'],
      load: [configuration],
      validate: validateEnv,
      cache: true,
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        pinoHttp: {
          level: config.get<string>('logging.level') ?? 'info',
          genReqId: (req, res) => {
            const incoming = req.headers['x-request-id'];
            const id =
              typeof incoming === 'string' && incoming.length > 0
                ? incoming
                : crypto.randomUUID();
            res.setHeader('x-request-id', id);
            return id;
          },
          redact: {
            paths: [
              'req.headers.authorization',
              'req.headers.cookie',
              'res.headers["set-cookie"]',
            ],
            censor: '[redacted]',
          },
          transport:
            config.get<string>('env') === 'development'
              ? { target: 'pino-pretty', options: { singleLine: true } }
              : undefined,
          autoLogging: {
            ignore: (req) => (req.url ?? '').includes('/health'),
          },
        },
      }),
    }),
    PrismaModule,
    RedisModule,
    MailModule,
    HealthModule,
    AuthModule,
    UsersModule,
    SocialModule,
    GeographyModule,
    IntelModule,
    CategoriesModule,
    EvidenceModule,
    VerificationModule,
    IncidentsModule,
    PulseModule,
    ClipsModule,
    LiveModule,
    ProModule,
    FeedModule,
    SearchModule,
    MapModule,
    RoutesModule,
    NotificationsModule,
    RealtimeModule,
    CollectionsModule,
    MemoryModule,
    MarketplaceModule,
    MessagingModule,
    ModerationModule,
    AnalyticsModule,
    AdminModule,
    AiModule,
    DiplomaticModule,
    ReputationModule,
    MediaModule,
    InteractionsModule,
    CommunityModule,
    TelemetryModule,
    BriefingModule,
    GovernanceModule,
    ConnectModule,
  ],
  controllers: [AppController],
  providers: [
    // Session guard first — it populates request.user; RolesGuard consumes it.
    // @Public() opts a route out; everything else requires a session token.
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: GlobalRateLimitGuard },
  ],
})
export class AppModule {}
