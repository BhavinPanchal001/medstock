import { today } from '../src/inventory.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { createApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';
import { setup } from '../src/auth.ts';
import { startBrowser } from './ui.ts';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import express from 'express';

if (!process.env.TEST_DATABASE_URL)
  throw Error('Set TEST_DATABASE_URL for PostgreSQL integration tests.');
const schema = 'test_' + randomUUID().replaceAll('-', '');
const admin = connect(process.env.TEST_DATABASE_URL);
const url = new URL(process.env.TEST_DATABASE_URL);
url.searchParams.set('options', '-c search_path=' + schema);
const pool = connect(url.href);
let server: Server,
  base: string,
  token = '';
const password = randomUUID();
const owner = { phone: '9000000001', password };
const routeResults = new Map<string, Set<number>>();
const browserMode = !!process.env.BROWSER_BIN;
let ui: Awaited<ReturnType<typeof startBrowser>> | undefined;
async function request(
  url: string,
  options: { headers: Record<string, string>; method: string; body?: string },
) {
  if (!ui) return fetch(url, options);
  const response = await ui.page.evaluate(
    async ({ url, options }) => {
      const r = await fetch(url, options);
      return { status: r.status, payload: await r.text() };
    },
    { url, options },
  );
  return new Response(response.payload, { status: response.status });
}
async function call(
  path: string,
  body?: unknown,
  status = 200,
  key = '',
  session = token,
  method = body === undefined ? 'GET' : 'POST',
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (session) headers.Authorization = 'Bearer ' + session;
  if (key) headers['Idempotency-Key'] = key;
  const response = await request(base + path, { headers, method, body: JSON.stringify(body) });
  const data = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(data).slice(0, 220));
  return data;
}
const med = {
  brandName: 'Demo',
  manufacturer: 'Factory',
  form: 'Tablet',
  baseUnitLabel: 'tab',
  packUnitLabel: 'strip',
  unitsPerPack: 10,
  stripsPerBox: 2,
  gstPercent: 5,
  hsnCode: '123',
  scheduleType: 'OTC',
};
const detail = {
  batchNumber: 'B1',
  expiryDate: '2099-12-31',
  mrpPaisePerPack: 1200,
  saleRatePaisePerPack: 1050,
  purchaseRatePaisePerPack: 800,
};
const sectionCode = 'A-01-01';
const reason = { reason: 'Test return' };
const item = (medicineId: string, quantity = 1) => ({ medicineId, unitType: 'strip', quantity });
const bill = (medicineId: string, quantity = 1) => ({
  items: [item(medicineId, quantity)],
  paymentMethod: 'cash',
});
async function fixture() {
  const medicine = await call('/medicines', { ...med, brandName: randomUUID() });
  const supplier = await call('/suppliers', { name: 'Supplier' });
  const customer = await call('/customers', { name: 'Customer' });
  const line = {
    ...detail,
    medicineId: medicine.id,
    paidPacks: 2,
    freePacks: 1,
    gstPercent: 5,
    sectionCode,
  };
  const purchase = {
    supplierId: supplier.id,
    invoiceDate: '2026-01-01',
    invoiceNumber: 'A1',
    lines: [line],
    terms: 'credit',
  };
  return { medicine, supplier, customer, line, purchase };
}
before(async () => {
  await admin.query('CREATE SCHEMA ' + schema);
  await migrate(pool);
  await migrate(pool);
  await setup(pool, { OWNER_PASSWORD: password, OWNER_PHONE: owner.phone });
  if (browserMode) ui = await startBrowser();
  const app = express();
  app.use((req, res, next) => {
    const path = req.path;
    res.once('finish', () => {
      if (req.method === 'OPTIONS') return;
      const parts = path.split('/');
      if (parts[3] && !['auth', 'purchase-bill', 'stock'].includes(parts[2])) parts[3] = ':id';
      const key = req.method + ' ' + parts.join('/');
      if (!routeResults.has(key)) routeResults.set(key, new Set());
      routeResults.get(key)!.add(res.statusCode);
    });
    next();
  });
  app.use(createApp(pool));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  base = 'http://127.0.0.1:' + address.port + '/api';
  token = (await call('/auth/login', owner)).token;
});
after(async () => {
  await ui?.close();
  server?.close();
  await pool.end();
  await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
  await admin.end();
  if (process.env.EVIDENCE_DIR) {
    const dir = resolve(process.env.EVIDENCE_DIR);
    await mkdir(dir, { recursive: true });
    const lines = [...routeResults]
      .map(([path, codes]) => path + ' ' + [...codes].sort().join(','))
      .sort();
    await writeFile(resolve(dir, 'api-routes.txt'), lines.join('\n') + '\n');
    console.log('Observed API method/path combinations', lines.length);
  }
});
test('purchase, free units, GST, stock, credit sale, customer payment, returns and audit trail', async () => {
  const { purchase, customer, medicine, supplier } = await fixture();
  const receipt = await call('/purchases', purchase, 200, 'receive');
  assert.equal(receipt.totalPaise, 1680);
  assert.equal(receipt.items[0].totalBaseUnits, 30);
  assert.equal((await call('/purchases', purchase, 200, 'receive')).id, receipt.id);
  await call('/purchases', { ...purchase, invoiceNumber: 'a1' }, 409);
  await call('/purchases', { ...purchase, invoiceNumber: 'a2' }, 409, 'receive');
  assert.equal((await call('/suppliers/' + supplier.id)).outstandingPaise, 1680);
  const path = '/medicines/' + medicine.id + '/eligible';
  assert.equal((await call(path))[0].location.quantityBaseUnits, 30);
  const sale = await call('/sales', {
    ...bill(medicine.id),
    customerId: customer.id,
    paymentMethod: 'credit',
  });
  assert.equal(sale.totalPaise, 1050);
  assert.equal(sale.gstPaise, 50);
  assert.equal((await call(path))[0].location.quantityBaseUnits, 20);
  assert.equal((await call('/customers/' + customer.id)).creditBalancePaise, 1050);
  await call('/customers/' + customer.id + '/payments', { amountPaise: 1051 }, 422);
  await call('/customers/' + customer.id + '/payments', { amountPaise: 500 });
  await call('/purchases/' + receipt.id + '/return', reason, 409);
  await call('/sales/' + sale.id + '/return', reason);
  await call('/sales/' + sale.id + '/return', reason, 409);
  assert.equal((await call('/customers/' + customer.id)).creditBalancePaise, -500);
  assert.equal((await call(path))[0].location.quantityBaseUnits, 20);
  await call('/stock/transfer', {
    batchId: sale.items[0].batchId,
    quantityBaseUnits: 10,
    fromSectionCode: 'C-02-01',
    toSectionCode: sectionCode,
  });
  await call('/purchases/' + receipt.id + '/return', reason);
  assert.deepEqual(await call(path), []);
  assert.equal((await call('/suppliers/' + supplier.id)).outstandingPaise, 0);
  assert.equal((await call('/movements?invoiceId=' + sale.id)).length, 2);
  assert.equal(
    (await call('/purchases?isReturned=true&from=2026-01-01&to=2026-01-01'))[0].id,
    receipt.id,
  );
  assert.equal((await call('/sales?isReturned=true&from=2000-01-01'))[0].id, sale.id);
});
test('concurrent tills cannot oversell or double-post a retry', async () => {
  const { purchase, medicine } = await fixture();
  await call('/purchases', purchase);
  const submit = async (key: string) =>
    request(base + '/sales', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: 'Bearer ' + token,
        'Idempotency-Key': key,
      },
      body: JSON.stringify(bill(medicine.id, 3)),
    });
  const results = await Promise.all([submit('till-1'), submit('till-2')]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const index = results.findIndex((r) => r.ok);
  const retry = await submit('till-' + (index + 1));
  assert.equal((await retry.json()).id, (await results[index].json()).id);
});
test('invalid line, totals and repeated cart rows roll back completely', async () => {
  const { purchase, line, medicine } = await fixture();
  await call('/purchases', { ...purchase, lines: [line, { ...line, sectionCode: 'A-09-01' }] }, 422);
  await call('/purchases', { ...purchase, reconciliation: { printedTotalPaise: 5 } }, 422);
  await call('/purchases', { ...purchase, lines: [{ ...line, printedUnitsPerInvoicedPack: 999 }] }, 422);
  assert.deepEqual(await call('/batches?medicineId=' + medicine.id), []);
  await call('/purchases', { ...purchase, terms: 'cash' });
  await call(
    '/sales',
    { paymentMethod: 'upi', items: [item(medicine.id, 2), item(medicine.id, 2)] },
    409,
  );
  await call(
    '/sales',
    { paymentMethod: 'upi', items: [{ ...item(medicine.id), unitPricePaise: 1 }] },
    422,
  );
  assert.equal((await call('/locations?medicineId=' + medicine.id))[0].quantityBaseUnits, 30);
  assert.equal((await call('/suppliers/' + purchase.supplierId)).outstandingPaise, 0);
});
test('FEFO, box/loose units, discounts, stale counts, quarantine, expired supplier return', async () => {
  const { medicine } = await fixture();
  const medicineId = medicine.id;
  const receive = (batchNumber: string, expiryDate: string) =>
    call('/stock/opening', {
      medicineId,
      batch: { ...detail, batchNumber, expiryDate },
      quantityBaseUnits: 30,
      sectionCode,
    });
  const latest = await receive('latest', '2099-01-01');
  const earlier = await receive('earlier', '2090-01-01');
  const expired = await receive('expired', '2001-01-01');
  const items = [
    { medicineId, unitType: 'pack', quantity: 1, discountPercent: 10 },
    { medicineId, unitType: 'loose', quantity: 2 },
  ];
  const sale = await call('/sales', { items, paymentMethod: 'upi', discountPaise: 100 });
  assert.equal(sale.items[0].batchId, earlier.id);
  assert.equal(sale.totalPaise, 2000);
  await call(
    '/stock/adjust',
    {
      batchId: earlier.id,
      sectionCode,
      newQuantityBaseUnits: 5,
      expectedQuantityBaseUnits: 9,
      ...reason,
    },
    409,
  );
  await call('/stock/adjust', {
    batchId: earlier.id,
    sectionCode,
    newQuantityBaseUnits: 5,
    expectedQuantityBaseUnits: 8,
    ...reason,
  });
  await call('/batches/' + earlier.id + '/quarantine', reason);
  assert.deepEqual(
    (await call('/medicines/' + medicineId + '/eligible')).map(
      (r: { batch: { id: string } }) => r.batch.id,
    ),
    [latest.id],
  );
  assert.equal((await call('/expiry'))[0].id, expired.id);
  await call('/batches/' + expired.id + '/supplier-return', reason);
  assert.deepEqual(await call('/expiry'), []);
});
test('atomic stock import, search, duplicate identities, rack boundaries and reports', async () => {
  const opening = { batch: detail, sectionCode, quantityBaseUnits: 10 };
  const entry = { medicine: med, row: 2, opening };
  await call('/stock/import', { entries: [entry, { ...entry, row: 3 }] }, 409);
  assert.deepEqual(await call('/medicines?q=demo'), []);
  await call('/stock/import', { entries: [entry] });
  const [found] = await call('/medicines?q=demo');
  await call('/medicines/' + found.id, { ...med, unitsPerPack: 11 }, 409, '', token, 'PUT');
  await call(
    '/racks/C',
    { code: 'C', name: 'C', shelves: 1, sectionsPerShelf: 1 },
    422,
    '',
    token,
    'PUT',
  );
  await call('/expenses', {
    title: 'Rent',
    category: 'Store',
    paymentMethod: 'cash',
    amountPaise: 100,
    date: '2026-01-01',
  });
  const report = await call('/reports');
  assert.equal(report.expensePaise, 100);
  assert(report.hsn.length);
  assert.equal(report.daily.length, 7);
  assert.equal((await call('/accounts?from=2030-01-01')).expensePaise, 0);
  assert((await call('/snapshot')).medicines.length > 0);
});
test('staff permissions, draft ownership, login, revocation and logout', async () => {
  await call('/sales', undefined, 401, '', '');
  const phone = '9000000002';
  const staff = {
    name: 'Cashier',
    phone,
    password,
    role: 'cashier',
    isActive: true,
    permissions: {
      billing: true,
      discounts: false,
      purchases: false,
      inventoryAdjust: false,
      expiryReturn: false,
      reports: false,
      staffSettings: false,
    },
  };
  const created = await call('/staff', staff);
  assert(!created.password);
  const cashier = (await call('/auth/login', { phone, password })).token;
  await call('/purchases', {}, 403, '', cashier);
  await call('/snapshot', undefined, 403, '', cashier);
  await call('/sales', { ...bill('x'), discountPaise: 10 }, 403, '', cashier);
  const draft = await call(
    '/drafts',
    { kind: 'bill', label: 'Counter 1', payload: bill('x') },
    200,
    '',
    cashier,
  );
  await call('/drafts/' + draft.id, undefined, 404, '', token, 'DELETE');
  assert.equal(
    (await call('/drafts/' + draft.id, undefined, 200, '', cashier, 'DELETE')).label,
    'Counter 1',
  );
  await call('/staff/' + created.id, { ...staff, isActive: false }, 200, '', token, 'PUT');
  await call('/auth/me', undefined, 401, '', cashier);
  const session = (await call('/auth/login', owner)).token;
  await call('/auth/logout', {}, 200, '', session);
  await call('/auth/me', undefined, 401, '', session);
});

