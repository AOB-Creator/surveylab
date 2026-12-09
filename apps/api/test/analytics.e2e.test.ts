/**
 * End-to-end tests of monitoring, analysis and export, on responses collected through the web form API.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, nextIp, publishedSurvey, signedInAgent } from './app';
import { hasTestDb } from './db';

const k = {
  sex: randomUUID(),
  m: randomUUID(),
  f: randomUUID(),
  sat: randomUUID(),
  income: randomUUID(),
  src: randomUUID(),
  a: randomUUID(),
  b: randomUUID(),
  c: randomUUID(),
  note: randomUUID(),
};

const definition = {
  title: 'Tahlil',
  languages: ['uz'],
  channels: ['web'],
  consentText: { uz: 'Rozimisiz?' },
  settings: { expectedMinutes: 60 },
  questions: [
    {
      id: k.sex,
      code: 'sex',
      type: 'single',
      text: { uz: 'Jins' },
      options: [
        { id: k.m, code: 'm', label: { uz: 'Erkak' } },
        { id: k.f, code: 'f', label: { uz: 'Ayol' } },
      ],
    },
    { id: k.sat, code: 'sat', type: 'scale', min: 1, max: 5, text: { uz: 'Qoniqish' } },
    { id: k.income, code: 'income', type: 'number', integer: true, min: 0, max: 1000, text: { uz: 'Daromad' } },
    {
      id: k.src,
      code: 'src',
      type: 'multi',
      text: { uz: 'Manbalar' },
      options: [
        { id: k.a, code: 'a', label: { uz: 'A' } },
        { id: k.b, code: 'b', label: { uz: 'B, "C"' } },
        { id: k.c, code: 'c', label: { uz: 'C' } },
      ],
    },
    { id: k.note, code: 'note', type: 'text', required: false, text: { uz: 'Izoh' } },
  ],
};

describe.skipIf(!hasTestDb)('analytics', () => {
  let app: INestApplication;
  let alice: Awaited<ReturnType<typeof signedInAgent>>;
  let bob: Awaited<ReturnType<typeof signedInAgent>>;
  let id: string;
  let slug: string;

  const respond = async (i: number, finish = true) => {
    const token = `resp_${String(i).padStart(4, '0')}_${'x'.repeat(30)}`;
    const ip = nextIp();
    const call = (path: string, body: object) =>
      request(app.getHttpServer()).post(`/api/public/s/${slug}/${path}`).set('X-Forwarded-For', ip).send(body).expect(200);
    await call('start', { token, source: i % 3 === 0 ? 'tg_channel' : undefined });
    await call('answer', { token, questionId: k.sex, value: { optionIds: [i % 2 ? k.m : k.f] } });
    if (!finish) return;
    await call('answer', { token, questionId: k.sat, value: { num: (i % 5) + 1 } });
    await call('answer', { token, questionId: k.income, value: { num: i * 10 } });
    await call('answer', { token, questionId: k.src, value: { optionIds: i % 2 ? [k.a] : [k.a, k.b] } });
    const note = i === 0 ? 'asdfgh' : i === 1 ? "Oilamizda kredit yo'q" : null;
    await call('answer', { token, questionId: k.note, value: note ? { text: note } : null });
  };

  beforeAll(async () => {
    const t = await createTestApp();
    app = t.app;
    alice = await signedInAgent(app, t.outbox, 'alice@example.com');
    bob = await signedInAgent(app, t.outbox, 'bob@example.com');
    ({ id, slug } = await publishedSurvey(alice, definition));
    for (let i = 0; i < 12; i++) await respond(i);
    await respond(99, false); // stops at the scale question
  });

  afterAll(async () => {
    await app?.close();
  });

  it('summarises responses, channels, sources and quality flags', async () => {
    const s = await alice.get(`/api/surveys/${id}/analytics/summary`).expect(200);
    expect(s.body).toMatchObject({ started: 13, completed: 12, inProgress: 1, flagged: 12, excluded: 0 });
    expect(s.body.completionRate).toBeCloseTo(92.3, 1);
    // finished far faster than the expected 60 minutes; one gibberish note
    expect(s.body.flags).toEqual({ speeder: 12, gibberish: 1 });
    expect(s.body.byChannel).toEqual([{ value: 'web', started: 13, completed: 12 }]);
    expect(s.body.bySource).toEqual(
      expect.arrayContaining([
        { value: 'tg_channel', started: 5, completed: 4 },
        { value: '(none)', started: 8, completed: 8 },
      ]),
    );
    expect(s.body.daily).toHaveLength(1);
  });

  it('keeps other researchers out', async () => {
    await bob.get(`/api/surveys/${id}/analytics/summary`).expect(404);
    await bob.get(`/api/surveys/${id}/export`).expect(404);
    await request(app.getHttpServer()).get(`/api/surveys/${id}/analytics/questions`).expect(401);
  });

  it('shows where respondents stop', async () => {
    const f = await alice.get(`/api/surveys/${id}/analytics/funnel`).expect(200);
    expect(f.body).toMatchObject({ started: 13, completed: 12 });
    expect(f.body.steps.map((s: { code: string; reached: number; answered: number; stoppedHere: number }) => [s.code, s.reached, s.answered, s.stoppedHere])).toEqual([
      ['sex', 13, 13, 0],
      ['sat', 13, 12, 1],
      ['income', 12, 12, 0],
      ['src', 12, 12, 0],
      ['note', 12, 2, 0],
    ]);
  });

  it('describes each question by its type and hides small groups', async () => {
    const q = await alice.get(`/api/surveys/${id}/analytics/questions`).expect(200);
    expect(q.body.n).toBe(12);
    const [sex, sat, income, src, note] = q.body.questions;
    expect(sex.options.map((o: { code: string; count: number; pct: number }) => [o.code, o.count, o.pct])).toEqual([
      ['m', 6, 50],
      ['f', 6, 50],
    ]);
    expect(sat).toMatchObject({ n: 12, min: 1, max: 5 });
    expect(sat.distribution.map((d: { count: number }) => d.count)).toEqual([3, 3, 2, 2, 2]);
    expect(income).toMatchObject({ n: 12, mean: 55, median: 55, min: 0, max: 110 });
    expect(src.options.map((o: { count: number }) => o.count)).toEqual([12, 6, 0]);
    expect(src.avgSelected).toBe(1.5);
    expect(note).toEqual(expect.objectContaining({ n: 2, suppressed: true }));
    expect(note.samples).toBeUndefined();
  });

  it('filters by answer, source and status', async () => {
    const men = await alice.get(`/api/surveys/${id}/analytics/questions`).query({ f: `${k.sex}:${k.m}` }).expect(200);
    expect(men.body.n).toBe(6);
    expect(men.body.questions[3].options.map((o: { count: number }) => o.count)).toEqual([6, 0, 0]);
    const tg = await alice.get(`/api/surveys/${id}/analytics/summary`).query({ source: 'tg_channel' }).expect(200);
    expect(tg.body).toMatchObject({ started: 5, completed: 4 });
    const all = await alice.get(`/api/surveys/${id}/analytics/questions`).query({ status: 'all' }).expect(200);
    expect(all.body.n).toBe(13);
    await alice.get(`/api/surveys/${id}/analytics/questions`).query({ f: 'nope' }).expect(400);
  });

  it('cross-tabulates with chi-square and Spearman', async () => {
    const ct = await alice.get(`/api/surveys/${id}/analytics/crosstab`).query({ row: k.sex, col: k.src }).expect(200);
    expect(ct.body).toMatchObject({ n: 12, multipleChoice: true, rowTotals: [6, 12] });
    expect(ct.body.cells).toEqual([
      [6, 0, 0],
      [6, 6, 0],
    ]);
    expect(ct.body.chiSquare).toBeUndefined();

    const sexSat = await alice.get(`/api/surveys/${id}/analytics/crosstab`).query({ row: k.sex, col: k.sat }).expect(200);
    expect(sexSat.body.chiSquare).toMatchObject({ df: 4 });
    expect(sexSat.body.cells.flat().every((v: number | null) => v === null || v === 0 || v >= 5)).toBe(true); // small cells hidden

    const num = await alice.get(`/api/surveys/${id}/analytics/crosstab`).query({ row: k.sat, col: k.income }).expect(200);
    expect(num.body.spearman.n).toBe(12);
    expect(num.body.cells).toBeUndefined();

    const bad = await alice.get(`/api/surveys/${id}/analytics/crosstab`).query({ row: k.note, col: k.sex }).expect(400);
    expect(bad.body.error).toBe('unsupported_types');
  });

  it('lists responses and excludes one from analysis', async () => {
    const list = await alice.get(`/api/surveys/${id}/responses`).query({ status: 'all', pageSize: 5 }).expect(200);
    expect(list.body).toMatchObject({ total: 13, page: 1, pageSize: 5 });
    expect(list.body.items).toHaveLength(5);
    const target = list.body.items.find((r: { status: string }) => r.status === 'completed');
    expect(target).toMatchObject({ channel: 'web', answered: expect.any(Number), flags: expect.arrayContaining(['speeder']) });

    await alice.patch(`/api/surveys/${id}/responses/${target.id}`).send({ excluded: true }).expect(200);
    await bob.patch(`/api/surveys/${id}/responses/${target.id}`).send({ excluded: false }).expect(404);
    expect((await alice.get(`/api/surveys/${id}/analytics/questions`)).body.n).toBe(11);
    expect((await alice.get(`/api/surveys/${id}/analytics/questions`).query({ includeExcluded: 'true' })).body.n).toBe(12);
    await alice.patch(`/api/surveys/${id}/responses/${target.id}`).send({ excluded: false }).expect(200);
  });

  it('exports CSV, SPSS syntax and a codebook', async () => {
    const csv = await alice.get(`/api/surveys/${id}/export`).query({ format: 'csv' }).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toMatch(/attachment; filename=".+\.csv"/);
    const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines).toHaveLength(13);
    const header = lines[0].split(',');
    expect(header.slice(-7)).toEqual(['sex', 'sat', 'income', 'src_a', 'src_b', 'src_c', 'note']);
    // a row coded by option position and 0/1 multiple choice
    const row = lines.slice(1).find((l) => l.endsWith(',asdfgh'))!;
    expect(row.split(',').slice(-7)).toEqual(['2', '1', '0', '1', '1', '0', 'asdfgh']);

    const sps = await alice.get(`/api/surveys/${id}/export`).query({ format: 'sps' }).expect(200);
    expect(sps.text).toContain("GET DATA /TYPE=TXT /FILE='data.csv'");
    expect(sps.text).toContain("sex 1 'Erkak' 2 'Ayol'");

    const cb = await alice.get(`/api/surveys/${id}/export`).query({ format: 'codebook' }).expect(200);
    const body = JSON.parse(cb.text);
    expect(body.format).toBe('surveylab/codebook-v1');
    expect(body.variables.find((v: { name: string }) => v.name === 'src_b')).toMatchObject({ question: 'src', type: 'numeric', label: 'Manbalar: B, "C"' });
  });
});
