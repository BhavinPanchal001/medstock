import type { Db } from './db.ts';

// Platform tables exist only in the original/default schema.
export async function migratePlatform(db: Db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS platform_admin (
      id integer PRIMARY KEY CHECK(id=1), email text UNIQUE NOT NULL, password_hash text NOT NULL
    );
    CREATE TABLE IF NOT EXISTS platform_sessions (
      digest text PRIMARY KEY, expires_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS platform_plans (
      id uuid PRIMARY KEY, name text NOT NULL UNIQUE, price_paise bigint NOT NULL CHECK(price_paise>=0),
      period_days integer NOT NULL CHECK(period_days>0), trial_days integer NOT NULL CHECK(trial_days>=0),
      active boolean NOT NULL DEFAULT true
    );
    CREATE TABLE IF NOT EXISTS platform_subscriptions (
      store_code text PRIMARY KEY REFERENCES medstock_tenants(code), plan_id uuid NOT NULL REFERENCES platform_plans(id),
      kind text NOT NULL CHECK(kind IN ('trial','paid')), expires_at timestamptz NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS platform_payments (
      id uuid PRIMARY KEY, store_code text NOT NULL REFERENCES medstock_tenants(code), amount_paise bigint NOT NULL CHECK(amount_paise>0),
      method text NOT NULL, reference text NOT NULL, paid_on date NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(store_code,reference)
    );
    CREATE TABLE IF NOT EXISTS platform_audit (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, action text NOT NULL, target text NOT NULL,
      details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
    );
  `);
}
