import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminController } from './admin/admin.controller';
import { AnalyticsController } from './analytics/analytics.controller';
import { AnalyticsService } from './analytics/analytics.service';
import { AuthController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { APP_CONFIG, loadConfig } from './config';
import { DbModule } from './db/db.module';
import { HealthController } from './health/health.controller';
import { MailService } from './mail/mail.service';
import { EngineService } from './engine/engine.service';
import { ConfigController } from './public/config.controller';
import { PublicController } from './public/public.controller';
import { SurveysController } from './surveys/surveys.controller';
import { SurveysService } from './surveys/surveys.service';
import { TelegramController } from './telegram/telegram.controller';
import { TelegramService } from './telegram/telegram.service';

@Module({
  imports: [
    DbModule,
    // Client addresses are used only in memory for rate limiting and are never stored.
    ThrottlerModule.forRoot([{ name: 'default', limit: 120, ttl: 60_000 }]),
  ],
  controllers: [HealthController, AuthController, AdminController, SurveysController, PublicController, TelegramController, AnalyticsController, ConfigController],
  providers: [
    { provide: APP_CONFIG, useFactory: () => loadConfig() },
    MailService,
    AuthService,
    SurveysService,
    AnalyticsService,
    EngineService,
    TelegramService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
