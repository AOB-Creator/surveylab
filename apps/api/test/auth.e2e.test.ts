/**
 * End-to-end tests of sign-up, sign-in, sessions and the super admin, against a real database.
 * Same database requirements as rls.test.ts.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asOwner, appUrl, hasTestDb, resetDb } from './db';

let ip = 0;
/** A fresh client address per call keeps the per-IP rate limit out of the way, except in the rate-limit test. */
const nextIp = () => `10.0.${Math.floor(++ip / 250)}.${ip % 250}`;

describe.skipIf(!hasTestDb)('auth', () => {
  let app: INestApplication;
  let outbox: { to: string; subject: string; text: string }[];

  const linkToken = (to: string) => {
    const mail = [...outbox].reverse().find((m) => m.to === to);
    return mail?.text.match(/token=([\w-]+)/)?.[1] ?? '';
  };
  const post = (path: string, body?: object, agent = request(app.getHttpServer())) =>
    agent.post(`/api${path}`).set('X-Forwarded-For', nextIp()).send(body);

  async function signUpAndVerify(email: string, password = 'correct horse battery') {
    await post('/auth/register', { email, password }).expect(202);
    await post('/auth/verify-email', { token: linkToken(email) }).expect(200);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = appUrl;
    process.env.JWT_SECRET = 'test-secret-that-is-long-enough-1234567890';
    process.env.COOKIE_SECURE = 'false';
    delete process.env.SMTP_URL;
    await resetDb();
    const { AppModule } = await import('../src/app.module');
    const { setupApp } = await import('../src/setup');
    const { MailService } = await import('../src/mail/mail.service');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    outbox = app.get(MailService).outbox;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('registers, verifies the email and signs in with cookies', async () => {
    await post('/auth/register', { email: 'Alice@Example.com', password: 'correct horse battery' }).expect(202);
    expect(outbox.at(-1)?.to).toBe('alice@example.com');
    expect(outbox.at(-1)?.subject).toMatch(/tasdiqlang/);

    // not verified yet
    const early = await post('/auth/login', { email: 'alice@example.com', password: 'correct horse battery' });
    expect(early.status).toBe(403);
    expect(early.body.error).toBe('email_not_verified');

    await post('/auth/verify-email', { token: linkToken('alice@example.com') }).expect(200);
    // a token works once
    await post('/auth/verify-email', { token: linkToken('alice@example.com') }).expect(403);

    const agent = request.agent(app.getHttpServer());
    const login = await post('/auth/login', { email: 'ALICE@example.com', password: 'correct horse battery' }, agent).expect(200);
    expect(login.body.user).toMatchObject({ email: 'alice@example.com', role: 'researcher' });
    const cookies = ([] as string[]).concat(login.headers['set-cookie'] ?? []);
    expect(cookies.find((c) => c.startsWith('sl_access='))).toMatch(/HttpOnly/);
    expect(cookies.find((c) => c.startsWith('sl_refresh='))).toMatch(/Path=\/api\/auth/);

    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.email).toBe('alice@example.com');
  });

  it('does not reveal whether an email is registered', async () => {
    const before = outbox.length;
    const again = await post('/auth/register', { email: 'alice@example.com', password: 'another password 1' });
    expect(again.status).toBe(202);
    expect(outbox.length).toBe(before); // no second account, no mail
    const unknown = await post('/auth/forgot-password', { email: 'nobody@example.com' });
    expect(unknown.status).toBe(202);
    const wrong = await post('/auth/login', { email: 'nobody@example.com', password: 'whatever123' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toBe('invalid_credentials');
  });

  it('rejects weak input', async () => {
    const res = await post('/auth/register', { email: 'not-an-email', password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.issues.map((i: { path: string }) => i.path).sort()).toEqual(['email', 'password']);
  });

  it('rotates refresh tokens and treats reuse as theft', async () => {
    const agent = request.agent(app.getHttpServer());
    const login = await post('/auth/login', { email: 'alice@example.com', password: 'correct horse battery' }, agent).expect(200);
    const firstRefresh = ([] as string[]).concat(login.headers['set-cookie']).find((c) => c.startsWith('sl_refresh='))!.split(';')[0];

    await post('/auth/refresh', undefined, agent).expect(200);
    // replaying the first (already rotated) refresh token is refused and revokes the family
    const replay = await request(app.getHttpServer()).post('/api/auth/refresh').set('Cookie', firstRefresh);
    expect(replay.status).toBe(401);
    expect(replay.body.error).toBe('refresh_reused');
    const after = await post('/auth/refresh', undefined, agent);
    expect(after.status).toBe(401);
  });

  it('locks the account after 5 wrong passwords', async () => {
    await signUpAndVerify('bob@example.com');
    for (let i = 0; i < 5; i++) {
      await post('/auth/login', { email: 'bob@example.com', password: 'wrong password' }).expect(401);
    }
    const locked = await post('/auth/login', { email: 'bob@example.com', password: 'correct horse battery' });
    expect(locked.status).toBe(403);
    expect(locked.body.error).toBe('temporarily_locked');
  });

  it('resets a password and signs out old sessions', async () => {
    await signUpAndVerify('carol@example.com');
    const agent = request.agent(app.getHttpServer());
    await post('/auth/login', { email: 'carol@example.com', password: 'correct horse battery' }, agent).expect(200);

    await post('/auth/forgot-password', { email: 'carol@example.com' }).expect(202);
    expect(outbox.at(-1)?.subject).toMatch(/parolni tiklash/);
    await post('/auth/reset-password', { token: linkToken('carol@example.com'), password: 'a brand new passphrase' }).expect(200);

    await post('/auth/refresh', undefined, agent).expect(401);
    await post('/auth/login', { email: 'carol@example.com', password: 'correct horse battery' }).expect(401);
    await post('/auth/login', { email: 'carol@example.com', password: 'a brand new passphrase' }).expect(200);
  });

  it('lets only the super admin list and block researchers, and a block takes effect at once', async () => {
    await signUpAndVerify('dave@example.com');
    await signUpAndVerify('root@example.com');
    await asOwner(`UPDATE users SET role = 'super_admin' WHERE email = 'root@example.com'`);

    const dave = request.agent(app.getHttpServer());
    await post('/auth/login', { email: 'dave@example.com', password: 'correct horse battery' }, dave).expect(200);
    await dave.get('/api/admin/users').expect(403);

    const root = request.agent(app.getHttpServer());
    await post('/auth/login', { email: 'root@example.com', password: 'correct horse battery' }, root).expect(200);
    const list = await root.get('/api/admin/users').expect(200);
    const daveRow = list.body.find((u: { email: string }) => u.email === 'dave@example.com');
    expect(daveRow).toMatchObject({ status: 'active', surveyCount: 0 });

    await root.patch(`/api/admin/users/${daveRow.id}`).send({ status: 'blocked' }).expect(200);
    await dave.get('/api/auth/me').expect(401); // the access token stops working immediately
    await post('/auth/refresh', undefined, dave).expect(401);
    const blocked = await post('/auth/login', { email: 'dave@example.com', password: 'correct horse battery' });
    expect(blocked.body.error).toBe('account_blocked');

    const self = list.body.find((u: { email: string }) => u.email === 'root@example.com');
    await root.patch(`/api/admin/users/${self.id}`).send({ status: 'blocked' }).expect(400);
  });

  it('requires sign-in by default and rate-limits sign-in attempts per client', async () => {
    await request(app.getHttpServer()).get('/api/auth/me').expect(401);
    await request(app.getHttpServer()).get('/api/health').expect(200);

    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .set('X-Forwarded-For', '192.0.2.7')
        .send({ email: 'nobody@example.com', password: 'x' });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
    expect(statuses[5]).toBe(429);
  });
});