test('reconciled split receipt, supplier payment and failed multi-shelf return', async () => {
  const { purchase, line, supplier } = await fixture();
  const receipt = await call('/purchases', {
    ...purchase,
    lines: [
      { ...line, discountPaise: 100 },
      { ...line, sectionCode: 'B-02-02', paidPacks: 0 },
    ],
    roundOffPaise: 25,
    reconciliation: { printedSubtotalPaise: 1500, printedGstPaise: 75, printedTotalPaise: 1600 },
  });
  const batchId = receipt.items[0].batchId;
  assert.equal(receipt.items[1].batchId, batchId);
  assert.equal((await call('/batches/' + batchId)).purchaseRatePaisePerPack, 375);
  await call('/suppliers/' + supplier.id + '/payments', { amountPaise: 200, paymentMethod: 'upi' });
  assert.equal((await call('/suppliers/' + supplier.id)).outstandingPaise, 1400);
  await call('/stock/transfer', {
    batchId,
    fromSectionCode: 'B-02-02',
    toSectionCode: 'A-01-02',
    quantityBaseUnits: 1,
  });
  await call('/purchases/' + receipt.id + '/return', reason, 409);
  assert.equal(
    (await call('/locations?batchId=' + batchId + '&sectionCode=' + sectionCode))[0].quantityBaseUnits,
    30,
  );
  assert.equal((await call('/purchases/' + receipt.id)).isReturned, false);
});
test('shop settings, manual batch selection, prefix, print invoice and protected scan', async () => {
  const { medicine, purchase } = await fixture();
  const settings = await call('/settings');
  const receipt = await call('/purchases', purchase);
  const batchId = receipt.items[0].batchId;
  await call(
    '/settings',
    { ...settings, invoicePrefix: 'MED-', autoFefoSelection: false },
    200,
    '',
    token,
    'PUT',
  );
  await call('/sales', bill(medicine.id), 422);
  const posted = await call('/sales', {
    items: [{ ...item(medicine.id), batchId, sectionCode }],
    paymentMethod: 'card',
  });
  assert.match(posted.invoiceNumber, /^MED-/);
  assert.deepEqual(await call('/sales/' + posted.id), posted);
  await call('/settings', settings, 200, '', token, 'PUT');
  await call('/purchase-bill/gemini', {}, 401, '', '');
  if (!process.env.GEMINI_API_KEY) await call('/purchase-bill/gemini', {}, 503);
});

