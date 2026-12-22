import type pg from 'pg';
import { check, provisionSchema, store, transaction, primaryStore, storeCodePattern } from './db.ts';
import { createOwner } from './auth.ts';
import * as s from './schema.ts';

export async function createTenant(pool: pg.Pool, code: string, name: string, owner: NodeJS.ProcessEnv) {
  const storeName = s.required.parse(name);
  return provisionSchema(pool, code, async (db) => {
    const current = await store(db, true);
    await db.query('UPDATE store SET profile=$1', [{ ...current.profile, name: storeName }]);
    await createOwner(db, owner);
    return { code, name: storeName };
  });
}
export async function listTenants(pool: pg.Pool) {
  return transaction(pool, false, async (db) => [
    { code: primaryStore, active: true },
    ...(await db.query('SELECT code,active,created_at FROM medstock_tenants ORDER BY code')).rows,
  ]);
}
export async function setTenantActive(pool: pg.Pool, code: string, active: boolean) {
  check(
    storeCodePattern.test(code) && code !== primaryStore,
    'Invalid store code; main cannot be suspended',
  );
  return transaction(pool, true, async (db) => {
    const {
      rows: [tenant],
    } = await db.query<{ schema_name: string }>(
      'UPDATE medstock_tenants SET active=$2 WHERE code=$1 RETURNING schema_name',
      [code, active],
    );
    check(tenant, 'Unknown store', 404);
    // Revoke existing sessions on suspension. The identifier is generated and
    // constrained by the registry; never interpolate a customer-supplied name.
    if (!active) {
      check(/^medstock_[a-f0-9]{32}$/.test(tenant.schema_name), 'Invalid tenant schema');
      await db.query('DELETE FROM ' + tenant.schema_name + '.sessions');
    }
    return { code, active };
  });
}
