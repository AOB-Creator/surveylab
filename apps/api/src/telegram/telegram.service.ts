import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { AnswerValue } from '@surveylab/core';
import { Bot, InlineKeyboard, type Context } from 'grammy';
import type { BotFullInfo } from 'grammy/types';
import { createHmac } from 'node:crypto';
import { DbService } from '../db/db.service';
import { EngineService, type EngineState, type RenderedQuestion } from '../engine/engine.service';
import { LANGUAGE_NAMES, t, type TextKey } from './texts';

interface ChatRow {
  chat_hash: string;
  survey_slug: string;
  source: string | null;
  stage: 'lang' | 'consent' | 'survey';
  lang: string | null;
  multi_selection: string[];
}

/** Callback data must stay under Telegram's 64 bytes: a short tag of the question id guards against stale buttons. */
const tag = (questionId: string) => questionId.replace(/-/g, '').slice(0, 8);

const reasonText: Record<string, TextKey> = {
  required: 'required',
  too_few: 'tooFew',
  too_many: 'tooMany',
  out_of_range: 'outOfRange',
};

/**
 * The shared platform bot. Deep link: t.me/<bot>?start=<slug> or ?start=<slug>_<source>.
 * Runs on webhooks (TelegramController); without TELEGRAM_BOT_TOKEN the bot is disabled.
 */
@Injectable()
export class TelegramService implements OnModuleInit {
  private readonly logger = new Logger(TelegramService.name);
  bot?: Bot;

  constructor(
    private readonly engine: EngineService,
    private readonly db: DbService,
  ) {}