test('catalogue, store profile, inventory reads, movement log, draft updates and contact changes', async () => {
  const { supplier, customer, medicine, purchase } = await fixture();
  const put = (path: string, body: unknown) => call(path, body, 200, '', token, 'PUT');
  await put('/store', { name: 'MedStock Test Store', phone: '9000000000' });
  assert.equal((await call('/store')).name, 'MedStock Test Store');
  await put('/customers/' + customer.id, { name: 'Updated buyer' });
  await put('/suppliers/' + supplier.id, { name: 'Updated vendor', alias: 'Vendor A' });
  await put('/medicines/' + medicine.id, { ...med, brandName: medicine.brandName, category: 'Test' });
  const rack = { code: 'Z', name: 'Zone Z', shelves: 1, sectionsPerShelf: 2 };
  await call('/racks', rack);
  await put('/racks/Z', { ...rack, shelves: 2 });
  const receipt = await call('/purchases', purchase);
  const draft = await call('/drafts', { kind: 'purchase', label: 'Morning', payload: purchase });
  await put('/drafts/' + draft.id, { ...draft.data, label: 'Evening' });
  assert.equal((await call('/drafts'))[0].data.label, 'Evening');
  await call('/drafts/' + draft.id, undefined, 200, '', token, 'DELETE');
  assert.equal(receipt.supplierName, 'Updated vendor');
  for (const name of [
    'staff',
    'suppliers',
    'customers',
    'racks',
    'medicines',
    'sales',
    'purchases',
    'batches',
    'locations',
    'movements',
    'expenses',
    'payments',
  ]) {
    const collection = await call('/' + name + '?limit=1');
    if (collection.length)
      assert.deepEqual(
        await call('/' + name + '/' + (collection[0].id ?? collection[0].code)),
        collection[0],
      );
  }
  assert((await call('/inventory')).stock.length);
  assert((await call('/dashboard')).daily.length === 7);
});

