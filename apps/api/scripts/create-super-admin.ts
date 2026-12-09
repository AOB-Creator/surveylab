/**
 * Creates the platform's super admin, or promotes an existing account.
 * Usage: SUPER_ADMIN_EMAIL=... SUPER_ADMIN_PASSWORD=... node dist/scripts/create-super-admin.js
 * Runs as the owner role (MIGRATION_DATABASE_URL), since no API user may grant super admin.
 */
import * as argon2 from 'argon2';
import { Client } from 'pg';

async function main() {
  const url = process.env.MIGRATION_DATABASE_URL;
  const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!url || !email || !password || password.length < 12) {
    throw new Error('set MIGRATION_DATABASE_URL, SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD (at least 12 characters)');
  }
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query(
      `INSERT INTO users (email, password_hash, role, status, email_verified_at)
       VALUES ($1, $2, 'super_admin', 'active', now())
       ON CONFLICT (lower(email)) DO UPDATE
         SET role = 'super_admin', status = 'active', password_hash = EXCLUDED.password_hash, password_changed_at = now()
       RETURNING id`,
      [email, await argon2.hash(password)],
    );
    console.log(`super admin ready: ${email} (${rows[0].id})`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
