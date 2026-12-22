import express, { type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import {
  check,
  transaction,
  provisionSchemaInTransaction,
  store,
  storeCodePattern,
  type Db,
} from './db.ts';
import { createOwner, digest, hash } from './auth.ts';
import { phone, password, required } from './schema.ts';

const email = z.email().trim().toLowerCase().max(200);
const code = z.string().trim().toLowerCase().regex(storeCodePattern);
const planInput = z.strictObject({
  name: required.max(100),
  pricePaise: z.int().min(0).max(100000000),
  periodDays: z.int().min(1).max(3660),
  trialDays: z.int().min(0).max(365),
  active: z.boolean().default(true),
});
const subscriptionInput = z.strictObject({
  planId: z.uuid(),
  kind: z.enum(['trial', 'paid']),
  expiresOn: z.iso.date(),
  version: z.string().regex(/^\d+$/).nullable(),
});
const onboarding = z.strictObject({
  code,
  name: required,
  ownerName: required,
  ownerPhone: phone,
  ownerPassword: password,
  planId: z.uuid(),
  kind: z.enum(['trial', 'paid']),
});
const paymentInput = z.strictObject({
  amountPaise: z.int().positive().max(1000000000),
  method: z.enum(['Cash', 'UPI', 'Bank transfer', 'Card', 'Other']),
  reference: required.max(120),
  paidOn: z.iso.date(),
});
const loginInput = z.strictObject({ email, password: z.string().min(1).max(128) });

export async function setupPlatform(pool: pg.Pool, env: NodeJS.ProcessEnv = process.env) {
  await transaction(pool, true, async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(456273)');
    if ((await db.query('SELECT 1 FROM platform_admin WHERE id=1')).rowCount) return;
    if (!env.SUPER_ADMIN_EMAIL && !env.SUPER_ADMIN_PASSWORD) return;
    const address = email.parse(env.SUPER_ADMIN_EMAIL);
    const secret = password.min(16).parse(env.SUPER_ADMIN_PASSWORD);
    await db.query('INSERT INTO platform_admin VALUES(1,$1,$2)', [address, await hash(secret)]);
  });
}
function adminDigest(req: Request) {
  const match = /^Bearer platform_([a-f0-9]{64})$/.exec(req.get('Authorization') || '');
  check(match, 'Super Admin sign-in required', 401);
  return digest('platform_' + match[1]);
}
async function authorize(db: Db, req: Request, write: boolean) {
  const key = adminDigest(req);
  const found = await db.query(
    'SELECT 1 FROM platform_sessions WHERE digest=$1 AND expires_at>now()' + (write ? ' FOR SHARE' : ''),
    [key],
  );
  check(found.rowCount, 'Super Admin session expired', 401);
  return key;
}
async function audit(db: Db, action: string, target: string, details: object = {}) {
  await db.query('INSERT INTO platform_audit(action,target,details) VALUES($1,$2,$3)', [
    action,
    target,
    details,
  ]);
}
async function plan(db: Db, id: string, active = false) {
  const result = (
    await db.query('SELECT * FROM platform_plans WHERE id=$1' + (active ? ' AND active FOR SHARE' : ''), [id])
  ).rows[0];
  check(result, 'Plan not found or inactive', 404);
  return result;
}
async function lockTenant(db: Db, storeCode: string) {
  check(storeCode !== 'main', 'The original store is protected', 422);
  const row = (
    await db.query('SELECT schema_name FROM medstock_tenants WHERE code=$1 FOR UPDATE', [storeCode])
  ).rows[0];
  check(row, 'Store not found', 404);
  check(/^medstock_[a-f0-9]{32}$/.test(row.schema_name), 'Invalid store schema', 500);
  return row.schema_name as string;
}
// Schema identifiers are validated registry values, not request strings.
async function storeSummary(db: Db, schema: string, code: string) {
  const id = db.escapeIdentifier(schema);
  const profile = (await db.query('SELECT profile FROM ' + id + '.store WHERE id=$1', ['store'])).rows[0]
    ?.profile;
  const usage = (
    await db.query(
      'SELECT (SELECT count(*)::int FROM ' +
        id +
        '.staff) AS staff, (SELECT count(*)::int FROM ' +
        id +
        '.medicines) AS medicines, (SELECT count(*)::int FROM ' +
        id +
        '.sales) AS sales',
    )
  ).rows[0];
  return { code, name: profile?.name || code, phone: profile?.phone || '', ...usage };
}
// Preserve the directory even if a single tenant needs schema repair.
async function safeSummary(db: Db, schema: string, code: string) {
  await db.query('SAVEPOINT tenant_summary');
  try {
    return await storeSummary(db, schema, code);
  } catch (error) {
    await db.query('ROLLBACK TO SAVEPOINT tenant_summary');
    console.error('Store summary unavailable', code, (error as {code?: string}).code);
    return { code, name: code, phone: '', unavailable: true, staff: null, medicines: null, sales: null };
  } finally {
    await db.query('RELEASE SAVEPOINT tenant_summary');
  }
}
const versionSql = '(extract(epoch from s.updated_at)*1000000)::bigint::text';
async function history(db: Db, kind: 'payments' | 'activity', before?: string) {
  const rows = kind === 'payments'
    ? (await db.query(`SELECT id,store_code,amount_paise,method,reference,paid_on
         FROM platform_payments WHERE $1::uuid IS NULL OR (paid_on,created_at,id) <
         (SELECT paid_on,created_at,id FROM platform_payments WHERE id=$1)
         ORDER BY paid_on DESC,created_at DESC,id DESC LIMIT 101`, [before])).rows
    : (await db.query(`SELECT id,action,target,details,created_at FROM platform_audit
         WHERE $1::bigint IS NULL OR id < $1 ORDER BY id DESC LIMIT 101`, [before])).rows;
  return { rows: rows.slice(0,100), more: rows.length > 100 };
}
export function platformRouter(pool: pg.Pool) {
  const router = express.Router();
  router.post(
    '/login',
    rateLimit({ windowMs: 60000, limit: 8, standardHeaders: true, legacyHeaders: false }),
    async (req, res) => {
      const input = loginInput.parse(req.body);
      const result = await transaction(pool, true, async (db) => {
        const row = (await db.query('SELECT * FROM platform_admin WHERE id=1 FOR SHARE')).rows[0];
        const candidate = await hash(input.password, row?.password_hash.split(':')[0]);
        check(
          row &&
            row.email === input.email &&
            timingSafeEqual(Buffer.from(row.password_hash), Buffer.from(candidate)),
          'Invalid Super Admin login',
          401,
        );
        const token = 'platform_' + randomBytes(32).toString('hex');
        await db.query('DELETE FROM platform_sessions WHERE expires_at<=now()');
        await db.query("INSERT INTO platform_sessions VALUES($1,now()+interval '8 hours')", [
          digest(token),
        ]);
        return { token, email: row.email };
      });
      res.json(result);
    },
  );
  function route(
    method: 'get' | 'post' | 'put',
    path: string,
    fn: (db: Db, req: Request) => Promise<unknown>,
  ) {
    router[method](path, async (req, res) => {
      const result = await transaction(pool, method !== 'get', async (db) => {
        await authorize(db, req, method !== 'get' && path !== '/logout');
        return fn(db, req);
      });
      res.json(result);
    });
  }
  route('post', '/logout', async (db, req) => {
    await db.query('DELETE FROM platform_sessions WHERE digest=$1', [adminDigest(req)]);
    return { ok: true };
  });
  route('get', '/history/:kind', async (db, req) => {
    const kind = z.enum(['payments','activity']).parse(req.params.kind);
    const before = (kind === 'payments' ? z.uuid() : z.string().regex(/^\d{1,18}$/)).parse(req.query.before);
    return history(db, kind, before);
  });
  route('get', '/overview', async (db) => {
    const base = (await db.query('SELECT current_schema() AS schema')).rows[0].schema;
    const rows = (
      await db.query(`SELECT t.code,t.schema_name,t.active,t.created_at,s.kind,s.expires_at,${versionSql} AS version,s.plan_id,p.name AS plan_name,
      CASE WHEN NOT t.active THEN 'suspended' WHEN s.expires_at<=now() THEN 'expired' WHEN s.kind='trial' THEN 'trial' WHEN s.kind='paid' THEN 'paid' ELSE 'legacy' END AS status
      FROM medstock_tenants t LEFT JOIN platform_subscriptions s ON s.store_code=t.code LEFT JOIN platform_plans p ON p.id=s.plan_id ORDER BY t.created_at DESC`)
    ).rows;
    const stores = [
      {
        ...(await safeSummary(db, base, 'main')),
        active: true,
        status: 'legacy',
        protected: true,
        kind: null,
        plan_id: null,
        plan_name: null,
        expires_at: null,
        created_at: null,
      },
    ];
    for (const row of rows) {
      const { schema_name, ...meta } = row;
      stores.push({ ...meta, ...(await safeSummary(db, schema_name, row.code)), protected: false });
    }
    const plans = (await db.query('SELECT * FROM platform_plans ORDER BY active DESC,name')).rows;
    const payments = await history(db,'payments');
    const activity = await history(db,'activity');
    const total = (await db.query('SELECT coalesce(sum(amount_paise),0)::text AS total FROM platform_payments')).rows[0].total;
    return { stores, plans, payments: payments.rows, morePayments: payments.more,
      activity: activity.rows, moreActivity: activity.more, total };
  });
  route('post', '/plans', async (db, req) => {
    const p = planInput.parse(req.body),
      id = randomUUID();
    await db.query('INSERT INTO platform_plans VALUES($1,$2,$3,$4,$5,$6)', [
      id,
      p.name,
      p.pricePaise,
      p.periodDays,
      p.trialDays,
      p.active,
    ]);
    await audit(db, 'plan.created', p.name);
    return { id };
  });
  route('put', '/plans/:id', async (db, req) => {
    const p = planInput.parse(req.body),
      id = z.uuid().parse(req.params.id);
    const result = await db.query(
      'UPDATE platform_plans SET name=$2,price_paise=$3,period_days=$4,trial_days=$5,active=$6 WHERE id=$1',
      [id, p.name, p.pricePaise, p.periodDays, p.trialDays, p.active],
    );
    check(result.rowCount, 'Plan not found', 404);
    await audit(db, 'plan.updated', p.name);
    return { id };
  });
  route('post', '/stores', async (db, req) => {
    const input = onboarding.parse(req.body);
    // Wait for provisioning before reading the plan, then hold it through commit.
    await db.query('SELECT pg_advisory_xact_lock(456272)');
    const p = await plan(db, input.planId, true);
    const days = input.kind === 'trial' ? p.trial_days : p.period_days;
    check(days > 0, 'This plan has no trial period');
    await provisionSchemaInTransaction(db, input.code, async (tenant) => {
      const current = await store(tenant, true);
      await tenant.query('UPDATE store SET profile=$1', [
        { ...current.profile, name: input.name, phone: input.ownerPhone },
      ]);
      await createOwner(tenant, {
        OWNER_PHONE: input.ownerPhone,
        OWNER_PASSWORD: input.ownerPassword,
        OWNER_NAME: input.ownerName,
      });
    });
    await db.query(
      "INSERT INTO platform_subscriptions(store_code,plan_id,kind,expires_at) VALUES($1,$2,$3,now()+$4::int*interval '1 day')",
      [input.code, input.planId, input.kind, days],
    );
    await audit(db, 'store.created', input.code, { plan: p.name, kind: input.kind });
    return { code: input.code };
  });
  route('put', '/stores/:code/status', async (db, req) => {
    const c = code.parse(req.params.code),
      { active } = z.strictObject({ active: z.boolean() }).parse(req.body);
    const schema = await lockTenant(db, c);
    await db.query('UPDATE medstock_tenants SET active=$2 WHERE code=$1', [c, active]);
    if (!active) await db.query('DELETE FROM ' + db.escapeIdentifier(schema) + '.sessions');
    await audit(db, active ? 'store.reactivated' : 'store.suspended', c);
    return { code: c, active };
  });
  route('put', '/stores/:code/subscription', async (db, req) => {
    const c = code.parse(req.params.code),
      input = subscriptionInput.parse(req.body);
    const schema = await lockTenant(db, c);
    const p = await plan(db, input.planId, true);
    check(input.kind !== 'trial' || p.trial_days > 0, 'This plan has no trial period');
    const current = await db.query(`SELECT ${versionSql} AS version FROM platform_subscriptions s WHERE store_code=$1`, [c]);
    check((current.rows[0]?.version ?? null) === input.version,
      'Subscription changed. Reload the store and review its latest dates before saving.', 409);
    const expires = new Date(input.expiresOn + 'T18:30:00.000Z'); // midnight after selected India business date
    check(
      Number.isFinite(expires.getTime()) && expires.getTime() > Date.now(),
      'Choose a future expiry date',
    );
    await db.query(
      `INSERT INTO platform_subscriptions(store_code,plan_id,kind,expires_at) VALUES($1,$2,$3,$4) ON CONFLICT(store_code) DO UPDATE SET plan_id=excluded.plan_id,kind=excluded.kind,expires_at=excluded.expires_at,updated_at=greatest(clock_timestamp(),platform_subscriptions.updated_at+interval '1 microsecond')`,
      [c, input.planId, input.kind, expires],
    );
    // Require fresh logins after changing entitlements, even for previously expired accounts.
    await db.query('DELETE FROM ' + db.escapeIdentifier(schema) + '.sessions');
    await audit(db, 'subscription.updated', c, {
      plan: p.name,
      kind: input.kind,
      expiresOn: input.expiresOn,
    });
    return { code: c };
  });
  route('post', '/stores/:code/payments', async (db, req) => {
    const c = code.parse(req.params.code),
      input = paymentInput.parse(req.body);
    await lockTenant(db, c);
    check(
      input.paidOn <= new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
      'Payment date cannot be in the future',
    );
    const id = randomUUID();
    await db.query(
      'INSERT INTO platform_payments(id,store_code,amount_paise,method,reference,paid_on) VALUES($1,$2,$3,$4,$5,$6)',
      [id, c, input.amountPaise, input.method, input.reference, input.paidOn],
    );
    await audit(db, 'payment.recorded', c, {
      amountPaise: input.amountPaise,
      reference: input.reference,
    });
    return { id };
  });
  return router;
}
