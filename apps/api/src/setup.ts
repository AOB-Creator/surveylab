import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { proxyClientIp } from './common/proxy-client-ip';

/** Shared by main.ts and the e2e tests. */
export function setupApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  // Behind one reverse proxy (Caddy, Vercel): take the client address from X-Forwarded-For (one hop) for
  // rate limiting. Behind the Cloudflare Pages Function, the address it vouches for with PROXY_SECRET.
  (app as NestExpressApplication).set('trust proxy', 1);
  app.use(proxyClientIp(process.env.PROXY_SECRET));
}