test(
  'browser sends raw image to scanner and validates simulated provider responses',
  { skip: !browserMode },
  async (t) => {
    assert(ui);
    const original = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'synthetic-test-only';
    t.after(() => {
      if (original === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = original;
    });
    const scan = { supplier: 'Demo', invoice: 'SCAN-1', date: '2026-01-01', total: '0', lines: [] };
    let code = 200;
    const provider = t.mock.method(globalThis, 'fetch', async (target: unknown, init: RequestInit) => {
      assert.equal(String(target), 'https://generativelanguage.googleapis.com/v1beta/interactions');
      assert.equal(JSON.parse(String(init.body)).input[1].mime_type, 'image/png');
      return Response.json(
        {
          status: 'completed',
          steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(scan) }] }],
        },
        { status: code },
      );
    });
    const upload = () =>
      ui!.page.evaluate(
        async ({ base, token }) => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 2;
          const png = await new Promise<Blob>((resolve) =>
            canvas.toBlob((b) => resolve(b!), 'image/png'),
          );
          const r = await fetch(base + '/purchase-bill/gemini', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token },
            body: png,
          });
          return { status: r.status, data: await r.json() };
        },
        { base, token },
      );
    assert.equal((await upload()).status, 422);
    code = 429;
    assert.equal((await upload()).status, 429);
    assert.equal(provider.mock.callCount(), 2);
  },
);