  /** `botInfo` lets tests run without calling Telegram. */
  async onModuleInit(botInfo?: BotFullInfo) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      this.logger.warn('TELEGRAM_BOT_TOKEN is not set; the Telegram bot is disabled');
      return;
    }
    this.bot = new Bot(token, botInfo ? { botInfo } : undefined);
    this.register(this.bot);
    if (!botInfo) await this.bot.init();
  }

  private chatHash(chatId: number): string {
    return createHmac('sha256', process.env.RESPONDENT_HASH_SECRET ?? '').update(`chat:${chatId}`).digest('hex');
  }

  private register(bot: Bot) {
    bot.command('start', (ctx) => this.onStart(ctx));
    bot.callbackQuery(/^l:(\w+)$/, (ctx) => this.onLanguage(ctx, ctx.match[1]));
    bot.callbackQuery(/^c:(y|n)$/, (ctx) => this.onConsent(ctx, ctx.match[1] === 'y'));
    bot.callbackQuery(/^a:(\w{8}):(\d+)$/, (ctx) => this.onOption(ctx, ctx.match[1], Number(ctx.match[2])));
    bot.callbackQuery(/^n:(\w{8}):(-?\d+)$/, (ctx) => this.onScale(ctx, ctx.match[1], Number(ctx.match[2])));
    bot.callbackQuery(/^t:(\w{8}):(\d+)$/, (ctx) => this.onToggle(ctx, ctx.match[1], Number(ctx.match[2])));
    bot.callbackQuery(/^d:(\w{8})$/, (ctx) => this.onMultiDone(ctx, ctx.match[1]));
    bot.callbackQuery(/^s:(\w{8})$/, (ctx) => this.onSkip(ctx, ctx.match[1]));
    bot.callbackQuery('b', (ctx) => this.onBack(ctx));
    bot.on('message:text', (ctx) => this.onText(ctx));
    bot.catch((err) => this.logger.error(`bot update failed: ${(err.error as Error)?.message ?? err.message}`));
  }

  // --- conversation state -------------------------------------------------

  private async getChat(chatId: number): Promise<ChatRow | undefined> {
    return this.db.run({ role: 'engine' }, async (c) =>
      (await c.query<ChatRow>(`SELECT * FROM bot_chats WHERE chat_hash = $1`, [this.chatHash(chatId)])).rows[0],
    );
  }

  private async saveChat(chatId: number, row: Omit<ChatRow, 'chat_hash' | 'multi_selection'> & { multi_selection?: string[] }) {
    await this.db.run({ role: 'engine' }, (c) =>
      c.query(
        `INSERT INTO bot_chats (chat_hash, survey_slug, source, stage, lang, multi_selection) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (chat_hash) DO UPDATE SET survey_slug = $2, source = $3, stage = $4, lang = $5, multi_selection = $6, updated_at = now()`,
        [this.chatHash(chatId), row.survey_slug, row.source, row.stage, row.lang, row.multi_selection ?? []],
      ),
    );
  }

  private async setSelection(chatId: number, selection: string[]) {
    await this.db.run({ role: 'engine' }, (c) =>
      c.query(`UPDATE bot_chats SET multi_selection = $2, updated_at = now() WHERE chat_hash = $1`, [this.chatHash(chatId), selection]),
    );
  }

  private async dropChat(chatId: number) {
    await this.db.run({ role: 'engine' }, (c) => c.query(`DELETE FROM bot_chats WHERE chat_hash = $1`, [this.chatHash(chatId)]));
  }

  // --- handlers -------------------------------------------------------------

  private async onStart(ctx: Context) {
    const payload = (ctx.match as string | undefined)?.trim() ?? '';
    const m = /^([a-z0-9][a-z0-9-]{2,31})(?:_([A-Za-z0-9-]{1,32}))?$/.exec(payload);
    if (!m) {
      const existing = await this.getChat(ctx.chat!.id);
      if (existing?.stage === 'survey') return this.resume(ctx, existing);
      return ctx.reply(t(ctx.from?.language_code, 'noSurvey'));
    }
    const [, slug, source] = m;
    let survey;
    try {
      survey = await this.engine.liveSurvey(slug);
    } catch {
      return ctx.reply(t(ctx.from?.language_code, 'notAvailable'));
    }
    if (!survey.channels.includes('telegram')) return ctx.reply(t(ctx.from?.language_code, 'notAvailable'));

    if (survey.languages.length === 1) {
      await this.saveChat(ctx.chat!.id, { survey_slug: slug, source: source ?? null, stage: 'consent', lang: survey.languages[0] });
      return this.askConsent(ctx, survey.languages[0], survey.consentText);
    }
    await this.saveChat(ctx.chat!.id, { survey_slug: slug, source: source ?? null, stage: 'lang', lang: null });
    const kb = new InlineKeyboard();
    survey.languages.forEach((l) => kb.text(LANGUAGE_NAMES[l] ?? l, `l:${l}`).row());
    return ctx.reply(`${survey.title}\n\n${survey.languages.map((l) => t(l, 'chooseLanguage')).join(' / ')}`, { reply_markup: kb });
  }

  private async onLanguage(ctx: Context, lang: string) {
    await ctx.answerCallbackQuery();
    const chat = await this.getChat(ctx.chat!.id);
    if (!chat || chat.stage !== 'lang') return;
    const survey = await this.engine.liveSurvey(chat.survey_slug).catch(() => null);
    if (!survey || !survey.languages.includes(lang)) return ctx.reply(t(lang, 'notAvailable'));
    await this.saveChat(ctx.chat!.id, { ...chat, stage: 'consent', lang });
    return this.askConsent(ctx, lang, survey.consentText);
  }

  private askConsent(ctx: Context, lang: string, consent: Record<string, string>) {
    const kb = new InlineKeyboard().text(t(lang, 'consentYes'), 'c:y').row().text(t(lang, 'consentNo'), 'c:n');
    return ctx.reply(consent[lang] ?? Object.values(consent)[0] ?? '', { reply_markup: kb });
  }

  private async onConsent(ctx: Context, agreed: boolean) {
    await ctx.answerCallbackQuery();
    const chat = await this.getChat(ctx.chat!.id);
    if (!chat || chat.stage !== 'consent') return;
    if (!agreed) {
      await this.dropChat(ctx.chat!.id);
      return ctx.reply(t(chat.lang, 'declined'));
    }
    try {
      const { state, lang } = await this.engine.start(chat.survey_slug, 'telegram', String(ctx.from!.id), {
        lang: chat.lang ?? undefined,
        source: chat.source ?? undefined,
      });
      await this.saveChat(ctx.chat!.id, { ...chat, stage: 'survey', lang, multi_selection: [] });
      return this.show(ctx, { ...chat, lang }, state);
    } catch {
      return ctx.reply(t(chat.lang, 'notAvailable'));
    }
  }

  private async resume(ctx: Context, chat: ChatRow) {
    const state = await this.engine.current(chat.survey_slug, 'telegram', String(ctx.from!.id)).catch(() => null);
    if (!state) return ctx.reply(t(chat.lang, 'notAvailable'));
    return this.show(ctx, chat, state);
  }

  /** Common path for every answer: checks the button is for the current question, then answers. */
  private async answerCurrent(ctx: Context, qtag: string | null, build: (q: RenderedQuestion, chat: ChatRow) => AnswerValue | null | undefined) {
    const chat = await this.getChat(ctx.chat!.id);
    if (!chat || chat.stage !== 'survey') return;
    const key = String(ctx.from!.id);
    const state = await this.engine.current(chat.survey_slug, 'telegram', key).catch(() => null);
    if (!state) return ctx.reply(t(chat.lang, 'notAvailable'));
    if (state.kind !== 'question') return this.show(ctx, chat, state);
    if (qtag !== null && tag(state.question.id) !== qtag) return ctx.reply(t(chat.lang, 'stale'));
    const value = build(state.question, chat);
    if (value === undefined) return; // nothing to submit yet
    try {
      const next = await this.engine.answer(chat.survey_slug, 'telegram', key, state.question.id, value);
      if (chat.multi_selection.length) await this.setSelection(ctx.chat!.id, []);
      return this.show(ctx, { ...chat, multi_selection: [] }, next);
    } catch (err) {
      const reason = (err as { response?: { reason?: string } }).response?.reason ?? '';
      const n = reason === 'too_few' ? state.question.minSelected : state.question.maxSelected;
      return ctx.reply(t(chat.lang, reasonText[reason] ?? 'invalid', { n: n ?? '' }));
    }
  }

  private async onOption(ctx: Context, qtag: string, index: number) {
    await ctx.answerCallbackQuery();
    return this.answerCurrent(ctx, qtag, (q) => {
      const o = q.options?.[index];
      return o && (q.type === 'single' || q.type === 'dropdown') ? { optionIds: [o.id] } : undefined;
    });
  }

  private async onScale(ctx: Context, qtag: string, value: number) {
    await ctx.answerCallbackQuery();
    return this.answerCurrent(ctx, qtag, (q) => (q.type === 'scale' ? { num: value } : undefined));
  }

  private async onToggle(ctx: Context, qtag: string, index: number) {
    await ctx.answerCallbackQuery();
    const chat = await this.getChat(ctx.chat!.id);
    if (!chat || chat.stage !== 'survey') return;
    const state = await this.engine.current(chat.survey_slug, 'telegram', String(ctx.from!.id)).catch(() => null);
    if (!state || state.kind !== 'question' || state.question.type !== 'multi' || tag(state.question.id) !== qtag) {
      return ctx.reply(t(chat.lang, 'stale'));
    }
    const o = state.question.options?.[index];
    if (!o) return;
    const selection = chat.multi_selection.includes(o.id) ? chat.multi_selection.filter((id) => id !== o.id) : [...chat.multi_selection, o.id];
    await this.setSelection(ctx.chat!.id, selection);
    await ctx.editMessageReplyMarkup({ reply_markup: this.keyboard(state, chat.lang!, selection) }).catch(() => undefined);
  }

  private async onMultiDone(ctx: Context, qtag: string) {
    await ctx.answerCallbackQuery();
    return this.answerCurrent(ctx, qtag, (q, chat) => (q.type === 'multi' ? { optionIds: chat.multi_selection } : undefined));
  }

  private async onSkip(ctx: Context, qtag: string) {
    await ctx.answerCallbackQuery();
    return this.answerCurrent(ctx, qtag, (q) => (q.required ? undefined : null));
  }

  private async onBack(ctx: Context) {
    await ctx.answerCallbackQuery();
    const chat = await this.getChat(ctx.chat!.id);
    if (!chat || chat.stage !== 'survey') return;
    const state = await this.engine.back(chat.survey_slug, 'telegram', String(ctx.from!.id)).catch(() => null);
    if (!state) return ctx.reply(t(chat.lang, 'notAvailable'));
    await this.setSelection(ctx.chat!.id, []);
    return this.show(ctx, { ...chat, multi_selection: [] }, state);
  }

  private async onText(ctx: Context) {
    const text = ctx.message!.text!.trim();
    if (text.startsWith('/')) return;
    const chat = await this.getChat(ctx.chat!.id);
    if (!chat) return ctx.reply(t(ctx.from?.language_code, 'noSurvey'));
    if (chat.stage !== 'survey') return ctx.reply(t(chat.lang, 'chooseAbove'));
    return this.answerCurrent(ctx, null, (q) => {
      if (q.type === 'number') {
        const n = Number(text.replace(/\s/g, '').replace(',', '.'));
        return Number.isFinite(n) ? { num: n } : { text }; // a non-number is refused by validation
      }
      if (q.type === 'text' || q.type === 'date') return { text };
      void ctx.reply(t(chat.lang, 'chooseAbove'));
      return undefined;
    });
  }

  // --- rendering ------------------------------------------------------------

  private async show(ctx: Context, chat: Pick<ChatRow, 'lang' | 'multi_selection'> & { survey_slug: string }, state: EngineState) {
    const lang = chat.lang ?? 'uz';
    if (state.kind !== 'question') {
      await this.dropChat(ctx.chat!.id);
      return ctx.reply(t(lang, state.kind === 'completed' ? 'completed' : 'alreadyCompleted'));
    }
    const q = state.question;
    const lines = [`${state.progress.index}/${state.progress.total}`, '', q.text];
    if (q.help) lines.push('', q.help);
    if (q.type === 'scale' && (q.minLabel || q.maxLabel)) lines.push('', `${q.min} = ${q.minLabel ?? ''}`, `${q.max} = ${q.maxLabel ?? ''}`);
    if (q.type === 'number') lines.push('', t(lang, 'typeNumber'));
    if (q.type === 'text') lines.push('', t(lang, 'typeText'));
    if (q.type === 'date') lines.push('', t(lang, 'typeDate'));
    return ctx.reply(lines.join('\n'), { reply_markup: this.keyboard(state, lang, chat.multi_selection) });
  }

  private keyboard(state: Extract<EngineState, { kind: 'question' }>, lang: string, selection: string[]): InlineKeyboard {
    const q = state.question;
    const id = tag(q.id);
    const kb = new InlineKeyboard();
    if (q.type === 'single' || q.type === 'dropdown') {
      q.options!.forEach((o, i) => kb.text(o.label, `a:${id}:${i}`).row());
    } else if (q.type === 'multi') {
      q.options!.forEach((o, i) => kb.text(`${selection.includes(o.id) ? '✅ ' : ''}${o.label}`, `t:${id}:${i}`).row());
      kb.text(t(lang, 'done'), `d:${id}`).row();
    } else if (q.type === 'scale') {
      const min = Number(q.min);
      const max = Number(q.max);
      const perRow = max - min + 1 > 6 ? Math.ceil((max - min + 1) / 2) : max - min + 1;
      for (let v = min, i = 0; v <= max; v++, i++) {
        if (i > 0 && i % perRow === 0) kb.row();
        kb.text(String(v), `n:${id}:${v}`);
      }
      kb.row();
    }
    if (state.canGoBack) kb.text(t(lang, 'back'), 'b');
    if (!q.required) kb.text(t(lang, 'skip'), `s:${id}`);
    return kb;
  }
}
