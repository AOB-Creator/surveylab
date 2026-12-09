import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { validateSurveyLogic, type Question } from '@surveylab/core';
import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { AuthUser } from '../auth/decorators';
import { DbService } from '../db/db.service';
import { missingTranslations, questionToRow, rowsToQuestions, type OptionRow, type QuestionRow } from './survey-mapping';

export interface SurveyMeta {
  title: string;
  languages: string[];
  channels: string[];
  consentText: Record<string, string>;
  settings: Record<string, unknown>;
}

interface SurveyRow {
  id: string;
  owner_id: string;
  title: string;
  slug: string;
  status: 'draft' | 'live' | 'closed';
  channels: string[];
  languages: string[];
  consent_text: Record<string, string>;
  settings: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

interface VersionRow {
  id: string;
  version: number;
  published_at: Date | null;
}

const toSurvey = (s: SurveyRow, versions: VersionRow[] = []) => {
  const live = versions.filter((v) => v.published_at).sort((a, b) => b.version - a.version)[0];
  const draft = versions.find((v) => !v.published_at);
  return {
    id: s.id,
    title: s.title,
    slug: s.slug,
    status: s.status,
    channels: s.channels,
    languages: s.languages,
    consentText: s.consent_text,
    settings: s.settings,
    liveVersion: live?.version ?? null,
    hasDraft: !!draft,
    createdAt: s.created_at,
    updatedAt: s.updated_at,
  };
};

const randomSlug = () => {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(randomBytes(8), (b) => alphabet[b % alphabet.length]).join('');
};

/** Survey builder. Every query runs as the signed-in user, so RLS limits it to their own surveys. */
@Injectable()
export class SurveysService {
  constructor(private readonly db: DbService) {}

  private as<T>(user: AuthUser, fn: (c: PoolClient) => Promise<T>): Promise<T> {
    return this.db.run({ role: user.role, userId: user.id }, fn);
  }

  async list(user: AuthUser) {
    return this.as(user, async (c) => {
      const { rows } = await c.query<SurveyRow & { versions: VersionRow[]; responses: number; completed: number }>(
        `SELECT s.*,
           coalesce((SELECT json_agg(json_build_object('id', v.id, 'version', v.version, 'published_at', v.published_at))
                     FROM survey_versions v WHERE v.survey_id = s.id), '[]') AS versions,
           (SELECT count(*)::int FROM responses r WHERE r.survey_id = s.id) AS responses,
           (SELECT count(*)::int FROM responses r WHERE r.survey_id = s.id AND r.status = 'completed') AS completed
         FROM surveys s WHERE s.owner_id = $1 ORDER BY s.created_at DESC`,
        [user.id],
      );
      return rows.map((r) => ({ ...toSurvey(r, r.versions), responses: r.responses, completed: r.completed }));
    });
  }

