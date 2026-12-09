/**
 * End-to-end tests of the respondent channels: the web form API and the Telegram bot,
 * both running through the survey engine against a real database.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, publishedSurvey, signedInAgent } from './app';
import { asOwner, hasTestDb } from './db';

const k = { q1: randomUUID(), q2: randomUUID(), q3: randomUUID(), q4: randomUUID(), yes: randomUUID(), no: randomUUID(), a: randomUUID(), b: randomUUID(), c: randomUUID() };

const definition = {
  title: 'Moliya',
  languages: ['uz', 'ru'],
  channels: ['telegram', 'web'],
  consentText: { uz: 'Rozimisiz?', ru: 'Согласны?' },
  questions: [
    {
      id: k.q1,
      code: 'has_loan',
      type: 'single',
      text: { uz: 'Kreditingiz bormi?', ru: 'Есть кредит?' },
      options: [
        { id: k.yes, code: 'yes', label: { uz: 'Ha', ru: 'Да' } },
        { id: k.no, code: 'no', label: { uz: "Yo'q", ru: 'Нет' } },
      ],
    },
    {
      id: k.q2,
      code: 'loan_count',
      type: 'number',
      integer: true,
      min: 1,
      max: 20,
      text: { uz: 'Nechta?', ru: 'Сколько?' },
      showIf: { questionId: k.q1, op: 'includes', value: k.yes },
    },
    {
      id: k.q3,
      code: 'sources',
      type: 'multi',
      maxSelected: 2,
      text: { uz: 'Manbalar', ru: 'Источники' },
      options: [
        { id: k.a, code: 'a', label: { uz: 'A', ru: 'А' } },
        { id: k.b, code: 'b', label: { uz: 'B', ru: 'Б' } },
        { id: k.c, code: 'c', label: { uz: 'C', ru: 'В' } },
      ],
    },
    { id: k.q4, code: 'note', type: 'text', required: false, text: { uz: 'Izoh', ru: 'Комментарий' } },
  ],
};

describe.skipIf(!hasTestDb)('respondent channels', () => {
  let app: INestApplication;
  let slug: string;
  let surveyId: string;

  beforeAll(async () => {
    const t = await createTestApp();
    app = t.app;
    const alice = await signedInAgent(app, t.outbox, 'alice@example.com');
    ({ slug, id: surveyId } = await publishedSurvey(alice, definition));
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('web form', () => {
    const token = 'tok_' + 'x'.repeat(40);
    const call = (path: string, body: object) => request(app.getHttpServer()).post(`/api/public/s/${slug}/${path}`).send(body);

    it('shows public survey info only for live surveys', async () => {
      const info = await request(app.getHttpServer()).get(`/api/public/s/${slug}`).expect(200);
      expect(info.body).toMatchObject({ title: 'Moliya', languages: ['uz', 'ru'], web: true, questionCount: 4 });
      await request(app.getHttpServer()).get('/api/public/s/nope-nope').expect(404);
    });

    it('walks through with skip logic, back, validation and resume', async () => {
      const start = await call('start', { token, lang: 'ru', source: 'linkedin' }).expect(200);
      expect(start.body).toMatchObject({ kind: 'question', lang: 'ru', progress: { index: 1, total: 3 }, canGoBack: false });
      expect(start.body.question).toMatchObject({ id: k.q1, text: 'Есть кредит?', options: [{ id: k.yes, label: 'Да' }, { id: k.no, label: 'Нет' }] });

      // "yes" reveals the loan count question
      const q2 = await call('answer', { token, questionId: k.q1, value: { optionIds: [k.yes] } }).expect(200);
      expect(q2.body).toMatchObject({ question: { id: k.q2, type: 'number' }, progress: { index: 2, total: 4 }, canGoBack: true });

      const bad = await call('answer', { token, questionId: k.q2, value: { num: 99 } }).expect(400);
      expect(bad.body).toEqual({ error: 'invalid_answer', reason: 'out_of_range' });
      await call('answer', { token, questionId: k.q1, value: { optionIds: [k.no] } }).expect(400); // not the current question

      // back to question 1 and change the answer: the loan count question disappears
      const back = await call('back', { token }).expect(200);
      expect(back.body).toMatchObject({ question: { id: k.q1 }, answer: { optionIds: [k.yes] } });
      const q3 = await call('answer', { token, questionId: k.q1, value: { optionIds: [k.no] } }).expect(200);
      expect(q3.body).toMatchObject({ question: { id: k.q3 }, progress: { index: 2, total: 3 } });

      // starting again resumes where it was
      const resumed = await call('start', { token }).expect(200);
      expect(resumed.body.question.id).toBe(k.q3);

      const tooMany = await call('answer', { token, questionId: k.q3, value: { optionIds: [k.a, k.b, k.c] } }).expect(400);
      expect(tooMany.body.reason).toBe('too_many');
      await call('answer', { token, questionId: k.q3, value: { optionIds: [k.c, k.a] } }).expect(200);
      const done = await call('answer', { token, questionId: k.q4, value: null }).expect(200);
      expect(done.body).toEqual({ kind: 'completed' });

      const again = await call('start', { token }).expect(200);
      expect(again.body.kind).toBe('already_completed');
    });

    it('stores an anonymous, complete response', async () => {
      const [r] = await asOwner<{ respondent_hash: string; channel: string; source: string; lang: string; status: string }>(
        `SELECT respondent_hash, channel, source, lang, status FROM responses WHERE survey_id = $1 AND channel = 'web'`,
        [surveyId],
      );
      expect(r).toMatchObject({ channel: 'web', source: 'linkedin', lang: 'ru', status: 'completed' });
      expect(r.respondent_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(r.respondent_hash).not.toContain('tok_');

      const answers = await asOwner<{ code: string; option_ids: string[] | null; num_value: string | null }>(
        `SELECT q.code, a.option_ids, a.num_value FROM answers a JOIN questions q ON q.id = a.question_id
         JOIN responses r ON r.id = a.response_id WHERE r.survey_id = $1 AND r.channel = 'web' ORDER BY q.position`,
        [surveyId],
      );
      // the hidden loan count answer was removed; multi answers keep the question's option order
      expect(answers).toEqual([
        { code: 'has_loan', option_ids: [k.no], num_value: null },
        { code: 'sources', option_ids: [k.a, k.c], num_value: null },
      ]);
      const events = await asOwner<{ type: string }>(
        `SELECT e.type FROM events e JOIN responses r ON r.id = e.response_id WHERE r.channel = 'web' ORDER BY e.id`,
      );
      expect(events.map((e) => e.type)).toEqual(['start', 'answer', 'view', 'back', 'answer', 'view', 'answer', 'view', 'answer', 'complete']);
    });

    it('refuses closed surveys and web when the channel is off', async () => {
      await asOwner(`UPDATE surveys SET channels = '{telegram}' WHERE id = $1`, [surveyId]);
      await call('start', { token: 'other_' + 'y'.repeat(40) }).expect(404);
      await asOwner(`UPDATE surveys SET channels = '{telegram,web}', status = 'closed' WHERE id = $1`, [surveyId]);
      await call('start', { token: 'other_' + 'y'.repeat(40) }).expect(404);
      await asOwner(`UPDATE surveys SET status = 'live' WHERE id = $1`, [surveyId]);
    });
  });

  describe('telegram bot', () => {
    type Call = { method: string; payload: Record<string, unknown> };
    const calls: Call[] = [];
    let updateId = 1;
    let bot: import('grammy').Bot;
    const user = { id: 777001, is_bot: false, first_name: 'R', language_code: 'uz' };
    const chat = { id: 777001, type: 'private' as const, first_name: 'R' };

    const lastText = () => [...calls].reverse().find((c) => c.method === 'sendMessage')?.payload.text as string;
    const lastButtons = () => {
      const m = [...calls].reverse().find((c) => c.method === 'sendMessage');
      const kb = (m?.payload.reply_markup as { inline_keyboard?: { text: string; callback_data: string }[][] })?.inline_keyboard ?? [];
      return kb.flat();
    };
    const press = (label: string) => {
      const b = lastButtons().find((x) => x.text === label);
      if (!b) throw new Error(`no button "${label}" in ${JSON.stringify(lastButtons().map((x) => x.text))}`);
      return send({ callback_query: { id: String(updateId), from: user, chat_instance: 'x', data: b.callback_data, message: { message_id: 1, date: 0, chat } } });
    };
    const say = (text: string, entities?: object[]) =>
      send({ message: { message_id: updateId, date: 0, chat, from: user, text, ...(entities ? { entities } : {}) } });
    const send = (u: object) => bot.handleUpdate({ update_id: updateId++, ...u } as never);

    beforeAll(async () => {
      const { TelegramService } = await import('../src/telegram/telegram.service');
      const service = app.get(TelegramService);
      process.env.TELEGRAM_BOT_TOKEN = '123456:TEST';
      await service.onModuleInit({ id: 1, is_bot: true, first_name: 'SurveyLab', username: 'surveylab_test_bot' } as never);
      bot = service.bot!;
      bot.api.config.use(async (_prev, method, payload) => {
        calls.push({ method, payload: payload as Record<string, unknown> });
        return { ok: true, result: (method === 'sendMessage' ? { message_id: 1, date: 0, chat } : true) as never };
      });
    });

    afterAll(() => {
      delete process.env.TELEGRAM_BOT_TOKEN;
    });

    it('publishes the bot username for t.me links', async () => {
      const res = await request(app.getHttpServer()).get('/api/public/config').expect(200);
      expect(res.body).toEqual({ telegramBot: 'surveylab_test_bot' });
    });

    it('runs a respondent from the deep link to the thank-you message', async () => {
      const payload = `${slug}_tgchannel`;
      await say(`/start ${payload}`, [{ type: 'bot_command', offset: 0, length: 6 }]);
      expect(lastButtons().map((b) => b.text)).toEqual(["O'zbekcha", 'Русский']);

      await press("O'zbekcha");
      expect(lastText()).toBe('Rozimisiz?');
      await press('Roziman, boshlash');
      expect(lastText()).toContain('1/3');
      expect(lastText()).toContain('Kreditingiz bormi?');

      await press('Ha');
      expect(lastText()).toContain('Nechta?');
      await say('abc');
      expect(lastText()).toBe("Javob mos kelmadi, qaytadan urinib ko'ring.");
      await say('3');
      expect(lastText()).toContain('Manbalar');

      // multi: toggle two options, the keyboard is edited in place, then submit
      await press('A');
      await press('C');
      const edits = calls.filter((c) => c.method === 'editMessageReplyMarkup');
      expect(edits.length).toBe(2);
      await press('Tayyor');
      expect(lastText()).toContain('Izoh');
      expect(lastButtons().map((b) => b.text)).toEqual(['« Orqaga', "O'tkazib yuborish"]);
      await press("O'tkazib yuborish");
      expect(lastText()).toBe("Rahmat! Javoblaringiz anonim holda saqlandi.");

      // a second attempt is recognised without storing the Telegram id
      await say(`/start ${slug}`, [{ type: 'bot_command', offset: 0, length: 6 }]);
      await press("O'zbekcha");
      await press('Roziman, boshlash');
      expect(lastText()).toBe("Siz bu so'rovnomani allaqachon to'ldirgansiz. Rahmat!");
    });

    it('stores the bot response without any Telegram identifier', async () => {
      const [r] = await asOwner<{ source: string; status: string; respondent_hash: string }>(
        `SELECT source, status, respondent_hash FROM responses WHERE survey_id = $1 AND channel = 'telegram'`,
        [surveyId],
      );
      expect(r).toMatchObject({ source: 'tgchannel', status: 'completed' });
      const dump = JSON.stringify(await asOwner(`SELECT * FROM responses`)) + JSON.stringify(await asOwner(`SELECT * FROM bot_chats`));
      expect(dump).not.toContain(String(user.id));
      const answers = await asOwner<{ code: string; num_value: string | null; option_ids: string[] | null }>(
        `SELECT q.code, a.num_value, a.option_ids FROM answers a JOIN questions q ON q.id = a.question_id
         JOIN responses r ON r.id = a.response_id WHERE r.channel = 'telegram' ORDER BY q.position`,
      );
      expect(answers).toEqual([
        { code: 'has_loan', num_value: null, option_ids: [k.yes] },
        { code: 'loan_count', num_value: '3', option_ids: null },
        { code: 'sources', num_value: null, option_ids: [k.a, k.c] },
      ]);
    });

    it('rejects webhook calls without the secret', async () => {
      process.env.TELEGRAM_WEBHOOK_SECRET = 'webhook-secret-0123456789';
      await request(app.getHttpServer()).post('/api/telegram/webhook').send({ update_id: 1 }).expect(403);
      await request(app.getHttpServer())
        .post('/api/telegram/webhook')
        .set('X-Telegram-Bot-Api-Secret-Token', 'webhook-secret-0123456789')
        .send({ update_id: 999999 })
        .expect(200);
    });
  });
});
