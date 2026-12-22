// Trusted deployment operator only. No public provisioning API.
import { connect, migrate } from './db.ts';
import { createTenant, listTenants, setTenantActive } from './tenants.ts';
const [action, code, name] = process.argv.slice(2);
if (!['list', 'create', 'suspend', 'resume'].includes(action || '')) {
  throw new Error(
    'Usage: tenant:manage list | create <code> <store name> | suspend <code> | resume <code>',
  );
}
const pool = connect();
try {
  await migrate(pool);
  if (action === 'list') console.log(JSON.stringify(await listTenants(pool), null, 2));
  else if (action === 'create') {
    console.log(
      await createTenant(pool, code || '', name || '', {
        OWNER_PHONE: process.env.NEW_OWNER_PHONE,
        OWNER_PASSWORD: process.env.NEW_OWNER_PASSWORD,
        OWNER_NAME: process.env.NEW_OWNER_NAME,
      }),
    );
  } else console.log(await setTenantActive(pool, code || '', action === 'resume'));
} finally {
  await pool.end();
}
