/** End-to-end tests of the survey builder API. Same database requirements as rls.test.ts. */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type TestAgent from 'supertest/lib/agent';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, signedInAgent } from './app';
import { asOwner, hasTestDb } from './db';

const ids = { q1: randomUUID(), q2: randomUUID(), q3: randomUUID(), yes: randomUUID(), no: randomUUID() };

const questions = [
  {
    id: ids.q1,
    code: 'has_loan',
    type: 'single',
    text: { uz: 'Kreditingiz bormi?', ru: 'Есть ли у вас кредит?' },
    options: [
      { id: ids.yes, code: 'yes', label: { uz: 'Ha', ru: 'Да' } },
      { id: ids.no, code: 'no', label: { uz: "Yo'q", ru: 'Нет' } },
    ],
  },
  {
    id: ids.q2,
    code: 'loan_count',
    type: 'number',
    integer: true,
    min: 1,
    text: { uz: 'Nechta?', ru: 'Сколько?' },
    showIf: { questionId: ids.q1, op: 'includes', value: ids.yes },
  },
  { id: ids.q3, code: 'satisfaction', type: 'scale', min: 1, max: 5, text: { uz: 'Baho', ru: 'Оценка' } },
];

describe.skipIf(!hasTestDb)('surveys', () => {
  let app: INestApplication;
  let alice: TestAgent;
  let bob: TestAgent;
  let surveyId: string;

  beforeAll(async () => {
    const t = await createTestApp();
    app = t.app;
    alice = await signedInAgent(app, t.outbox, 'alice@example.com');
    bob = await signedInAgent(app, t.outbox, 'bob@example.com');
  });

  afterAll(async () => {
    await app?.close();
  });

  it('creates a survey with a draft and a generated slug', async () => {
    const res = await alice
      .post('/api/surveys')
      .send({ title: 'Oilaviy moliya', languages: ['uz', 'ru'], consentText: { uz: 'Rozilik', ru: 'Согласие' } })
      .expect(201);
    expect(res.body).toMatchObject({ status: 'draft', hasDraft: true, liveVersion: null, channels: ['telegram', 'web'] });
    expect(res.body.slug).toMatch(/^[a-z0-9]{8}$/);
    surveyId = res.body.id;
  });

  it('saves questions and reads them back unchanged', async () => {
    await alice.put(`/api/surveys/${surveyId}/questions`).send({ questions }).expect(200);
    const res = await alice.get(`/api/surveys/${surveyId}/questions`).expect(200);
    expect(res.body.version).toBe(1);
    expect(res.body.published).toBe(false);
    expect(res.body.questions.map((q: { id: string }) => q.id)).toEqual([ids.q1, ids.q2, ids.q3]);
    expect(res.body.questions[1]).toMatchObject({ integer: true, min: 1, showIf: { questionId: ids.q1, value: ids.yes } });
    expect(res.body.questions[0].options[1]).toEqual({ id: ids.no, code: 'no', label: { uz: "Yo'q", ru: 'Нет' } });
  });

  it('rejects broken questions and logic', async () => {
    const forward = [{ ...questions[1] }, questions[0]];
    const res = await alice.put(`/api/surveys/${surveyId}/questions`).send({ questions: forward }).expect(400);
    expect(res.body.details[0]).toMatch(/not an earlier question/);
    const badId = await alice
      .put(`/api/surveys/${surveyId}/questions`)
      .send({ questions: [{ ...questions[2], id: 'q3' }] })
      .expect(400);
    expect(badId.body.issues[0].message).toMatch(/UUID/);
  });

  it('keeps other researchers out', async () => {
    await bob.get(`/api/surveys/${surveyId}`).expect(404);
    await bob.put(`/api/surveys/${surveyId}/questions`).send({ questions }).expect(404);
    await bob.post(`/api/surveys/${surveyId}/publish`).expect(404);
    expect((await bob.get('/api/surveys').expect(200)).body).toEqual([]);
  });

  it('refuses to publish while a translation is missing, then publishes', async () => {
    const partial = [{ ...questions[2], text: { uz: 'Baho' } }];
    await alice.put(`/api/surveys/${surveyId}/questions`).send({ questions: partial }).expect(200);
    const res = await alice.post(`/api/surveys/${surveyId}/publish`).expect(400);
    expect(res.body).toEqual({ error: 'missing_translations', missing: ['satisfaction.text.ru'] });

    await alice.put(`/api/surveys/${surveyId}/questions`).send({ questions }).expect(200);
    const live = await alice.post(`/api/surveys/${surveyId}/publish`).expect(200);
    expect(live.body).toMatchObject({ status: 'live', liveVersion: 1, hasDraft: false });
  });

  it('opens a new version when a published survey is edited, keeping question keys', async () => {
    const edited = [...questions, { id: randomUUID(), code: 'comment', type: 'text', required: false, text: { uz: 'Fikr', ru: 'Мнение' } }];
    const saved = await alice.put(`/api/surveys/${surveyId}/questions`).send({ questions: edited }).expect(200);
    expect(saved.body.version).toBe(2);

    const live = await alice.get(`/api/surveys/${surveyId}/questions?version=live`).expect(200);
    expect(live.body).toMatchObject({ version: 1, published: true });
    expect(live.body.questions).toHaveLength(3);

    await alice.post(`/api/surveys/${surveyId}/publish`).expect(200);
    const v2 = await alice.get(`/api/surveys/${surveyId}/questions?version=live`).expect(200);
    expect(v2.body.version).toBe(2);
    expect(v2.body.questions[0].id).toBe(ids.q1);
    const rows = await asOwner<{ version: number; n: number }>(
      `SELECT v.version, count(q.id)::int AS n FROM survey_versions v JOIN questions q ON q.version_id = v.id
       WHERE v.survey_id = $1 GROUP BY v.version ORDER BY v.version`,
      [surveyId],
    );
    expect(rows).toEqual([
      { version: 1, n: 3 },
      { version: 2, n: 4 },
    ]);
  });

  it('closes and reopens, and exports a definition that imports back', async () => {
    await alice.post(`/api/surveys/${surveyId}/status`).send({ status: 'closed' }).expect(200);
    await alice.post(`/api/surveys/${surveyId}/status`).send({ status: 'live' }).expect(200);

    const def = (await alice.get(`/api/surveys/${surveyId}/definition`).expect(200)).body;
    expect(def.format).toBe('surveylab/v1');
    const { format, ...importable } = def;
    expect(format).toBeDefined();
    const copy = await alice.post('/api/surveys').send({ ...importable, title: 'Nusxa' }).expect(201);
    const copied = await alice.get(`/api/surveys/${copy.body.id}/questions`).expect(200);
    expect(copied.body.questions).toEqual(def.questions);
  });

  it('protects surveys that have answers from deletion', async () => {
    const empty = await alice.post('/api/surveys').send({ title: 'Bo`sh' }).expect(201);
    await alice.delete(`/api/surveys/${empty.body.id}`).expect(204);

    const [v] = await asOwner<{ id: string }>(`SELECT id FROM survey_versions WHERE survey_id = $1 AND version = 2`, [surveyId]);
    await asOwner(
      `INSERT INTO responses (survey_id, version_id, respondent_hash, channel, lang) VALUES ($1, $2, 'h', 'web', 'uz')`,
      [surveyId, v.id],
    );
    const res = await alice.delete(`/api/surveys/${surveyId}`).expect(409);
    expect(res.body.error).toBe('survey_has_responses');
    const list = (await alice.get('/api/surveys').expect(200)).body;
    expect(list.find((s: { id: string }) => s.id === surveyId)).toMatchObject({ responses: 1, completed: 0, liveVersion: 2 });
  });

  it('enforces the plan survey limit and a unique slug', async () => {
    await alice.post('/api/surveys').send({ title: 'A', slug: 'my-survey' }).expect(201);
    const taken = await bob.post('/api/surveys').send({ title: 'B', slug: 'my-survey' }).expect(409);
    expect(taken.body.error).toBe('slug_taken');

    await asOwner(`UPDATE plans SET limits = '{"maxSurveys": 1}' WHERE id = 'free'`);
    const res = await alice.post('/api/surveys').send({ title: 'Too many' }).expect(403);
    expect(res.body).toMatchObject({ error: 'plan_limit_reached', max: 1 });
    await asOwner(`UPDATE plans SET limits = '{"maxSurveys": null}' WHERE id = 'free'`);
  });
});
