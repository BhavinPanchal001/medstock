import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { createApp } from '../src/app.ts';
import { connect, migrate } from '../src/db.ts';
import { setup } from '../src/auth.ts';
import { once } from 'node:events';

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
  const response = await fetch(base + path, { headers, method, body: JSON.stringify(body) });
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
  server = createApp(pool).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  base = 'http://127.0.0.1:' + address.port + '/api';
  token = (await call('/auth/login', owner)).token;
});
after(async () => {
  server?.close();
  await pool.end();
  await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
  await admin.end();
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
    fetch(base + '/sales', {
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
  await call('/racks', { code: 'C', name: 'C', shelves: 1, sectionsPerShelf: 1 }, 422);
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
