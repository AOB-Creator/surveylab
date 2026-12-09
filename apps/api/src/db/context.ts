import type { Pool, PoolClient } from 'pg';

/** Who is asking. Mirrors the `app.*` settings the RLS policies read (see migrations/001_init.sql). */
export type DbContext =
  | { role: 'researcher' | 'super_admin'; userId: string }
  | { role: 'engine'; responseId?: string }
  | { role: 'auth' };

/**
 * Runs `fn` in a transaction with the context set via set_config(..., true), which is
 * transaction-local: the settings cannot leak to the next user of a pooled connection.
 */
export async function withContext<T>(pool: Pool, ctx: DbContext, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT set_config('app.role', $1, true), set_config('app.user_id', $2, true), set_config('app.response_id', $3, true)`,
      [ctx.role, 'userId' in ctx ? ctx.userId : '', 'responseId' in ctx ? (ctx.responseId ?? '') : ''],
    );
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
