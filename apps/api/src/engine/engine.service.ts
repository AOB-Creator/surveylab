import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  isVisible,
  nextQuestion,
  qualityFlags,
  validateAnswer,
  visibleQuestions,
  type AnswerValue,
  type Answers,
  type LocalizedText,
  type Question,
} from '@surveylab/core';
import { createHmac } from 'node:crypto';
import type { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { rowsToQuestions, type OptionRow, type QuestionRow } from '../surveys/survey-mapping';

export type Channel = 'telegram' | 'web';

/** Completed responses needed before their median time is used for the speeder check. */
const MIN_FOR_MEDIAN = 10;

export interface LiveSurvey {
  id: string;
  title: string;
  slug: string;
  languages: string[];
  channels: string[];
  consentText: Record<string, string>;
  settings: { expectedMinutes?: number; kAnonymity?: number };
  versionId: string;
  questions: Question[];
  /** questions.id (row id) by question key */
  rowIds: Map<string, string>;
}

/** What a channel shows next. Texts are already in the respondent's language. */
export type EngineState =
  | { kind: 'question'; question: RenderedQuestion; progress: { index: number; total: number }; canGoBack: boolean; answer: AnswerValue | null }
  | { kind: 'completed' }
  | { kind: 'already_completed' };

export interface RenderedQuestion {
  id: string;
  type: Question['type'];
  required: boolean;
  text: string;
  help?: string;
  options?: { id: string; label: string }[];
  min?: number | string;
  max?: number | string;
  minLabel?: string;
  maxLabel?: string;
  integer?: boolean;
  maxLength?: number;
  multiline?: boolean;
  minSelected?: number;
  maxSelected?: number;
}

interface ResponseRow {
  id: string;
  version_id: string;
  status: 'in_progress' | 'completed' | 'dropped';
  lang: string;
  current_question: string | null;
}

const pick = (t: LocalizedText | undefined, lang: string): string | undefined =>
  t ? ((t as Record<string, string>)[lang] ?? Object.values(t)[0]) : undefined;

export function renderQuestion(q: Question, lang: string): RenderedQuestion {
  const base: RenderedQuestion = { id: q.id, type: q.type, required: q.required, text: pick(q.text, lang)!, help: pick(q.help, lang) };
  switch (q.type) {
    case 'single':
    case 'dropdown':
      return { ...base, options: q.options.map((o) => ({ id: o.id, label: pick(o.label, lang)! })) };
    case 'multi':
      return {
        ...base,
        options: q.options.map((o) => ({ id: o.id, label: pick(o.label, lang)! })),
        minSelected: q.minSelected,
        maxSelected: q.maxSelected,
      };
    case 'scale':
      return { ...base, min: q.min, max: q.max, minLabel: pick(q.minLabel, lang), maxLabel: pick(q.maxLabel, lang) };
    case 'number':
      return { ...base, min: q.min, max: q.max, integer: q.integer };
    case 'text':
      return { ...base, maxLength: q.maxLength, multiline: q.multiline };
    case 'date':
      return { ...base, min: q.min, max: q.max };
  }
}

/**
 * Runs a respondent through a live survey, whatever the channel. Respondents are identified only by
 * HMAC(secret, channel + survey + channel-specific key), so the raw Telegram id or browser token is never stored.
 */
@Injectable()
export class EngineService {
  private readonly secret: string;

  constructor(private readonly db: DbService) {
    const secret = process.env.RESPONDENT_HASH_SECRET ?? '';
    if (secret.length < 32) throw new Error('RESPONDENT_HASH_SECRET must be set to at least 32 characters');
    this.secret = secret;
  }

  respondentHash(channel: Channel, surveyId: string, key: string): string {
    return createHmac('sha256', this.secret).update(`${channel}:${surveyId}:${key}`).digest('hex');
  }

  /** The live survey for a slug, with the questions of its latest published version. */
  async liveSurvey(slug: string): Promise<LiveSurvey> {
    return this.db.run({ role: 'engine' }, (c) => this.loadLive(c, slug));
  }

  /** Starts or resumes. Starting twice with the same key resumes the same response. */
  async start(
    slug: string,
    channel: Channel,
    key: string,
    opts: { lang?: string; source?: string },
  ): Promise<{ survey: LiveSurvey; state: EngineState; lang: string }> {
    return this.db.run({ role: 'engine' }, async (c) => {
      const survey = await this.loadLive(c, slug);
      if (!survey.channels.includes(channel)) throw new NotFoundException({ error: 'channel_not_enabled' });
      const lang = opts.lang && survey.languages.includes(opts.lang) ? opts.lang : survey.languages[0];
      const hash = this.respondentHash(channel, survey.id, key);
      let r = await this.findResponse(c, survey.id, hash);
      if (r?.status === 'completed') return { survey, state: { kind: 'already_completed' } as const, lang: r.lang };
      if (!r) {
        const source = opts.source && /^[A-Za-z0-9_-]{1,32}$/.test(opts.source) ? opts.source : null;
        r = (
          await c.query<ResponseRow>(
            `INSERT INTO responses (survey_id, version_id, respondent_hash, channel, source, lang)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
            [survey.id, survey.versionId, hash, channel, source, lang],
          )
        ).rows[0];
        await this.bind(c, r.id);
        await c.query(`INSERT INTO events (response_id, survey_id, type) VALUES ($1, $2, 'start')`, [r.id, survey.id]);
      } else {
        await this.bind(c, r.id);
        if (opts.lang && survey.languages.includes(opts.lang) && opts.lang !== r.lang) {
          await c.query(`UPDATE responses SET lang = $2 WHERE id = $1`, [r.id, opts.lang]);
          r.lang = opts.lang;
        }
      }
      return { survey, state: await this.state(c, survey, r), lang: r.lang };
    });
  }

  /** The current state for a respondent who has already started. */
  async current(slug: string, channel: Channel, key: string): Promise<EngineState> {
    return this.withResponse(slug, channel, key, (c, survey, r) => this.state(c, survey, r));
  }

  /** Answers the current question and moves on. `null` skips an optional question. */
  async answer(slug: string, channel: Channel, key: string, questionId: string, value: AnswerValue | null): Promise<EngineState> {
    return this.withResponse(slug, channel, key, async (c, survey, r) => {
      if (r.status === 'completed') return { kind: 'already_completed' } as const;
      const questions = await this.questionsFor(c, survey, r.version_id);
      const answers = await this.answers(c, r.id, questions);
      const current = this.currentQuestion(questions, answers, r);
      if (!current || current.question.id !== questionId) throw new BadRequestException({ error: 'not_current_question' });
      const checked = validateAnswer(current.question, value);
      if (!checked.ok) throw new BadRequestException({ error: 'invalid_answer', reason: checked.error });

      const rowId = current.rowId;
      if (checked.value) {
        await c.query(
          `INSERT INTO answers (response_id, question_id, survey_id, option_ids, num_value, text_value)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (response_id, question_id) DO UPDATE
             SET option_ids = EXCLUDED.option_ids, num_value = EXCLUDED.num_value, text_value = EXCLUDED.text_value, answered_at = now()`,
          [r.id, rowId, survey.id, checked.value.optionIds ?? null, checked.value.num ?? null, checked.value.text ?? null],
        );
      } else {
        await c.query(`DELETE FROM answers WHERE response_id = $1 AND question_id = $2`, [r.id, rowId]);
      }
      await c.query(`INSERT INTO events (response_id, survey_id, type, question_id) VALUES ($1, $2, 'answer', $3)`, [r.id, survey.id, rowId]);

      const updated = new Map(answers);
      updated.set(questionId, checked.value);
      const next = nextQuestion(questions.map((q) => q.question), updated, questionId);
      if (!next) {
        await this.complete(c, survey, r, questions, updated);
        return { kind: 'completed' } as const;
      }
      const nextRow = questions.find((q) => q.question.id === next.id)!.rowId;
      await c.query(`UPDATE responses SET current_question = $2 WHERE id = $1`, [r.id, nextRow]);
      await c.query(`INSERT INTO events (response_id, survey_id, type, question_id) VALUES ($1, $2, 'view', $3)`, [r.id, survey.id, nextRow]);
      return this.state(c, survey, { ...r, current_question: nextRow });
    });
  }

  /** Goes back to the previous visible question. */
  async back(slug: string, channel: Channel, key: string): Promise<EngineState> {
    return this.withResponse(slug, channel, key, async (c, survey, r) => {
      if (r.status === 'completed') return { kind: 'already_completed' } as const;
      const questions = await this.questionsFor(c, survey, r.version_id);
      const answers = await this.answers(c, r.id, questions);
      const current = this.currentQuestion(questions, answers, r);
      const visible = visibleQuestions(questions.map((q) => q.question), answers);
      const i = current ? visible.findIndex((q) => q.id === current.question.id) : visible.length;
      if (i <= 0) return this.state(c, survey, r);
      const prevRow = questions.find((q) => q.question.id === visible[i - 1].id)!.rowId;
      await c.query(`UPDATE responses SET current_question = $2 WHERE id = $1`, [r.id, prevRow]);
      await c.query(`INSERT INTO events (response_id, survey_id, type, question_id) VALUES ($1, $2, 'back', $3)`, [r.id, survey.id, prevRow]);
      return this.state(c, survey, { ...r, current_question: prevRow });
    });
  }

  private async withResponse<T>(
    slug: string,
    channel: Channel,
    key: string,
    fn: (c: PoolClient, survey: LiveSurvey, r: ResponseRow) => Promise<T>,
  ): Promise<T> {
    return this.db.run({ role: 'engine' }, async (c) => {
      const survey = await this.loadLive(c, slug);
      const r = await this.findResponse(c, survey.id, this.respondentHash(channel, survey.id, key));
      if (!r) throw new NotFoundException({ error: 'not_started' });
      await this.bind(c, r.id);
      return fn(c, survey, r);
    });
  }

  /** Lets this transaction write to the respondent's own response (RLS: app.response_id). */
  private async bind(c: PoolClient, responseId: string) {
    await c.query(`SELECT set_config('app.response_id', $1, true)`, [responseId]);
  }

  private async complete(c: PoolClient, survey: LiveSurvey, r: ResponseRow, questions: { question: Question; rowId: string }[], answers: Answers) {
    // answers to questions that skip logic finally hid are not part of the response
    const hidden = questions.filter((q) => !isVisible(q.question, answers)).map((q) => q.rowId);
    if (hidden.length) await c.query(`DELETE FROM answers WHERE response_id = $1 AND question_id = ANY($2)`, [r.id, hidden]);
    const flags = await this.flagsFor(c, survey, r, questions, answers);
    await c.query(`UPDATE responses SET status = 'completed', completed_at = now(), current_question = NULL, flags = $2 WHERE id = $1`, [r.id, flags]);
    await c.query(`INSERT INTO events (response_id, survey_id, type) VALUES ($1, $2, 'complete')`, [r.id, survey.id]);
  }

  /**
   * Data-quality flags. The speeder check compares with the survey's expected time, or else with the
   * median time of the earlier completed responses once there are enough of them.
   */
  private async flagsFor(c: PoolClient, survey: LiveSurvey, r: ResponseRow, questions: { question: Question; rowId: string }[], answers: Answers) {
    const { rows } = await c.query<{ duration: number; median: number | null; done: number }>(
      `SELECT extract(epoch FROM now() - (SELECT started_at FROM responses WHERE id = $1))::float8 AS duration,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM completed_at - started_at))::float8 AS median,
              count(*)::int AS done
       FROM responses WHERE survey_id = $2 AND status = 'completed'`,
      [r.id, survey.id],
    );
    const { duration, median, done } = rows[0];
    const expected = survey.settings.expectedMinutes ? survey.settings.expectedMinutes * 60 : done >= MIN_FOR_MEDIAN ? median : null;
    const visible = questions.filter((q) => isVisible(q.question, answers)).map((q) => q.question);
    return qualityFlags(visible, answers, duration, expected);
  }

  private async state(c: PoolClient, survey: LiveSurvey, r: ResponseRow): Promise<EngineState> {
    if (r.status === 'completed') return { kind: 'already_completed' };
    const questions = await this.questionsFor(c, survey, r.version_id);
    const answers = await this.answers(c, r.id, questions);
    const current = this.currentQuestion(questions, answers, r);
    if (!current) {
      await this.complete(c, survey, r, questions, answers);
      return { kind: 'completed' };
    }
    const visible = visibleQuestions(questions.map((q) => q.question), answers);
    const index = visible.findIndex((q) => q.id === current.question.id);
    return {
      kind: 'question',
      question: renderQuestion(current.question, r.lang),
      progress: { index: index + 1, total: visible.length },
      canGoBack: index > 0,
      answer: answers.get(current.question.id) ?? null,
    };
  }

  /** The stored current question if still visible, otherwise the first visible unanswered one. */
  private currentQuestion(questions: { question: Question; rowId: string }[], answers: Answers, r: ResponseRow) {
    const stored = questions.find((q) => q.rowId === r.current_question);
    if (stored && isVisible(stored.question, answers)) return stored;
    const first = nextQuestion(questions.map((q) => q.question), answers, null);
    let q = first;
    while (q && answers.get(q.id)) q = nextQuestion(questions.map((x) => x.question), answers, q.id);
    return q ? questions.find((x) => x.question.id === q!.id)! : null;
  }

  private async answers(c: PoolClient, responseId: string, questions: { question: Question; rowId: string }[]): Promise<Map<string, AnswerValue | null>> {
    const { rows } = await c.query<{ question_id: string; option_ids: string[] | null; num_value: string | null; text_value: string | null }>(
      `SELECT question_id, option_ids, num_value, text_value FROM answers WHERE response_id = $1`,
      [responseId],
    );
    const byRow = new Map(questions.map((q) => [q.rowId, q.question.id]));
    const map = new Map<string, AnswerValue | null>();
    for (const a of rows) {
      const key = byRow.get(a.question_id);
      if (!key) continue;
      const v: AnswerValue = {};
      if (a.option_ids) v.optionIds = a.option_ids;
      if (a.num_value !== null) v.num = Number(a.num_value);
      if (a.text_value !== null) v.text = a.text_value;
      map.set(key, v);
    }
    return map;
  }

  /** Questions of the respondent's own version (a resumed response keeps the version it started on). */
  private async questionsFor(c: PoolClient, survey: LiveSurvey, versionId: string) {
    if (versionId === survey.versionId) return survey.questions.map((q) => ({ question: q, rowId: survey.rowIds.get(q.id)! }));
    const { questions, rowIds } = await this.readVersion(c, versionId);
    return questions.map((q) => ({ question: q, rowId: rowIds.get(q.id)! }));
  }

  private async findResponse(c: PoolClient, surveyId: string, hash: string): Promise<ResponseRow | undefined> {
    const { rows } = await c.query<ResponseRow>(
      `SELECT id, version_id, status, lang, current_question FROM responses WHERE survey_id = $1 AND respondent_hash = $2`,
      [surveyId, hash],
    );
    return rows[0];
  }

  private async loadLive(c: PoolClient, slug: string): Promise<LiveSurvey> {
    const { rows } = await c.query<{
      id: string;
      title: string;
      slug: string;
      languages: string[];
      channels: string[];
      consent_text: Record<string, string>;
      settings: LiveSurvey['settings'];
      version_id: string | null;
    }>(
      `SELECT s.id, s.title, s.slug, s.languages, s.channels, s.consent_text, s.settings,
              (SELECT v.id FROM survey_versions v WHERE v.survey_id = s.id AND v.published_at IS NOT NULL ORDER BY v.version DESC LIMIT 1) AS version_id
       FROM surveys s WHERE s.slug = $1`,
      [slug],
    );
    const s = rows[0];
    if (!s || !s.version_id) throw new NotFoundException({ error: 'survey_not_available' });
    const { questions, rowIds } = await this.readVersion(c, s.version_id);
    return {
      id: s.id,
      title: s.title,
      slug: s.slug,
      languages: s.languages,
      channels: s.channels,
      consentText: s.consent_text,
      settings: s.settings ?? {},
      versionId: s.version_id,
      questions,
      rowIds,
    };
  }

  private async readVersion(c: PoolClient, versionId: string) {
    const q = await c.query<QuestionRow>(`SELECT * FROM questions WHERE version_id = $1`, [versionId]);
    const o = await c.query<OptionRow>(
      `SELECT o.question_id, o.okey, o.position, o.code, o.label FROM options o JOIN questions q ON q.id = o.question_id WHERE q.version_id = $1`,
      [versionId],
    );
    return { questions: rowsToQuestions(q.rows, o.rows), rowIds: new Map(q.rows.map((r) => [r.qkey, r.id])) };
  }
}
