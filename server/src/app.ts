import { networkPrinter, printJob, sendReceipt } from './printer.ts';
import express, { type Request, type ErrorRequestHandler } from 'express';
import { platformRouter } from './platform.ts';
import { rateLimit } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { ZodError } from 'zod';
import {
  Problem,
  check,
  store,
  list,
  one,
  save,
  tenantTransaction,
  type Db,
  type Tables,
  type Store,
  type Table,
} from './db.ts';
import {
  actor,
  digest,
  editStaff,
  permit,
  sessionKey,
  sessionStore,
  signIn,
  type Permission,
} from './auth.ts';
import * as s from './schema.ts';
import * as stock from './inventory.ts';
import * as bills from './invoices.ts';
import { inventory, reports } from './reports.ts';
import { scanBill, supportedImages, maxPhotoBytes } from './scan.ts';

type Context = { db: Db; user: Tables['staff']; shop: Store; req: Request; id: string; body: unknown };
type Action = (ctx: Context) => unknown;
export function createApp(pool: pg.Pool) {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY_HOPS) {
    const hops = Number(process.env.TRUST_PROXY_HOPS);
    check(Number.isInteger(hops) && hops > 0, 'Invalid trusted proxy hop count');
    app.set('trust proxy', hops);
  }
  const origins = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((v) => v.trim());
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('Origin');
    if (origin) {
      if (!origins.includes(origin)) return res.status(403).json({ error: 'Origin not allowed' });
      res.vary('Origin');
      res.set({
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      });
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.get('/health', async (_req, res) => {
    await pool.query('SELECT 1 FROM store LIMIT 1');
    res.json({ ok: true, invoiceReturns: 2 });
  });
  const api = express.Router();
  app.use('/api', api);
  api.use(express.json({ limit: '3mb' }));
  api.use('/platform', platformRouter(pool));
  api.post(
    '/auth/login',
    rateLimit({ windowMs: 60000, limit: 30, standardHeaders: true, legacyHeaders: false }),
    async (req, res) => {
      res.json(await signIn(pool, req.body));
    },
  );
  api.post(
    '/purchase-bill/gemini',
    rateLimit({ windowMs: 60000, limit: 10 }),
    async (req, _res, next) => {
      await tenantTransaction(pool, false, sessionStore(req.get('Authorization')), async (db) =>
        permit(await actor(db, req.get('Authorization')), 'purchases'),
      );
      check(process.env.GEMINI_API_KEY, 'Gemini scanning disabled', 503);
      check(supportedImages.includes(req.get('Content-Type') ?? ''), 'Send a JPEG, PNG or WebP', 415);
      next();
    },
    express.raw({ type: supportedImages, limit: maxPhotoBytes }),
    async (req, res) => {
      check(req.body?.length, 'Select a photo');
      await scanBill(process.env.GEMINI_API_KEY!, req.get('Content-Type')!, req.body, (status, data) =>
        res.status(status).json(data),
      );
    },
  );
  api.post('/printer/print', rateLimit({ windowMs: 60000, limit: 60 }), async (req, res) => {
    const code = sessionStore(req.get('Authorization'));
    const receipt = await tenantTransaction(pool, false, code, async (db) => {
      const user = await actor(db, req.get('Authorization'));
      const job = printJob.parse(req.body);
      const { profile, settings } = await store(db, false);
      if ('invoiceId' in job) {
        permit(user, 'billing', 'reports');
        return { profile, settings, invoice: await one(db, 'sales', s.id.parse(job.invoiceId)) };
      }
      permit(user, 'staffSettings');
      return { profile, settings: { ...settings, thermalPaperWidth: job.testWidth } };
    });
    await sendReceipt(receipt, code);
    res.json({ ok: true });
  });
  function route(
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    permissions: Permission[],
    action: Action,
  ) {
    api[method](path, async (req, res) => {
      const write = method !== 'get';
      const result = await tenantTransaction(
        pool,
        write,
        sessionStore(req.get('Authorization')),
        async (db) => {
          // Serialize writers for this store before any balance, stock or counter reads.
          const shop = await store(db, write);
          const user = await actor(db, req.get('Authorization'));
          if (permissions.length) permit(user, ...permissions);
          const id = req.params.id ? s.id.parse(req.params.id) : '';
          const key = write && path !== '/auth/logout' ? req.get('Idempotency-Key') : undefined;
          let fingerprint = '';
          if (key) {
            s.required.max(128).parse(key);
            fingerprint = digest(JSON.stringify([method, req.path, req.body]));
            const {
              rows: [previous],
            } = await db.query('SELECT fingerprint,result FROM requests WHERE staff_id=$1 AND key=$2', [
              user.id,
              key,
            ]);
            if (previous) {
              check(previous.fingerprint === fingerprint, 'Key used with a different request', 409);
              return previous.result;
            }
          }
          const data = await action({ db, user, shop, req, id, body: req.body });
          if (write) {
            const entity = data && typeof data === 'object' && 'id' in data ? data.id : id || null;
            await db.query('INSERT INTO audit(staff_id,path,entity_id) VALUES ($1,$2,$3)', [
              user.id,
              method + ' ' + path,
              entity,
            ]);
            if (key)
              await db.query('INSERT INTO requests VALUES ($1,$2,$3,$4,now())', [
                user.id,
                key,
                fingerprint,
                JSON.stringify(data),
              ]);
          }
          return data;
        },
      );
      res.json(result);
    });
  }
  const get = (path: string, p: Permission[], fn: Action) => route('get', path, p, fn);
  const post = (path: string, p: Permission[], fn: Action) => route('post', path, p, fn);
  const put = (path: string, p: Permission[], fn: Action) => route('put', path, p, fn);
  get('/auth/me', [], ({ user }) => user);
  post('/auth/logout', [], async ({ db, req }) => {
    await db.query('DELETE FROM sessions WHERE digest=$1', [sessionKey(req.get('Authorization'))]);
    return { ok: true };
  });
  get('/printer', ['staffSettings'], ({ req }) => ({
    target: networkPrinter(sessionStore(req.get('Authorization'))),
  }));
  get('/store', [], ({ shop }) => shop.profile);
  get('/settings', [], ({ shop }) => shop.settings);
  put('/store', ['staffSettings'], async ({ db, body }) => {
    const profile = { ...s.profile.parse(body), storeId: 'store' };
    await db.query('UPDATE store SET profile=$1', [profile]);
    return profile;
  });
  put('/settings', ['staffSettings'], async ({ db, body }) => {
    const settings = s.settings.parse(body);
    await db.query('UPDATE store SET settings=$1', [settings]);
    return settings;
  });
  put('/configuration', ['staffSettings'], async ({ db, body }) => {
    const data = s.configuration.parse(body);
    const profile = { ...data.profile, storeId: 'store' };
    await db.query('UPDATE store SET profile=$1, settings=$2', [profile, data.settings]);
    return { profile, settings: data.settings };
  });
  const access: Record<Table, Permission[]> = {
    staff: ['owner'],
    medicines: [],
    batches: [],
    locations: [],
    racks: [],
    movements: ['inventoryAdjust', 'reports', 'purchases', 'expiryReturn'],
    customers: ['billing', 'reports'],
    suppliers: ['purchases', 'reports', 'expiryReturn'],
    expenses: ['reports'],
    payments: ['reports'],
    sales: ['billing', 'reports'],
    purchases: ['purchases', 'reports'],
  };
  const recent = new Set(['movements', 'payments', 'sales', 'purchases', 'expenses']);
  for (const table of Object.keys(access) as Table[]) {
    get('/' + table, access[table], async ({ db, req }) => {
      const filters: string[] = [];
      const values: unknown[] = [];
      if (table === 'medicines' && req.query.q) {
        values.push(s.required.parse(req.query.q));
        filters.push(
          "strpos(lower(concat_ws(' ',data->>'brandName',data->>'genericSalt',data->>'barcode',data->>'manufacturer',data->>'strength')),lower($1))>0",
        );
      }
      for (const field of [
        'medicineId',
        'batchId',
        'customerId',
        'supplierId',
        'invoiceId',
        'sectionCode',
        'invoiceNumber',
        'type',
        'partyId',
      ]) {
        if (req.query[field]) {
          values.push(s.required.parse(req.query[field]));
          filters.push("data->>'" + field + "'=$" + values.length);
        }
      }
      if (table === 'sales' || table === 'purchases') {
        if (req.query.isReturned !== undefined) {
          check(
            req.query.isReturned === 'true' || req.query.isReturned === 'false',
            'Use true or false',
          );
          values.push(req.query.isReturned);
          filters.push("data->>'isReturned'=$" + values.length);
        }
        const dateColumn =
          table === 'sales'
            ? "((data->>'createdAt')::timestamptz AT TIME ZONE 'Asia/Kolkata')::date"
            : "(data->>'invoiceDate')::date";
        for (const bound of ['from', 'to']) {
          if (!req.query[bound]) continue;
          values.push(s.day.parse(req.query[bound]));
          filters.push(dateColumn + (bound === 'from' ? '>=' : '<=') + '$' + values.length + '::date');
        }
      }
      const where = filters.length ? ' WHERE ' + filters.join(' AND ') : '';
      const limit = Number(req.query.limit ?? 100),
        offset = Number(req.query.offset ?? 0);
      check(
        Number.isSafeInteger(limit) &&
          limit > 0 &&
          limit <= 1000 &&
          Number.isSafeInteger(offset) &&
          offset >= 0,
        'Invalid pagination',
      );
      return list(
        db,
        table,
        where +
          (recent.has(table) ? ' ORDER BY seq DESC' : ' ORDER BY id') +
          ' LIMIT ' +
          limit +
          ' OFFSET ' +
          offset,
        values,
      );
    });
    get('/' + table + '/:id', access[table], ({ db, id }) => one(db, table, id));
  }
  const readWorkspace = async ({ db, shop, user }: Context) => {
    const data: Partial<Record<Table, unknown>> = {};
    for (const table of Object.keys(access) as Table[]) {
      const keys = access[table];
      const allowed =
        !keys.length ||
        user.role === 'owner' ||
        keys.some((key) => key !== 'owner' && user.permissions[key]);
      if (allowed) {
        data[table] = await list(db, table, recent.has(table) ? 'ORDER BY seq DESC' : 'ORDER BY id');
      } else if (table === 'movements' && user.permissions.billing) {
        data[table] = await list(
          db,
          table,
          "WHERE data->>'type' IN ('sale','saleReturn') ORDER BY seq DESC",
        );
      } else data[table] = table === 'staff' ? [user] : [];
    }
    return {
      ...data,
      storeProfile: shop.profile,
      settings: shop.settings,
      invoiceCounter: shop.invoice_counter,
      idCounter: 0,
    };
  };
  get('/snapshot', ['owner'], readWorkspace);
  get('/workspace', [], async (ctx) => ({ ...(await readWorkspace(ctx)), activeStaffId: ctx.user.id, invoiceReturns: 2 }));
  post('/staff', ['owner'], ({ db, body }) => editStaff(db, s.staff.parse(body)));
  put('/staff/:id', ['owner'], ({ db, id, body }) => editStaff(db, s.staff.parse(body), id));
  post('/medicines', ['inventoryAdjust', 'purchases'], ({ db, body }) => stock.medicine(db, body));
  put('/medicines/:id', ['inventoryAdjust'], ({ db, id, body }) => stock.medicine(db, body, id));
  put('/racks/:id', ['inventoryAdjust'], async ({ db, id, body }) => {
    await one(db, 'racks', id);
    check(s.rack.parse(body).code === id, 'Rack code mismatch');
    return stock.rack(db, body);
  });
  post('/racks', ['inventoryAdjust'], async ({ db, body }) => {
    const rack = s.rack.parse(body);
    check(!(await list(db, 'racks', 'WHERE id=$1', [rack.code])).length, 'Rack already exists', 409);
    return stock.rack(db, rack);
  });
  post('/customers', ['billing'], ({ db, body }) =>
    save(db, 'customers', {
      ...s.customer.parse(body),
      storeId: 'store',
      id: randomUUID(),
      isWalkIn: false,
      totalPurchasesPaise: 0,
      creditBalancePaise: 0,
    }),
  );
  put('/customers/:id', ['billing'], async ({ db, id, body }) => {
    const c = await one(db, 'customers', id);
    check(!c.isWalkIn, 'Walk-in is reserved');
    return save(db, 'customers', { ...c, ...s.customer.parse(body) });
  });
  post('/suppliers', ['purchases'], ({ db, body }) =>
    save(db, 'suppliers', {
      ...s.supplier.parse(body),
      storeId: 'store',
      id: randomUUID(),
      outstandingPaise: 0,
    }),
  );
  put('/suppliers/:id', ['purchases'], async ({ db, id, body }) =>
    save(db, 'suppliers', { ...(await one(db, 'suppliers', id)), ...s.supplier.parse(body) }),
  );
  post('/customers/:id/payments', ['billing'], ({ db, id, body, user }) =>
    bills.pay(db, 'customer', id, body, user.name),
  );
  post('/suppliers/:id/payments', ['purchases'], ({ db, id, body, user }) =>
    bills.pay(db, 'supplier', id, body, user.name),
  );
  post('/expenses', ['reports'], ({ db, body }) =>
    save(db, 'expenses', { ...s.expense.parse(body), storeId: 'store', id: randomUUID() }),
  );
  post('/stock/opening', ['inventoryAdjust'], ({ db, body, user }) =>
    stock.opening(db, body, user.name),
  );
  post('/stock/import', ['inventoryAdjust'], ({ db, body, user }) =>
    stock.importItems(db, body, user.name),
  );
  post('/stock/adjust', ['inventoryAdjust'], ({ db, body, user }) => stock.adjust(db, body, user.name));
  post('/stock/transfer', ['inventoryAdjust'], ({ db, body, user }) =>
    stock.transfer(db, body, user.name),
  );
  post('/batches/:id/quarantine', ['expiryReturn'], ({ db, id, body, user }) =>
    stock.restrictBatch(db, id, body, user.name),
  );
  post('/batches/:id/supplier-return', ['expiryReturn'], ({ db, id, body, user }) =>
    stock.restrictBatch(db, id, body, user.name, true),
  );
  get('/medicines/:id/eligible', [], ({ db, id }) => stock.eligible(db, id));
  post('/sales', ['billing'], ({ db, body, user, shop }) => bills.sell(db, body, user, shop));
  post('/sales/:id/return', ['billing'], ({ db, id, body, user }) =>
    bills.returnSale(db, id, body, user.name),
  );
  post('/purchases', ['purchases'], async ({ db, body, user }) => {
    const input = s.purchase.parse(body);
    if (input.draftId) {
      const result = await db.query(
        "DELETE FROM drafts WHERE id=$1 AND staff_id=$2 AND kind='purchase'",
        [input.draftId, user.id],
      );
      check(result.rowCount, 'Purchase draft no longer available', 409);
    }
    return bills.receive(db, input, user.name);
  });
  post('/purchases/:id/return', ['purchases'], ({ db, id, body, user }) =>
    bills.returnPurchase(db, id, body, user.name),
  );
  get('/inventory', [], ({ db }) => inventory(db));
  get('/expiry', [], async ({ db }) => (await inventory(db)).expiry);
  get('/reports', ['reports'], ({ db, req }) => reports(db, req.query));
  get('/dashboard', [], async ({ db, user }) => {
    if (user.role === 'owner' || user.permissions.reports) return reports(db, {});
    const { lowStock, expiry } = await inventory(db);
    return { lowStock, expiry };
  });
  get('/accounts', ['reports'], ({ db, req }) => reports(db, req.query));
  get(
    '/drafts',
    [],
    async ({ db, user }) =>
      (
        await db.query(
          "SELECT id,data,created_at FROM drafts WHERE staff_id=$1 AND ((kind='bill' AND $2) OR (kind='purchase' AND $3)) ORDER BY created_at DESC",
          [
            user.id,
            user.role === 'owner' || user.permissions.billing,
            user.role === 'owner' || user.permissions.purchases,
          ],
        )
      ).rows,
  );
  post('/drafts', [], async ({ db, user, body }) => {
    const data = s.draft.parse(body);
    permit(user, data.kind === 'purchase' ? 'purchases' : 'billing');
    const id = randomUUID();
    const result = await db.query(
      'INSERT INTO drafts(id,staff_id,kind,data) VALUES($1,$2,$3,$4) RETURNING created_at',
      [id, user.id, data.kind, data],
    );
    return { id, data, created_at: result.rows[0].created_at };
  });
  put('/drafts/:id', [], async ({ db, user, body, id }) => {
    const data = s.draft.parse(body);
    permit(user, data.kind === 'purchase' ? 'purchases' : 'billing');
    const result = await db.query(
      'UPDATE drafts SET data=$1 WHERE id=$2 AND staff_id=$3 AND kind=$4 RETURNING created_at',
      [data, id, user.id, data.kind],
    );
    check(result.rowCount, 'Draft not found', 404);
    return { id, data, created_at: result.rows[0].created_at };
  });
  route('delete', '/drafts/:id', [], async ({ db, id, user }) => {
    const result = await db.query('DELETE FROM drafts WHERE id=$1 AND staff_id=$2 RETURNING data', [
      id,
      user.id,
    ]);
    check(result.rowCount, 'Draft not found', 404);
    permit(user, result.rows[0].data.kind === 'purchase' ? 'purchases' : 'billing');
    return result.rows[0].data;
  });
  app.use((_req, res) => {
    res.status(404).json({ error: 'Unknown route' });
  });
  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof ZodError)
      return res.status(422).json({
        error: 'Invalid request',
        fields: err.issues.map((i) => ({ path: i.path, message: i.message })),
      });
    if (err instanceof Problem) return res.status(err.status).json({ error: err.message });
    if (err.code === '23505')
      return res.status(409).json({ error: 'Duplicate record', constraint: err.constraint });
    if (err.code === '55P03')
      return res.status(503).json({ error: 'Store busy. Retry with the same idempotency key.' });
    if (err.status >= 400 && err.status < 500)
      return res.status(err.status).json({ error: 'Invalid request body or size' });
    console.error('API failure', err.code ?? err.name);
    res.status(500).json({ error: 'Operation failed' });
  };
  app.use(errorHandler);
  return app;
}
