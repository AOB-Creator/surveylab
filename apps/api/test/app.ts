import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { appUrl, resetDb } from './db';

let ip = 0;
/** A fresh client address per call keeps the per-IP rate limit out of the way. */
export const nextIp = () => `10.${Math.floor(++ip / 62500) % 250}.${Math.floor(ip / 250) % 250}.${ip % 250}`;

/** Boots the whole API against a freshly migrated test database. Mails land in the returned outbox. */
export async function createTestApp() {
  process.env.DATABASE_URL = appUrl;
  process.env.JWT_SECRET = 'test-secret-that-is-long-enough-1234567890';
  process.env.COOKIE_SECURE = 'false';
  process.env.RESPONDENT_HASH_SECRET = 'respondent-secret-for-tests-0123456789';
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.SMTP_URL;
  await resetDb();
  const { AppModule } = await import('../src/app.module');
  const { setupApp } = await import('../src/setup');
  const { MailService } = await import('../src/mail/mail.service');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app: INestApplication = moduleRef.createNestApplication();
  setupApp(app);
  await app.init();
  return { app, outbox: app.get(MailService).outbox };
}

/** Registers, verifies and signs in a researcher; returns a cookie-keeping agent. */
export async function signedInAgent(
  app: INestApplication,
  outbox: { to: string; text: string }[],
  email: string,
  password = 'correct horse battery',
) {
  const server = app.getHttpServer();
  await request(server).post('/api/auth/register').set('X-Forwarded-For', nextIp()).send({ email, password }).expect(202);
  const token = [...outbox].reverse().find((m) => m.to === email)?.text.match(/token=([\w-]+)/)?.[1];
  await request(server).post('/api/auth/verify-email').set('X-Forwarded-For', nextIp()).send({ token }).expect(200);
  const agent = request.agent(server);
  await agent.post('/api/auth/login').set('X-Forwarded-For', nextIp()).send({ email, password }).expect(200);
  return agent;
}

/** Creates and publishes a survey as the given researcher; returns its id and slug. */
export async function publishedSurvey(agent: Awaited<ReturnType<typeof signedInAgent>>, body: object) {
  const created = await agent.post('/api/surveys').send(body).expect(201);
  await agent.post(`/api/surveys/${created.body.id}/publish`).expect(200);
  return { id: created.body.id as string, slug: created.body.slug as string };
}
