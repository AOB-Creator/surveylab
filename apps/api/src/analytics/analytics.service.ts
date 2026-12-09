import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { AnswerValue } from '@surveylab/core';
import type { PoolClient } from 'pg';
import type { AuthUser } from '../auth/decorators';
import { DbService } from '../db/db.service';
import { rowsToQuestions, type OptionRow, type QuestionRow } from '../surveys/survey-mapping';
import { crosstab, CrosstabError, funnel, questionStats, summary } from './compute';
import { DEFAULT_K, durationSeconds, type Dataset, type DatasetResponse, type Filters } from './dataset';
import { codebook, toCsv, toSpss } from './export';

interface ResponseRow {
  id: string;
  channel: 'telegram' | 'web';
  source: string | null;
  lang: string;
  status: DatasetResponse['status'];
  flags: string[];
  excluded: boolean;
  started_at: Date;
  completed_at: Date | null;
  current_question: string | null;
}

/**
 * Monitoring and analysis. Every query runs as the signed-in user, so RLS limits it to surveys they
 * may manage. Answers of all published versions are mapped onto the latest one by stable question keys.
 */
@Injectable()
export class AnalyticsService {
  constructor(private readonly db: DbService) {}

  private as<T>(user: AuthUser, fn: (c: PoolClient) => Promise<T>): Promise<T> {
    return this.db.run({ role: user.role, userId: user.id }, fn);
  }

  async summary(user: AuthUser, surveyId: string, filters: Filters) {
    return summary(await this.load(user, surveyId, { ...filters, status: 'all' }));
  }

  async funnel(user: AuthUser, surveyId: string, filters: Filters) {
    return this.as(user, async (c) => {
      const ds = await this.loadWith(c, surveyId, { ...filters, status: 'all' });
      const { rows } = await c.query<{ response_id: string; question_id: string }>(
        `SELECT DISTINCT response_id, question_id FROM events
         WHERE survey_id = $1 AND type = 'view' AND question_id IS NOT NULL AND response_id = ANY($2::uuid[])`,
        [surveyId, ds.responses.map((r) => r.id)],
      );
      const viewed = new Map<string, Set<string>>();
      for (const e of rows) {
        const key = ds.rowKeys.get(e.question_id);
        if (!key) continue;
        if (!viewed.has(key)) viewed.set(key, new Set());
        viewed.get(key)!.add(e.response_id);
      }
      return funnel(ds, viewed);
    });
  }

  async questions(user: AuthUser, surveyId: string, filters: Filters) {
    const ds = await this.load(user, surveyId, filters);
    return { n: ds.responses.length, k: ds.k, questions: questionStats(ds) };
  }

  async crosstab(user: AuthUser, surveyId: string, filters: Filters, row: string, col: string) {
    const ds = await this.load(user, surveyId, filters);
    try {
      return { k: ds.k, ...crosstab(ds, row, col) };
    } catch (e) {
      if (e instanceof CrosstabError) throw new BadRequestException({ error: e.message });
      throw e;
    }
  }

  async responses(user: AuthUser, surveyId: string, filters: Filters, page: number, pageSize: number) {
    const ds = await this.load(user, surveyId, filters);
    const sorted = [...ds.responses].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
    return {
      total: sorted.length,
      page,
      pageSize,
      items: sorted.slice((page - 1) * pageSize, page * pageSize).map((r) => ({
        id: r.id,
        channel: r.channel,
        source: r.source,
        lang: r.lang,
        status: r.status,
        flags: r.flags,
        excluded: r.excluded,
        startedAt: r.startedAt,
        completedAt: r.completedAt,
        durationSeconds: durationSeconds(r) === null ? null : Math.round(durationSeconds(r)!),
        answered: ds.answers.get(r.id)?.size ?? 0,
      })),
    };
  }

  /** Excluding keeps the response but leaves it out of analysis and exports by default. */
  async setExcluded(user: AuthUser, surveyId: string, responseId: string, excluded: boolean) {
    return this.as(user, async (c) => {
      const { rows } = await c.query<{ id: string; excluded: boolean }>(
        `UPDATE responses SET excluded = $3 WHERE id = $2 AND survey_id = $1 RETURNING id, excluded`,
        [surveyId, responseId, excluded],
      );
      if (!rows[0]) throw new NotFoundException({ error: 'response_not_found' });
      return rows[0];
    });
  }

