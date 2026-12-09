import { describe, expect, it } from 'vitest';
import { appDatabaseUrl, migrationDatabaseUrl } from '../src/db/database-url';

describe('appDatabaseUrl', () => {
  const owner = 'postgres://neondb_owner:ownerpw@ep-x-pooler.aws.neon.tech/neondb?sslmode=require';

  it('uses APP_DATABASE_URL when set', () => {
    expect(appDatabaseUrl({ APP_DATABASE_URL: 'postgres://a', DATABASE_URL: owner, APP_DB_PASSWORD: 'p' })).toBe('postgres://a');
  });

  it('switches an owner URL to surveylab_app with APP_DB_PASSWORD, keeping host and options', () => {
    const url = new URL(appDatabaseUrl({ DATABASE_URL: owner, APP_DB_PASSWORD: 'p@ss/word' })!);
    expect(url.username).toBe('surveylab_app');
    expect(decodeURIComponent(url.password)).toBe('p@ss/word');
    expect(url.host).toBe('ep-x-pooler.aws.neon.tech');
    expect(url.pathname).toBe('/neondb');
    expect(url.searchParams.get('sslmode')).toBe('require');
  });

  it('leaves DATABASE_URL alone when it is already surveylab_app or no password is given', () => {
    const app = 'postgres://surveylab_app:x@localhost:5432/surveylab';
    expect(appDatabaseUrl({ DATABASE_URL: app, APP_DB_PASSWORD: 'other' })).toBe(app);
    expect(appDatabaseUrl({ DATABASE_URL: owner })).toBe(owner);
  });
});

describe('migrationDatabaseUrl', () => {
  it('prefers MIGRATION_DATABASE_URL, then the unpooled URL', () => {
    expect(migrationDatabaseUrl({ MIGRATION_DATABASE_URL: 'a', DATABASE_URL_UNPOOLED: 'b' })).toBe('a');
    expect(migrationDatabaseUrl({ DATABASE_URL_UNPOOLED: 'b' })).toBe('b');
    expect(migrationDatabaseUrl({})).toBeUndefined();
  });
});