test('workspace grants, atomic profile, stale sessions, missing records and audit', async () => {
  const w = await call('/workspace');
  const staff = {
    ...w.staff[0],
    name: 'Clerk',
    isActive: true,
    phone: '9000000019',
    password,
    role: 'cashier',
    permissions: {
      ...w.staff[0].permissions,
      staffSettings: false,
      purchases: false,
      inventoryAdjust: false,
      reports: false,
      expiryReturn: false,
    },
  };
  delete staff.id;
  const created = await call('/staff', staff);
  const session = (await call('/auth/login', { phone: staff.phone, password })).token;
  const limited = await call('/workspace', undefined, 200, '', session);
  assert.deepEqual(limited.staff, [created]);
  for (const key of ['expenses', 'purchases', 'payments', 'suppliers'])
    assert.deepEqual(limited[key], []);
  await call('/configuration', {}, 403, '', session, 'PUT');
  await call('/medicines/missing', undefined, 404);
  await call('/racks', { code: 'A', name: 'Duplicate', shelves: 1, sectionsPerShelf: 1 }, 409);
  const profile = { name: 'Testing' };
  await call('/configuration', { profile, settings: {} }, 422, '', token, 'PUT');
  assert.deepEqual(await call('/store'), w.storeProfile);
  await call('/configuration', { profile, settings: w.settings }, 200, 'config', token, 'PUT');
  assert.equal((await call('/store')).name, profile.name);
  assert.equal((await pool.query("SELECT * FROM audit WHERE path='put /configuration'")).rowCount, 1);
  await pool.query("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE staff_id=$1", [
    created.id,
  ]);
  await call('/auth/me', undefined, 401, '', session);
  await call('/auth/login', { phone: staff.phone, password: randomUUID() }, 401);
});
test('purchase and draft consumption commit or roll back together', async () => {
  const { purchase } = await fixture();
  const draft = await call('/drafts', { kind: 'purchase', label: 'Receipt', payload: purchase });
  const input = { ...purchase, draftId: draft.id };
  await call('/purchases', { ...input, reconciliation: { printedTotalPaise: 0 } }, 422);
  assert.equal((await call('/drafts'))[0].id, draft.id);
  const posted = await call('/purchases', input, 200, 'post-draft');
  assert.equal((await call('/purchases', input, 200, 'post-draft')).id, posted.id);
  assert.deepEqual(await call('/drafts'), []);
  await call('/purchases', input, 409);
});
test('pharmacist grants, pagination, invalid dates, missing invoice and rejected writes leave no audit', async () => {
  const pharmacist = await call('/staff', {
    name: 'Test pharmacist',
    phone: '9000000027',
    password,
    role: 'pharmacist',
    isActive: true,
    permissions: {
      billing: false,
      discounts: false,
      purchases: true,
      reports: false,
      expiryReturn: true,
      inventoryAdjust: true,
      staffSettings: true,
    },
  });
  const session = (await call('/auth/login', { phone: pharmacist.phone, password })).token;
  assert.equal((await call('/auth/me', undefined, 200, '', session)).role, 'pharmacist');
  const before = await pool.query('SELECT count(*) FROM audit');
  for (const name of ['staff', 'sales', 'reports', 'customers', 'accounts', 'expenses', 'payments'])
    await call('/' + name, undefined, 403, '', session);
  await call('/staff/' + pharmacist.id, {}, 403, '', session, 'PUT');
  await call('/sales/missing/return', reason, 404);
  await call('/reports?from=2026-02-29', undefined, 422);
  await call('/reports?from=2026-12-31&to=2026-01-01', undefined, 422);
  await call('/medicines?offset=-1', undefined, 422);
  await call('/sales?isReturned=unknown', undefined, 422);
  assert.deepEqual((await pool.query('SELECT count(*) FROM audit')).rows, before.rows);
  const rows = await call('/medicines?limit=2', undefined, 200, '', session);
  assert.deepEqual(await call('/medicines?limit=1&offset=1'), rows.slice(1, 2));
  assert.equal((await call('/workspace', undefined, 200, '', session)).customers.length, 0);
  await call('/settings', await call('/settings'), 200, '', session, 'PUT');
  await call('/auth/logout', {}, 200, '', session);
});

