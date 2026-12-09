import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Pool, type PoolClient } from 'pg';
import { withContext, type DbContext } from './context';
import { appDatabaseUrl } from './database-url';

/** Database access. Every query that touches tenant data runs inside `withContext`, so RLS applies. */
@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DbService.name);
  // Serverless instances each hold their own pool: keep it small.
  readonly pool = new Pool({ connectionString: appDatabaseUrl(), max: Number(process.env.DB_POOL_MAX ?? 10) });

  /** Refuses to serve as a role that RLS does not restrict (superuser, BYPASSRLS, or the tables' owner). */
  async onModuleInit() {
    const { rows } = await this.pool.query<{ role: string; bypass: boolean }>(
      `SELECT current_user AS role,
              r.rolsuper OR r.rolbypassrls
                OR EXISTS (SELECT 1 FROM pg_tables t WHERE t.schemaname = 'public' AND t.tablename = 'surveys'
                           AND t.tableowner = current_user) AS bypass
         FROM pg_roles r WHERE r.rolname = current_user`,
    );
    if (rows[0]?.bypass) {
      throw new Error(
        `the API is connected as "${rows[0].role}", which bypasses row-level security; ` +
          'connect as surveylab_app (set APP_DATABASE_URL, or APP_DB_PASSWORD with DATABASE_URL)',
      );
    }
    this.logger.log(`connected as ${rows[0]?.role}`);
  }

  run<T>(ctx: DbContext, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    return withContext(this.pool, ctx, fn);
  }

  async ping(): Promise<boolean> {
    const { rows } = await this.pool.query<{ ok: number }>('SELECT 1 AS ok');
    return rows[0]?.ok === 1;
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
