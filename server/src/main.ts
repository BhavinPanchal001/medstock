import { connect, migrate } from './db.ts';
import { setup } from './auth.ts';
import { setupPlatform } from './platform.ts';
import { createApp } from './app.ts';

const port = Number(process.env.PORT || 8080);
const pool = connect();
try {
  await migrate(pool);
  await setup(pool);
  await setupPlatform(pool);
} catch (error) {
  await pool.end();
  throw error;
}
const server = createApp(pool).listen(port, '0.0.0.0', () =>
  console.log('MedStock API listening on port', port),
);
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    server.close(() => void pool.end());
  });