test('dated cash refund, receipt cost, and partial refunds into blocked stock', async () => {
  const { medicine, purchase, line } = await fixture();
  const buy = (price: number) => call('/purchases', {
    ...purchase, invoiceNumber: 'RET-' + price, terms: 'cash',
    lines: [{ ...line, paidPacks: 1, freePacks: 0, purchaseRatePaisePerPack: price,
      saleRatePaisePerPack: 10500, mrpPaisePerPack: 12000 }],
  });
  const a = await buy(8000), b = await buy(10000);
  const batch = '/batches/' + a.items[0].batchId;
  assert.equal(a.items[0].batchId, b.items[0].batchId);
  assert.equal((await call(batch)).purchaseRatePaisePerPack, 9000);
  const day = (d: string) => call('/reports?from=' + d + '&to=' + d);
  const old = await day(purchase.invoiceDate), current = await day(today());
  await call('/purchases/' + b.id + '/return', reason);
  assert.equal((await call(batch)).purchaseRatePaisePerPack, 8000);
  assert.equal((await day(purchase.invoiceDate)).purchasesPaise, old.purchasesPaise);
  const now = await day(today());
  assert.equal(now.cashBalancePaise - current.cashBalancePaise, 10500);
  assert.equal(now.purchaseGstPaise - current.purchaseGstPaise, -500);
  const sold = await call('/sales', {items:[{medicineId:medicine.id, quantity:3, unitType:'loose'}],
    discountPaise:5, paymentMethod:'cash'});
  await call(batch + '/quarantine', reason);
  await call(batch + '/supplier-return', reason);
  const path = '/sales/' + sold.id + '/return';
  const part = (quantity: number, expectedReturns = 0) =>
    ({...reason, expectedReturns, lines:[{lineIndex:0, quantity}]});
  await call(path, part(4), 422);
  await call(path, {...part(1), lines:[...part(1).lines,...part(1).lines]}, 422);
  const first = await call(path, part(1), 200, 'one-late-unit');
  assert.equal(first.isReturned, false);
  assert.deepEqual(await call(path, part(1), 200, 'one-late-unit'), first);
  await call(path, part(1), 409);
  await call(path, reason, 409);
  await call(path, part(3,1), 422);
  const last = await call(path, part(2,1));
  assert.equal(last.isReturned, true);
  assert.equal(last.returns.length, 2);
  const [x,y] = last.returns;
  assert.equal(x.amountPaise+y.amountPaise, sold.totalPaise);
  assert.equal(x.gstPaise+y.gstPaise, sold.gstPaise);
  assert.equal(x.costPaise+y.costPaise, sold.totalCostPaise);
  await call(path, part(1,2), 409);
  assert.equal((await call(batch)).returnedToSupplier, true);
  assert.equal((await call('/locations?batchId=' + a.items[0].batchId + '&sectionCode=C-02-01'))[0].quantityBaseUnits,3);
  await call('/stock/transfer', { batchId:a.items[0].batchId, quantityBaseUnits:1,
    fromSectionCode:'C-02-01', toSectionCode:sectionCode }, 409);
  assert.deepEqual(await call('/medicines/' + medicine.id + '/eligible'), []);
  assert.equal((await day(today())).cashBalancePaise, now.cashBalancePaise);
});

