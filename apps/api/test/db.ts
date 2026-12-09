import { Client } from 'pg';
import { migrate } from '../scripts/migrate';

export const ownerUrl = process.env.TEST_MIGRATION_DATABASE_URL;
export const appUrl = process.env.TEST_DATABASE_URL;
export const hasTestDb = !!ownerUrl && !!appUrl;

/** Drops and recreates the test database schema, then applies every migration. */
export async function resetDb(): Promise<void> {
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  await owner.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await owner.end();
  await migrate(ownerUrl!, decodeURIComponent(new URL(appUrl!).password), () => undefined);
}

/** Runs SQL as the owner (bypasses RLS), for test setup only. */
export async function asOwner<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    return (await owner.query(sql, params)).rows as T[];
  } finally {
    await owner.end();
  }
}