  async export(user: AuthUser, surveyId: string, filters: Filters, format: 'csv' | 'sps' | 'codebook', lang?: string) {
    const ds = await this.load(user, surveyId, filters);
    const l = lang && ds.survey.languages.includes(lang) ? lang : ds.survey.languages[0];
    const base = `${ds.survey.slug}-${new Date().toISOString().slice(0, 10)}`;
    if (format === 'csv') return { body: toCsv(ds, l), type: 'text/csv; charset=utf-8', filename: `${base}.csv` };
    if (format === 'sps') return { body: toSpss(ds, l), type: 'text/plain; charset=utf-8', filename: `${base}.sps` };
    return { body: JSON.stringify(codebook(ds, l), null, 2), type: 'application/json; charset=utf-8', filename: `${base}-codebook.json` };
  }

  private load(user: AuthUser, surveyId: string, filters: Filters) {
    return this.as(user, (c) => this.loadWith(c, surveyId, filters));
  }

  private async loadWith(c: PoolClient, surveyId: string, filters: Filters): Promise<Dataset> {
    const s = (
      await c.query<{ id: string; title: string; slug: string; languages: string[]; settings: Dataset['survey']['settings'] }>(
        `SELECT id, title, slug, languages, settings FROM surveys WHERE id = $1`,
        [surveyId],
      )
    ).rows[0];
    if (!s) throw new NotFoundException({ error: 'survey_not_found' });

    const version = (
      await c.query<{ id: string }>(
        `SELECT id FROM survey_versions WHERE survey_id = $1 AND published_at IS NOT NULL ORDER BY version DESC LIMIT 1`,
        [surveyId],
      )
    ).rows[0];
    const qRows = version ? (await c.query<QuestionRow>(`SELECT * FROM questions WHERE version_id = $1`, [version.id])).rows : [];
    const oRows = version
      ? (
          await c.query<OptionRow>(
            `SELECT o.question_id, o.okey, o.position, o.code, o.label FROM options o JOIN questions q ON q.id = o.question_id WHERE q.version_id = $1`,
            [version.id],
          )
        ).rows
      : [];
    const keys = await c.query<{ id: string; qkey: string }>(`SELECT id, qkey FROM questions WHERE survey_id = $1`, [surveyId]);

    const where = ['survey_id = $1'];
    const params: unknown[] = [surveyId];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (filters.status === 'completed') where.push(`status = 'completed'`);
    if (!filters.includeExcluded) where.push('NOT excluded');
    if (filters.channel) add('channel = ?', filters.channel);
    if (filters.source) add('source = ?', filters.source);
    if (filters.lang) add('lang = ?', filters.lang);
    if (filters.from) add('started_at >= ?::date', filters.from);
    if (filters.to) add(`started_at < ?::date + 1`, filters.to);
    const responses = (
      await c.query<ResponseRow>(
        `SELECT id, channel, source, lang, status, flags, excluded, started_at, completed_at, current_question
         FROM responses WHERE ${where.join(' AND ')}`,
        params,
      )
    ).rows;

    const answerRows = (
      await c.query<{ response_id: string; qkey: string; option_ids: string[] | null; num_value: string | null; text_value: string | null }>(
        `SELECT a.response_id, q.qkey, a.option_ids, a.num_value, a.text_value
         FROM answers a JOIN questions q ON q.id = a.question_id
         WHERE a.survey_id = $1 AND a.response_id = ANY($2::uuid[])`,
        [surveyId, responses.map((r) => r.id)],
      )
    ).rows;
    const answers = new Map<string, Map<string, AnswerValue>>();
    for (const a of answerRows) {
      const v: AnswerValue = {};
      if (a.option_ids) v.optionIds = a.option_ids;
      if (a.num_value !== null) v.num = Number(a.num_value);
      if (a.text_value !== null) v.text = a.text_value;
      if (!answers.has(a.response_id)) answers.set(a.response_id, new Map());
      answers.get(a.response_id)!.set(a.qkey, v);
    }

    const kept = responses.filter((r) => filters.f.every((f) => answers.get(r.id)?.get(f.questionId)?.optionIds?.includes(f.optionId)));
    const k = s.settings?.kAnonymity ?? DEFAULT_K;
    return {
      survey: { id: s.id, title: s.title, slug: s.slug, languages: s.languages, settings: s.settings ?? {} },
      questions: rowsToQuestions(qRows, oRows),
      responses: kept.map((r) => ({
        id: r.id,
        channel: r.channel,
        source: r.source,
        lang: r.lang,
        status: r.status,
        flags: r.flags,
        excluded: r.excluded,
        startedAt: r.started_at,
        completedAt: r.completed_at,
        currentQuestion: r.current_question,
      })),
      answers,
      rowKeys: new Map(keys.rows.map((r) => [r.id, r.qkey])),
      k,
    };
  }
}
