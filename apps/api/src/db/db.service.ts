import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, type PoolClient } from 'pg';
import { withContext, type DbContext } from './context';

/** Database access. Every query that touches tenant data runs inside `withContext`, so RLS applies. */
@Injectable()
export class DbService implements OnModuleDestroy {
  readonly pool = new Pool({ connectionString: process.env.DATABASE_URL });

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
