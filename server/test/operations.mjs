// Run only with a disposable loopback PostgreSQL cluster. Requires CREATEDB.
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { connect, migrate } from '../src/db.ts';
const target = new URL(process.env.TEST_DATABASE_URL);
assert(['localhost', '127.0.0.1'].includes(target.hostname));
const admin = connect(target.href),
  dir = mkdtempSync(tmpdir() + '/medstock-');
const name = 'ops_' + randomUUID().replaceAll('-', ''),
  clone = name + '_restore';
const endpoint = 'http://127.0.0.1:18088';
const owner = { phone: '9000000042', password: randomUUID() };
let service, db, restored;
const environment = {
  ...process.env,
  PORT: '18088',
  OWNER_PHONE: owner.phone,
  OWNER_PASSWORD: owner.password,
  NODE_ENV: 'production',
  GEMINI_API_KEY: '',
  ALLOWED_ORIGINS: 'http://localhost:5173',
  TRUST_PROXY_HOPS: '1',
};
async function start() {
  service = spawn(process.execPath, ['src/main.ts'], {
    env: environment,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  for (const stream of [service.stdout, service.stderr]) stream.on('data', (buf) => (logs += buf));
  for (let i = 0; i < 60; i++) {
    if (service.exitCode !== null) throw Error('Startup failed');
    const r = await fetch(endpoint + '/health').catch(() => null);
    if (r?.ok) {
      assert.equal((await r.json()).ok, true);
      return () => {
        assert(!logs.includes(owner.password));
        assert(!logs.includes(environment.DATABASE_URL));
        console.log('Service log validated', logs.trim().split('\n').length, 'lines');
      };
    }
    await sleep(100);
  }
  throw Error('Health check timed out');
}
async function stop() {
  if (service && service.exitCode === null) {
    const done = once(service, 'exit');
    service.kill('SIGTERM');
    await done;
  }
}
function pg(command, args) {
  execFileSync(command, args, {
    env: {
      ...process.env,
      PGHOST: target.hostname,
      PGPORT: target.port || '5432',
      PGUSER: decodeURIComponent(target.username),
      PGPASSWORD: decodeURIComponent(target.password),
    },
  });
}
const backup = (file) => pg('pg_dump', ['-Fc', '-f', dir + '/' + file, name]);
const restore = (file) =>
  pg('pg_restore', [
    '--exit-on-error',
    '--no-owner',
    '--clean',
    '--if-exists',
    '-d',
    clone,
    dir + '/' + file,
  ]);
try {
  await admin.query('CREATE DATABASE ' + name);
  await admin.query('CREATE DATABASE ' + clone);
  target.pathname = '/' + name;
  environment.DATABASE_URL = target.href;
  db = connect(target.href);
  target.pathname = '/' + clone;
  restored = connect(target.href);
  console.log(
    'PostgreSQL',
    (await db.query('SHOW server_version')).rows[0].server_version,
    'Node',
    process.version,
  );
  await db.query(readFileSync('migrations/001_store.sql', 'utf8'));
  await db.query(
    "CREATE TABLE migrations(name text PRIMARY KEY); INSERT INTO migrations VALUES ('001_store.sql'); UPDATE store SET invoice_counter=951",
  );
  backup('previous');
  await migrate(db);
  await migrate(db);
  assert.equal((await db.query('SELECT invoice_counter FROM store')).rows[0].invoice_counter, 951);
  assert.equal((await db.query('SELECT * FROM migrations')).rowCount, 2);
  console.log('PASS previous schema upgrade and repeat migration, counter 951 preserved');
  execFileSync(process.execPath, ['src/seed-demo.ts'], { env: environment });
  const check = await start();
  const api = (path, init = {}) => fetch(endpoint + '/api/' + path, init);
  assert.equal((await api('settings', { headers: { Origin: 'http://invalid.example' } })).status, 403);
  const preflight = await api('settings', {
    method: 'OPTIONS',
    headers: { Origin: environment.ALLOWED_ORIGINS },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), environment.ALLOWED_ORIGINS);
  const login = await api('auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(owner),
  });
  assert.equal(login.status, 200);
  const headers = { Authorization: 'Bearer ' + (await login.json()).token };
  const read = async (path) => {
    const r = await api(path, { headers });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    return r.json();
  };
  const initial = await read('workspace');
  assert.equal(initial.medicines.length, 52);
  await stop();
  check();
  delete environment.OWNER_PASSWORD;
  delete environment.OWNER_PHONE;
  const verify = await start();
  assert.deepEqual(await read('workspace'), initial);
  console.log(
    'PASS bootstrap, production health, CORS 403/204, restart, session and workspace persistence',
  );
  await db.query(`INSERT INTO medicines(id,data)
 SELECT 'sku_'||i, data||jsonb_build_object('id','sku_'||i,'brandName','Synthetic '||i,'barcode','load-'||i)
 FROM (SELECT data FROM medicines LIMIT 1) seed CROSS JOIN generate_series(1,948) i;
 INSERT INTO sales(id,data)
 SELECT 'inv_load_'||i,data||jsonb_build_object('id','inv_load_'||i,'invoiceNumber','LOAD-'||i,'createdAt',now()-i*interval '30 minutes')
 FROM (SELECT data FROM sales WHERE data->>'isReturned'='false' LIMIT 1) seed CROSS JOIN generate_series(1,2000) i`);
  const size = await read('workspace');
  console.log('Synthetic read load:', size.medicines.length, 'medicines', size.sales.length, 'sales');
  const paths = ['medicines?q=synthetic', 'inventory', 'reports', 'workspace'];
  const timings = paths.map(() => []);
  let failures = 0;
  await Promise.all(
    Array.from({ length: 6 }, async (_, n) => {
      for (let i = 0; i < 20; i++) {
        const idx = (n + i) % 4;
        const before = performance.now();
        try {
          await read(paths[idx]);
        } catch {
          failures++;
        }
        timings[idx].push(performance.now() - before);
      }
    }),
  );
  for (const [idx, a] of timings.entries()) {
    a.sort((a, b) => a - b);
    console.log(
      paths[idx],
      a.length,
      'requests p50',
      a[14].toFixed(1),
      'ms p95',
      a[28].toFixed(1),
      'ms max',
      a[29].toFixed(1),
      'ms',
    );
  }
  console.log('6 workers, failures', failures, 'of 120');
  assert.equal(failures, 0);
  await stop();
  verify();
  backup('current');
  restore('current');
  const checksum = async (conn) =>
    (await conn.query("SELECT md5(string_agg(data::text,',' ORDER BY id)) AS checksum FROM sales"))
      .rows[0];
  assert.deepEqual(await checksum(restored), await checksum(db));
  for (const table of [
    'store',
    'customers',
    'medicines',
    'locations',
    'batches',
    'movements',
    'sales',
    'purchases',
    'suppliers',
    'expenses',
    'staff',
  ]) {
    const q = 'SELECT * FROM ' + table + ' ORDER BY id';
    assert.deepEqual((await restored.query(q)).rows, (await db.query(q)).rows);
  }
  console.log('PASS pg_dump/pg_restore, 11 table equality including all sales');
  await restored.end();
  restored = null;
  await admin.query('DROP DATABASE ' + clone);
  await admin.query('CREATE DATABASE ' + clone);
  restore('previous');
  restored = connect(target.href);
  assert.equal((await restored.query('SELECT invoice_counter FROM store')).rows[0].invoice_counter, 951);
  assert.equal((await restored.query('SELECT * FROM migrations')).rowCount, 1);
  await migrate(restored);
  assert.equal((await restored.query('SELECT * FROM migrations')).rowCount, 2);
  console.log('PASS rollback to pre-upgrade backup and forward migration');
} finally {
  await stop();
  await db?.end();
  await restored?.end();
  for (const n of [name, clone]) await admin.query('DROP DATABASE IF EXISTS ' + n);
  await admin.end();
  rmSync(dir, { recursive: true, force: true });
}
