import { connect, migrate } from './db.ts';
const pool = connect();
try {
  await migrate(pool);
} finally {
  await pool.end();
}
