import pg from 'pg';
import { migratePlatform } from './platform-db.ts';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import type {
  StoreProfile,
  AppSettings,
  StaffMember,
  Medicine,
  MedicineBatch,
  Rack,
  BatchLocation,
  StockMovement,
  Customer,
  Supplier,
  SaleInvoice,
  PurchaseInvoice,
  ExpenseRecord,
} from '../../src/types/pharmacy.ts';

export type Db = pg.PoolClient;
export type StockItem = Medicine & { packOnly: boolean };
export type Purchase = PurchaseInvoice & { terms: 'cash' | 'credit'; dueDate?: string };
export type Tables = {
  staff: StaffMember;
  medicines: StockItem;
  racks: Rack;
  batches: MedicineBatch;
  locations: BatchLocation;
  movements: StockMovement & { fromSectionCode?: string; toSectionCode?: string };
  customers: Customer;
  suppliers: Supplier & { alias: string };
  purchases: Purchase;
  sales: SaleInvoice;
  expenses: ExpenseRecord;
  payments: {
    id: string;
    party: 'customer' | 'supplier';
    partyId: string;
    amountPaise: number;
    paymentMethod: string;
    createdAt: string;
    actorName: string;
  };
};
export type Table = keyof Tables;
export type Store = { profile: StoreProfile; settings: AppSettings; invoice_counter: number };
export class Problem extends Error {
  status: number;
  constructor(message: string, status = 422) {
    super(message);
    this.status = status;
  }
}
export function check(condition: unknown, message: string, status = 422): asserts condition {
  if (!condition) throw new Problem(message, status);
}
export function integer(n: number) {
  check(Number.isSafeInteger(n), 'Amount or quantity out of range');
  return n;
}
export function connect(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('DATABASE_URL is required');
  const pool = new pg.Pool({
    connectionString: url,
    max: 5,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  });
  pool.on('error', (err) => console.error('Database connection error', err.name));
  return pool;
}
export async function transaction<T>(pool: pg.Pool, write: boolean, fn: (db: Db) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query(write ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL lock_timeout='8s'");
    const result = await fn(db);
    await db.query('COMMIT');
    return result;
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}
// The original store stays in the connection's default schema. Other stores
// get independently migrated schemas; the registry is never in a tenant schema.
export const primaryStore = 'main';
export const storeCodePattern = /^[a-z0-9][a-z0-9-]{2,31}$/;
export async function selectTenant(db: Db, code: string, write = false) {
  check(storeCodePattern.test(code), 'Invalid login or session', 401);
  const {
    rows: [{ schema }],
  } = await db.query<{ schema: string }>('SELECT current_schema() AS schema');
  check(schema, 'Database connection requires a default schema');
  await setSchema(db, schema);
  if (code === primaryStore) return;
  const {
    rows: [tenant],
  } = await db.query<{ schema_name: string }>(
    'SELECT t.schema_name FROM medstock_tenants t WHERE t.code=$1 AND t.active AND NOT EXISTS (SELECT 1 FROM platform_subscriptions s WHERE s.store_code=t.code AND s.expires_at<=now())' +
      (write ? ' FOR SHARE OF t' : ''),
    [code],
  );
  check(tenant && /^medstock_[a-f0-9]{32}$/.test(tenant.schema_name), 'Invalid login or session', 401);
  await setSchema(db, tenant.schema_name);
}
export async function setSchema(db: Db, schema: string) {
  // Only one schema, no public fallback. Transaction-local configuration is
  // automatically reset when the pooled connection is committed or rolled back.
  await db.query("SELECT set_config('search_path', quote_ident($1), true)", [schema]);
}
export async function tenantTransaction<T>(
  pool: pg.Pool,
  write: boolean,
  code: string,
  fn: (db: Db) => Promise<T>,
) {
  return transaction(pool, write, async (db) => {
    await selectTenant(db, code, write);
    return fn(db);
  });
}
async function migrateSchema(db: Db) {
  const dir = new URL('../migrations/', import.meta.url);
  await db.query('CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY)');
  for (const name of (await readdir(dir)).sort().filter((n) => n.endsWith('.sql'))) {
    if ((await db.query('SELECT 1 FROM migrations WHERE name=$1', [name])).rowCount) continue;
    await db.query(await readFile(new URL(name, dir), 'utf8'));
    await db.query('INSERT INTO migrations VALUES ($1)', [name]);
  }
}
export async function migrate(pool: pg.Pool) {
  await transaction(pool, true, async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(456272)');
    const {
      rows: [{ schema }],
    } = await db.query<{ schema: string }>('SELECT current_schema() AS schema');
    check(schema, 'Database connection requires a default schema');
    await setSchema(db, schema);
    await migrateSchema(db);
    await db.query(`CREATE TABLE IF NOT EXISTS medstock_tenants (
      code text PRIMARY KEY CHECK (code ~ '^[a-z0-9][a-z0-9-]{2,31}$' AND code <> 'main'),
      schema_name text NOT NULL UNIQUE CHECK (schema_name ~ '^medstock_[a-f0-9]{32}$'),
      active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await migratePlatform(db);
    const tenants = (
      await db.query<{ schema_name: string }>('SELECT schema_name FROM medstock_tenants ORDER BY code')
    ).rows;
    for (const tenant of tenants) {
      await setSchema(db, tenant.schema_name);
      await migrateSchema(db);
    }
  });
}
// Provisioning runs only under operator control, never from an ordinary staff
// session. Registry, schema, migrations and owner are committed atomically.
export async function provisionSchemaInTransaction<T>(
  db: Db,
  code: string,
  initialize: (db: Db) => Promise<T>,
) {
  check(
    storeCodePattern.test(code) && code !== primaryStore,
    'Choose a unique store code (3–32 lowercase letters, numbers or hyphens; main is reserved)',
  );
  await db.query('SELECT pg_advisory_xact_lock(456272)');
  const {
    rows: [{ schema: base }],
  } = await db.query<{ schema: string }>('SELECT current_schema() AS schema');
  check(
    !(await db.query('SELECT 1 FROM medstock_tenants WHERE code=$1', [code])).rowCount,
    'Store code already exists',
    409,
  );
  const schema = 'medstock_' + randomUUID().replaceAll('-', '');
  await db.query('CREATE SCHEMA "' + schema + '"');
  await db.query('INSERT INTO medstock_tenants(code,schema_name) VALUES($1,$2)', [code, schema]);
  await setSchema(db, schema);
  await migrateSchema(db);
  const result = await initialize(db);
  await setSchema(db, base);
  return result;
}
export async function provisionSchema<T>(
  pool: pg.Pool,
  code: string,
  initialize: (db: Db) => Promise<T>,
) {
  return transaction(pool, true, (db) => provisionSchemaInTransaction(db, code, initialize));
}
// Table and filter expressions are internal constants. Request values use parameters.
export async function list<K extends Table>(
  db: Db,
  table: K,
  filter = '',
  args: unknown[] = [],
): Promise<Tables[K][]> {
  const rows = await db.query<{ data: Tables[K] }>('SELECT data FROM ' + table + ' ' + filter, args);
  return rows.rows.map((r) => r.data);
}
export async function one<K extends Table>(db: Db, table: K, id: string): Promise<Tables[K]> {
  const [record] = await list(db, table, 'WHERE id=$1', [id]);
  check(record, 'Unknown ' + table + ' record', 404);
  return record;
}
export async function save<K extends Table>(db: Db, table: K, data: Tables[K]) {
  const id = 'id' in data ? data.id : data.code;
  await db.query(
    'INSERT INTO ' +
      table +
      ' (id,data) VALUES ($1,$2) ON CONFLICT (id) DO UPDATE SET data=excluded.data',
    [id, data],
  );
  return data;
}
export async function store(db: Db, lock = false) {
  return (await db.query<Store>("SELECT * FROM store WHERE id='store'" + (lock ? ' FOR UPDATE' : '')))
    .rows[0];
}