test('free-only purchase return and refund of a sale issued on an earlier business day', async () => {
  const { purchase, medicine, supplier } = await fixture();
  const receipt = await call('/purchases', purchase);
  const free = await call('/purchases/' + receipt.id + '/return', {
    ...reason, lines:[{lineIndex:0,quantity:0,freePacks:1}],
  });
  assert.equal(free.returns[0].amountPaise, 0);
  assert.equal(free.returns[0].gstPaise, 0);
  assert.equal((await call('/suppliers/' + supplier.id)).outstandingPaise, receipt.totalPaise);
  const sale = await call('/sales', bill(medicine.id));
  // Simulate a previous business day only inside this test's disposable schema.
  await pool.query("UPDATE sales SET data=jsonb_set(data,'{createdAt}',to_jsonb($1::text)) WHERE id=$2",
    ['2025-12-31T19:00:00Z',sale.id]);
  const old = '/reports?from=2026-01-01&to=2026-01-01';
  const now = '/reports?from=' + today() + '&to=' + today();
  const before = await call(old), current = await call(now);
  await call('/sales/' + sale.id + '/return', reason);
  assert.equal((await call(old)).salesPaise, before.salesPaise);
  const after = await call(now);
  assert.equal(after.salesPaise - current.salesPaise,-1050);
  assert.equal(after.cashBalancePaise - current.cashBalancePaise,-1050);
  assert.equal(after.salesGstPaise - current.salesGstPaise,-50);
  assert.equal(after.profitPaise - current.profitPaise,-sale.totalPaise + sale.gstPaise + sale.totalCostPaise);
});
