/**
 * Connection string for the API's RLS-restricted role (surveylab_app).
 *
 * APP_DATABASE_URL wins when set. Otherwise, when APP_DB_PASSWORD is set and DATABASE_URL names another role
 * (a hosted database such as Neon gives the owner role's URL), the same server is used as surveylab_app with
 * that password. This keeps the API off the owner role, which RLS would not restrict.
 */
export function appDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.APP_DATABASE_URL) return env.APP_DATABASE_URL;
  const base = env.DATABASE_URL;
  if (!base || !env.APP_DB_PASSWORD) return base;
  const url = new URL(base);
  if (decodeURIComponent(url.username) === 'surveylab_app') return base;
  url.username = 'surveylab_app';
  url.password = encodeURIComponent(env.APP_DB_PASSWORD);
  return url.toString();
}

/** Owner connection for migrations: MIGRATION_DATABASE_URL, or the direct (unpooled) URL a Neon integration sets. */
export function migrationDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.MIGRATION_DATABASE_URL || env.DATABASE_URL_UNPOOLED || undefined;
}
