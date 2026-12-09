/**
 * Applies migrations/*.sql in name order, once each, as the owner role.
 * Then sets the login password of the RLS-restricted application role.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { migrationDatabaseUrl } from '../src/db/database-url';

/** apps/api/migrations, from scripts/ (ts-node) or from dist/scripts/ (compiled). */
function migrationsDir(): string {
  const candidates = [join(__dirname, '..', 'migrations'), join(__dirname, '..', '..', 'migrations')];
  const found = candidates.find((d) => existsSync(join(d, '001_init.sql')));
  if (!found) throw new Error('migrations directory not found');
  return found;
}

export async function migrate(connectionString: string, appPassword?: string, log = console.log): Promise<string[]> {
  const client = new Client({ connectionString });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const dir = migrationsDir();
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(name)) continue;
      await client.query('BEGIN');
      try {
        await client.query(readFileSync(join(dir, name), 'utf8'));
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`migration ${name} failed: ${(err as Error).message}`);
      }
      applied.push(name);
      log(`applied ${name}`);
    }
    if (appPassword) {
      await client.query(`ALTER ROLE surveylab_app WITH LOGIN PASSWORD ${client.escapeLiteral(appPassword)}`);
    }
  } finally {
    await client.end();
  }
  return applied;
}

if (require.main === module) {
  const url = migrationDatabaseUrl();
  if (!url) {
    console.error('MIGRATION_DATABASE_URL (or DATABASE_URL_UNPOOLED) is not set');
    process.exit(1);
  }
  migrate(url, process.env.APP_DB_PASSWORD).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
