import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';

/** Shared by main.ts and the e2e tests. */
export function setupApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  // Behind nginx: take the client address from X-Forwarded-For (one hop) for rate limiting.
  (app as NestExpressApplication).set('trust proxy', 1);
}
