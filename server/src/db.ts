import pg from 'pg';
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
export async function migrate(pool: pg.Pool) {
  const dir = new URL('../migrations/', import.meta.url);
  await transaction(pool, true, async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(456272)');
    await db.query('CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY)');
    for (const name of (await readdir(dir)).sort().filter((n) => n.endsWith('.sql'))) {
      if ((await db.query('SELECT 1 FROM migrations WHERE name=$1', [name])).rowCount) continue;
      await db.query(await readFile(new URL(name, dir), 'utf8'));
      await db.query('INSERT INTO migrations VALUES ($1)', [name]);
    }
  });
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