  async create(user: AuthUser, meta: SurveyMeta & { slug?: string }, questions?: Question[]) {
    if (questions) this.checkQuestions(questions);
    return this.as(user, async (c) => {
      await this.checkPlanLimit(c, user);
      const slug = meta.slug ?? randomSlug();
      const taken = await c.query(`SELECT 1 FROM surveys WHERE slug = $1`, [slug]);
      // RLS hides other owners' surveys, so a taken slug can also surface as a unique violation below.
      if (taken.rowCount) throw new ConflictException({ error: 'slug_taken' });
      let survey: SurveyRow;
      try {
        survey = (
          await c.query<SurveyRow>(
            `INSERT INTO surveys (owner_id, title, slug, channels, languages, consent_text, settings)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
            [user.id, meta.title, slug, meta.channels, meta.languages, meta.consentText, meta.settings],
          )
        ).rows[0];
      } catch (err) {
        if ((err as { code?: string }).code === '23505') throw new ConflictException({ error: 'slug_taken' });
        throw err;
      }
      const draft = (
        await c.query<VersionRow>(`INSERT INTO survey_versions (survey_id, version) VALUES ($1, 1) RETURNING *`, [survey.id])
      ).rows[0];
      if (questions) await this.writeQuestions(c, survey.id, draft.id, questions);
      return toSurvey(survey, [draft]);
    });
  }

  async get(user: AuthUser, id: string) {
    return this.as(user, async (c) => {
      const s = await this.load(c, id);
      return toSurvey(s, await this.versions(c, id));
    });
  }

  async update(user: AuthUser, id: string, patch: Partial<SurveyMeta>) {
    return this.as(user, async (c) => {
      await this.load(c, id);
      const { rows } = await c.query<SurveyRow>(
        `UPDATE surveys SET
           title = coalesce($2, title), channels = coalesce($3, channels), languages = coalesce($4, languages),
           consent_text = coalesce($5, consent_text), settings = coalesce($6, settings), updated_at = now()
         WHERE id = $1 RETURNING *`,
        [id, patch.title ?? null, patch.channels ?? null, patch.languages ?? null, patch.consentText ?? null, patch.settings ?? null],
      );
      return toSurvey(rows[0], await this.versions(c, id));
    });
  }

  /** Deleting is allowed only before any answer exists; research data is never thrown away by accident. */
  async remove(user: AuthUser, id: string) {
    await this.as(user, async (c) => {
      await this.load(c, id);
      const answered = await c.query(`SELECT 1 FROM responses WHERE survey_id = $1 LIMIT 1`, [id]);
      if (answered.rowCount) throw new ConflictException({ error: 'survey_has_responses' });
      await c.query(`DELETE FROM surveys WHERE id = $1`, [id]);
    });
  }

  /** The draft questions when a draft exists, otherwise the live ones (the starting point of the next draft). */
  async questions(user: AuthUser, id: string, which: 'draft' | 'live') {
    return this.as(user, async (c) => {
      await this.load(c, id);
      const versions = await this.versions(c, id);
      const live = versions.filter((v) => v.published_at).sort((a, b) => b.version - a.version)[0];
      const draft = versions.find((v) => !v.published_at);
      const v = which === 'live' ? live : (draft ?? live);
      if (!v) throw new NotFoundException({ error: 'no_published_version' });
      return { version: v.version, published: !!v.published_at, questions: await this.readQuestions(c, v.id) };
    });
  }

  /** Replaces the draft's questions. Published versions are never changed: editing after publishing opens a new draft. */
  async saveDraft(user: AuthUser, id: string, questions: Question[]) {
    this.checkQuestions(questions);
    return this.as(user, async (c) => {
      await this.load(c, id);
      const versions = await this.versions(c, id);
      let draft = versions.find((v) => !v.published_at);
      if (!draft) {
        const next = Math.max(0, ...versions.map((v) => v.version)) + 1;
        draft = (
          await c.query<VersionRow>(`INSERT INTO survey_versions (survey_id, version) VALUES ($1, $2) RETURNING *`, [id, next])
        ).rows[0];
      }
      await c.query(`DELETE FROM questions WHERE version_id = $1`, [draft.id]);
      await this.writeQuestions(c, id, draft.id, questions);
      await c.query(`UPDATE surveys SET updated_at = now() WHERE id = $1`, [id]);
      return { version: draft.version, published: false, questions };
    });
  }

  /** Publishes the draft: it becomes the version respondents get, and the survey goes live. */
  async publish(user: AuthUser, id: string) {
    return this.as(user, async (c) => {
      const s = await this.load(c, id);
      const draft = (await this.versions(c, id)).find((v) => !v.published_at);
      if (!draft) throw new BadRequestException({ error: 'nothing_to_publish' });
      const questions = await this.readQuestions(c, draft.id);
      if (questions.length === 0) throw new BadRequestException({ error: 'no_questions' });
      const missing = missingTranslations(questions, s.languages);
      for (const lang of s.languages) if (!s.consent_text[lang]) missing.unshift(`consentText.${lang}`);
      if (missing.length) throw new BadRequestException({ error: 'missing_translations', missing });
      await c.query(`UPDATE survey_versions SET published_at = now() WHERE id = $1`, [draft.id]);
      const { rows } = await c.query<SurveyRow>(`UPDATE surveys SET status = 'live', updated_at = now() WHERE id = $1 RETURNING *`, [id]);
      return toSurvey(rows[0], await this.versions(c, id));
    });
  }

  /** Stops (closed) or resumes (live) collecting answers. */
  async setStatus(user: AuthUser, id: string, status: 'live' | 'closed') {
    return this.as(user, async (c) => {
      await this.load(c, id);
      const versions = await this.versions(c, id);
      if (status === 'live' && !versions.some((v) => v.published_at)) {
        throw new BadRequestException({ error: 'publish_first' });
      }
      const { rows } = await c.query<SurveyRow>(`UPDATE surveys SET status = $2, updated_at = now() WHERE id = $1 RETURNING *`, [id, status]);
      return toSurvey(rows[0], versions);
    });
  }

  /** A portable definition (settings + questions) that `create` accepts back, for templates and backups. */
  async definition(user: AuthUser, id: string) {
    const survey = await this.get(user, id);
    const { questions } = await this.questions(user, id, 'draft');
    return {
      format: 'surveylab/v1',
      title: survey.title,
      languages: survey.languages,
      channels: survey.channels,
      consentText: survey.consentText,
      settings: survey.settings,
      questions,
    };
  }

  private checkQuestions(questions: Question[]) {
    const errors = validateSurveyLogic(questions);
    const optionKeys = new Set<string>();
    for (const q of questions) {
      if ('options' in q) {
        for (const o of q.options) {
          if (optionKeys.has(o.id)) errors.push(`${q.code}: option id ${o.id} is used more than once`);
          optionKeys.add(o.id);
        }
      }
    }
    if (errors.length) throw new BadRequestException({ error: 'invalid_questions', details: errors });
  }

  private async checkPlanLimit(c: PoolClient, user: AuthUser) {
    if (user.role === 'super_admin') return;
    const { rows } = await c.query<{ max: number | null; count: number }>(
      `SELECT (p.limits->>'maxSurveys')::int AS max, (SELECT count(*)::int FROM surveys WHERE owner_id = u.id) AS count
       FROM users u JOIN plans p ON p.id = u.plan_id WHERE u.id = $1`,
      [user.id],
    );
    const limit = rows[0];
    if (limit && limit.max !== null && limit.count >= limit.max) {
      throw new ForbiddenException({ error: 'plan_limit_reached', limit: 'maxSurveys', max: limit.max });
    }
  }

  private async load(c: PoolClient, id: string): Promise<SurveyRow> {
    const { rows } = await c.query<SurveyRow>(`SELECT * FROM surveys WHERE id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException({ error: 'survey_not_found' });
    return rows[0];
  }

  private async versions(c: PoolClient, surveyId: string): Promise<VersionRow[]> {
    return (await c.query<VersionRow>(`SELECT id, version, published_at FROM survey_versions WHERE survey_id = $1`, [surveyId])).rows;
  }

  private async readQuestions(c: PoolClient, versionId: string): Promise<Question[]> {
    const q = await c.query<QuestionRow>(`SELECT * FROM questions WHERE version_id = $1`, [versionId]);
    const o = await c.query<OptionRow>(
      `SELECT o.question_id, o.okey, o.position, o.code, o.label FROM options o JOIN questions q ON q.id = o.question_id WHERE q.version_id = $1`,
      [versionId],
    );
    return rowsToQuestions(q.rows, o.rows);
  }

  private async writeQuestions(c: PoolClient, surveyId: string, versionId: string, questions: Question[]) {
    for (const [i, q] of questions.entries()) {
      const r = questionToRow(q);
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO questions (survey_id, version_id, qkey, position, section, type, code, text, required, config, show_if)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [surveyId, versionId, r.qkey, i + 1, r.section, r.type, r.code, r.text, r.required, r.config, r.showIf],
      );
      if ('options' in q) {
        for (const [j, o] of q.options.entries()) {
          await c.query(
            `INSERT INTO options (survey_id, question_id, okey, position, code, label) VALUES ($1, $2, $3, $4, $5, $6)`,
            [surveyId, rows[0].id, o.id, j + 1, o.code, o.label],
          );
        }
      }
    }
  }
}
