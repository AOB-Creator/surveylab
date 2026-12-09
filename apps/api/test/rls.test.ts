/**
 * Integration test: tenant isolation is enforced by PostgreSQL itself.
 * Needs a database the owner role can recreate: TEST_MIGRATION_DATABASE_URL and TEST_DATABASE_URL
 * (the latter as surveylab_app). Skipped when they are not set.
 */
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrate';
import { withContext } from '../src/db/context';

const ownerUrl = process.env.TEST_MIGRATION_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_URL;
const appPassword = appUrl ? decodeURIComponent(new URL(appUrl).password) : '';

describe.skipIf(!ownerUrl || !appUrl)('row-level security', () => {
  let pool: Pool;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const owner = new Client({ connectionString: ownerUrl });
    await owner.connect();
    await owner.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await owner.end();
    await migrate(ownerUrl!, appPassword, () => undefined);

    pool = new Pool({ connectionString: appUrl });
    // register two researchers through the 'auth' role, as the signup endpoint will
    await withContext(pool, { role: 'auth' }, async (c) => {
      for (const name of ['alice', 'bob']) {
        const { rows } = await c.query(
          `INSERT INTO users (email, password_hash, status) VALUES ($1, 'x', 'active') RETURNING id`,
          [`${name}@example.com`],
        );
        ids[name] = rows[0].id;
      }
    });
    for (const name of ['alice', 'bob']) {
      await withContext(pool, { role: 'researcher', userId: ids[name] }, async (c) => {
        const s = await c.query(
          `INSERT INTO surveys (owner_id, title, slug, status) VALUES ($1, $2, $3, $4) RETURNING id`,
          [ids[name], `${name} survey`, `${name}-survey`, name === 'alice' ? 'live' : 'draft'],
        );
        ids[`${name}Survey`] = s.rows[0].id;
        const v = await c.query(
          `INSERT INTO survey_versions (survey_id, version, published_at) VALUES ($1, 1, now()) RETURNING id`,
          [s.rows[0].id],
        );
        ids[`${name}Version`] = v.rows[0].id;
        const q = await c.query(
          `INSERT INTO questions (survey_id, version_id, position, type, code, text) VALUES ($1, $2, 1, 'scale', 'q1', '{"uz":"Baho"}') RETURNING id`,
          [s.rows[0].id, v.rows[0].id],
        );
        ids[`${name}Question`] = q.rows[0].id;
      });
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  const researcher = (name: string) => ({ role: 'researcher' as const, userId: ids[name] });

  it('shows a researcher only their own surveys', async () => {
    const rows = await withContext(pool, researcher('alice'), async (c) => (await c.query('SELECT title FROM surveys')).rows);
    expect(rows.map((r) => r.title)).toEqual(['alice survey']);
  });

  it('refuses to create a survey for someone else', async () => {
    await expect(
      withContext(pool, researcher('bob'), (c) =>
        c.query(`INSERT INTO surveys (owner_id, title, slug) VALUES ($1, 'stolen', 'stolen-survey')`, [ids.alice]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('refuses to add questions to another researcher survey', async () => {
    await expect(
      withContext(pool, researcher('bob'), (c) =>
        c.query(
          `INSERT INTO questions (survey_id, version_id, position, type, code, text) VALUES ($1, $2, 2, 'text', 'x', '{"uz":"x"}')`,
          [ids.aliceSurvey, ids.aliceVersion],
        ),
      ),
    ).rejects.toThrow();
  });

  it('lets the anonymous engine answer live surveys only, and only its own response', async () => {
    const responseId = await withContext(pool, { role: 'engine' }, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO responses (survey_id, version_id, respondent_hash, channel, lang) VALUES ($1, $2, 'h1', 'web', 'uz') RETURNING id`,
        [ids.aliceSurvey, ids.aliceVersion],
      );
      return rows[0].id as string;
    });
    await withContext(pool, { role: 'engine', responseId }, (c) =>
      c.query(`INSERT INTO answers (response_id, question_id, survey_id, num_value) VALUES ($1, $2, $3, 4)`, [
        responseId,
        ids.aliceQuestion,
        ids.aliceSurvey,
      ]),
    );
    // another respondent's session cannot read that answer
    const other = await withContext(pool, { role: 'engine', responseId: '00000000-0000-0000-0000-000000000000' }, async (c) =>
      (await c.query('SELECT * FROM answers')).rows,
    );
    expect(other).toHaveLength(0);
    // a draft survey cannot be answered
    await expect(
      withContext(pool, { role: 'engine' }, (c) =>
        c.query(`INSERT INTO responses (survey_id, version_id, respondent_hash, channel, lang) VALUES ($1, $2, 'h2', 'web', 'uz')`, [
          ids.bobSurvey,
          ids.bobVersion,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
    // the owner sees the answer, the other researcher does not
    const own = await withContext(pool, researcher('alice'), async (c) => (await c.query('SELECT num_value FROM answers')).rows);
    expect(own.map((r) => Number(r.num_value))).toEqual([4]);
    const foreign = await withContext(pool, researcher('bob'), async (c) => (await c.query('SELECT * FROM answers')).rows);
    expect(foreign).toHaveLength(0);
  });

  it('gives the super admin every survey and nothing without a role', async () => {
    const all = await withContext(pool, { role: 'super_admin', userId: ids.alice }, async (c) =>
      (await c.query('SELECT count(*)::int AS n FROM surveys')).rows[0].n,
    );
    expect(all).toBe(2);
    const none = await pool.query('SELECT count(*)::int AS n FROM surveys');
    expect(none.rows[0].n).toBe(0);
  });

  it('rejects a survey_id that does not match the parent row', async () => {
    await expect(
      withContext(pool, { role: 'super_admin', userId: ids.alice }, (c) =>
        c.query(
          `INSERT INTO questions (survey_id, version_id, position, type, code, text) VALUES ($1, $2, 9, 'text', 'y', '{"uz":"y"}')`,
          [ids.bobSurvey, ids.aliceVersion],
        ),
      ),
    ).rejects.toThrow(/does not match/);
  });
});
