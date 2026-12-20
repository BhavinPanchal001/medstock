// Trusted operator only: reset platform authentication using protected environment variables.
import { z } from 'zod';
import { connect, migrate, transaction } from './db.ts';
import { hash } from './auth.ts';
import { password } from './schema.ts';
const email = z.email().trim().toLowerCase().parse(process.env.SUPER_ADMIN_EMAIL);
const secret = password.min(16).parse(process.env.SUPER_ADMIN_PASSWORD);
const pool = connect();
try {
  await migrate(pool);
  await transaction(pool, true, async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(456273)');
    await db.query(
      'INSERT INTO platform_admin VALUES(1,$1,$2) ON CONFLICT(id) DO UPDATE SET email=excluded.email,password_hash=excluded.password_hash',
      [email, await hash(secret)],
    );
    await db.query('DELETE FROM platform_sessions');
    await db.query(
      "INSERT INTO platform_audit(action,target) VALUES('admin.credentials_reset','platform')",
    );
  });
  console.log('Platform administrator credentials reset; all administrator sessions revoked.');
} finally {
  await pool.end();
}
