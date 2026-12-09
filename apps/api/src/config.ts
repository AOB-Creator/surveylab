/** Runtime configuration from environment variables, validated once at startup. */
export interface AppConfig {
  jwtSecret: string;
  accessTtlSeconds: number;
  refreshTtlDays: number;
  appUrl: string;
  cookieSecure: boolean;
  smtpUrl?: string;
  mailFrom: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const jwtSecret = env.JWT_SECRET ?? '';
  if (jwtSecret.length < 32) throw new Error('JWT_SECRET must be set to at least 32 characters');
  return {
    jwtSecret,
    accessTtlSeconds: Number(env.ACCESS_TTL_SECONDS ?? 15 * 60),
    refreshTtlDays: Number(env.REFRESH_TTL_DAYS ?? 30),
    appUrl: (
      env.APP_URL ??
      (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:4200')
    ).replace(/\/$/, ''),
    cookieSecure: env.COOKIE_SECURE !== 'false',
    smtpUrl: env.SMTP_URL || undefined,
    mailFrom: env.MAIL_FROM ?? 'SurveyLab <no-reply@localhost>',
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
