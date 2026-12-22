import * as x from 'xlsx';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import express from 'express';
import { setup } from '../src/auth.ts';
import { connect, migrate, transaction } from '../src/db.ts';
import { createApp } from '../src/app.ts';
const url = new URL(process.env.TEST_DATABASE_URL);
assert(['127.0.0.1', 'localhost'].includes(url.hostname));
const schema = 'excel_' + randomUUID().replaceAll('-', '');
const admin = connect(url.href);
await admin.query('CREATE SCHEMA ' + schema);
url.searchParams.set('options', '-c search_path=' + schema);
const pool = connect(url.href);

const query = (sql) => transaction(pool, false, async (db) => (await db.query(sql)).rows);
let browser, server;
try {
  await migrate(pool);
  const phone = '9000000058',
    password = randomUUID();
  await setup(pool, { OWNER_PHONE: phone, OWNER_PASSWORD: password, OWNER_NAME: 'Fixture' });
  const app = express();
  app.use('/medstock', express.static('../dist'));
  app.get('/medstock/*path', (_req, res) => res.sendFile(resolve('../dist/index.html')));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  process.env.ALLOWED_ORIGINS = base;
  let loseNextReply = false;
  const retryKeys = [];
  app.post('/api/stock/import', (req, res, next) => {
    retryKeys.push(req.get('Idempotency-Key'));
    if (loseNextReply) {
      loseNextReply = false;
      res.json = () => res.status(502).end();
    }
    next();
  });
  app.use(createApp(pool));
  browser = await chromium.launch({ executablePath: process.env.BROWSER_BIN });
  const page = await browser.newPage({ viewport: { width: 1500, height: 980 } });
  const errors = [],
    external = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (r.url().startsWith('http') && !r.url().startsWith(base + '/')) external.push(new URL(r.url()).origin);
  });
  page.on('response', (r) => {
    const p = new URL(r.url()).pathname;
    if (p.startsWith('/api/'))
      console.log(r.request().method(), p.replace(/[a-f0-9-]{36}/g, ':id'), r.status());
  });
  const field = (name) => page.getByLabel(name, { exact: true });
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const click = (name) => btn(name).click();
  await page.goto(base + '/medstock/inventory');
  await field('Phone').fill(phone);
  await field('Password').fill(password);
  page.setDefaultTimeout(12000);
  await click('Sign in');
  await click('Import Excel');
  await page.getByText('Step-by-step setup and Excel rules').click();
  await page.getByText(/If the section is missing/).waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByText('Download starter workbook').click(),
  ]);
  const template = readFileSync(await download.path());
  assert.deepEqual(template, readFileSync('../public/medstock-item-import.xlsx'));
  const book = x.read(template),
    sheet = book.Sheets.Items;
  const header = x.utils.sheet_to_json(sheet, { header: 1 })[0];
  assert.equal(header.length, 24);
  const full = [
    'QA Alpha',
    'QA Labs',
    'Example salt',
    '25 mg',
    'Tablet',
    'New category',
    'tablet',
    'strip',
    10,
    4,
    '000001234567',
    '00300499',
    5,
    8,
    'H1',
    '000082',
    '2028-02',
    '2026-01-20',
    'A-01-01',
    20,
    145.92,
    129.53,
    111.18,
    'No',
  ];
  const mini = [
    'QA Beta',
    'QA Factory',
    null,
    null,
    'Liquid',
    null,
    'bottle',
    'bottle',
    null,
    null,
    null,
    null,
    null,
    null,
    'OTC',
  ];
  const change = (r, i, v) => r.map((a, j) => (i === j ? v : a));
  const make = (rows, h = header, name = 'Items', edit = () => {}) => {
    const w = x.utils.book_new(),
      s = x.utils.aoa_to_sheet([h, ...rows]);
    edit(s);
    x.utils.book_append_sheet(w, s, name);
    return x.write(w, { type: 'buffer', bookType: 'xlsx' });
  };
  const upload = async (buffer, name = 'trial.xlsx') => {
    await page
      .locator('input[type=file][accept=".xlsx"]')
      .setInputFiles({
        name,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer,
      });
    await page.locator('table[aria-label="Excel import preview"],p[role=alert]').first().waitFor();
  };
  const confirm = async (n) => {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/stock/import') && r.request().method() === 'POST', {
        timeout: 60000,
      }),
      click('Import ' + n + (n === 1 ? ' item' : ' items')),
    ]);
    assert.equal(res.status(), 200, (await res.text()).slice(0, 150));
    assert.equal((await res.json()).length, n);
    await page.locator('input[accept=".xlsx"]').waitFor({ state: 'detached' });
  };
  const read = async (t) => (await query('SELECT data FROM ' + t)).map((r) => r.data);
  for (const [label, file, re] of [
    ['empty', template, /at least one item/],
    ['wrong sheet', make([mini], header, 'Sheet1'), /worksheet named Items/],
    ['missing header', make([mini], header.slice(0, 6)), /required headers/],
    ['duplicate header', make([mini], [...header, header[0]]), /more than once/],
    ['duplicate cost alias', make([mini], [...header,'Purchase price per pack']), /more than once/],
    ['unknown header', make([mini], [...header, 'Extra']), /Unrecognized/],
    ['corrupt', Buffer.from('broken'), /could not be read/],
    ['oversize', Buffer.alloc(5242881), /5 MB/],
    ['wrong extension', template, /xlsx workbook/],
    ['1001 rows', make(Array(1001).fill(mini)), /1,000/],
  ]) {
    await upload(file, label === 'wrong extension' ? 'test.csv' : 'trial.xlsx');
    assert.match(await page.locator('p[role=alert]').innerText(), re);
    assert(await btn('Import items').isDisabled());
    console.log('PASS', label);
  }
  const bad = [
    [0, ''],
    [1, ''],
    [4, ''],
    [6, ''],
    [7, ''],
    [14, 'X'],
    [8, 0],
    [9, 1.5],
    [10, 1234567890123456],
    [12, 101],
    [13, -1],
    [15, ''],
    [16, '2027-02-29'],
    [17, '2030-10-01'],
    [18, 'Z-99-99'],
    [19, -1],
    [19, 0],
    [19, 0.5],
    [20, 0],
    [21, 200],
    [22, 1.111],
    [23, 'Maybe'],
    [8, 100001],
    [19, 10000001],
    [3, 'x'.repeat(251)],
  ];
  const invalid = bad.map(([i, v], j) => change(change(change(full, 0, 'QA Bad ' + j), 10, 'BAR' + j), i, v));
  await upload(
    make([mini, ...invalid, full, full], header, 'Items', (s) => {
      s.M2 = { t: 'n', v: 0.05, z: '0%' };
      s.I2 = { t: 'n', f: '2+2', v: 4 };
    }),
  );
  const rows = await page.locator('table[aria-label="Excel import preview"] tbody tr').allInnerTexts();
  assert.equal(rows.length, bad.length + 3);
  assert.match(rows[0], /Number format/);
  assert.match(rows[0], /plain value/);
  assert.match(rows.at(-1), /medicine also appears/);
  assert.match(rows.at(-1), /barcode also appears/);
  assert.deepEqual(rows.filter((r) => r.includes('Ready')).length, 1);
  assert(await btn('Import ' + rows.length + ' items').isDisabled());
  assert.equal((await read('medicines')).length, 0);
  console.log('PASS', bad.length, 'invalid fields, formula, GST formatting, duplicate item and barcode');
  x.utils.sheet_add_aoa(sheet, [full], { origin: 'A2' });
  const filled = x.write(book, { type: 'buffer', bookType: 'xlsx' });
  await upload(filled);
  await click('Cancel');
  assert.equal((await read('medicines')).length, 0);
  await click('Import Excel');
  await upload(filled);
  await page.locator('table[aria-label="Excel import preview"] summary').first().click();
  assert.match(
    await page.locator('table[aria-label="Excel import preview"]').innerText(),
    /Allow loose sales\s*No/,
  );
  await confirm(1);
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/workspace')),
    page.reload(),
  ]);
  const ws = await response.json();
  const fields =
    'brandName manufacturer genericSalt strength form category baseUnitLabel packUnitLabel unitsPerPack stripsPerBox barcode hsnCode gstPercent minStockUnits scheduleType'.split(
      ' ',
    );
  function check({ medicines: [m], batches: [b], locations: [l], movements: [mv], purchases }) {
    assert.deepEqual(
      [
        ...fields.map((k) => m[k]),
        b.batchNumber,
        b.expiryMonth,
        b.manufactureDate,
        l.sectionCode,
        l.quantityBaseUnits,
        b.mrpPaisePerPack / 100,
        b.saleRatePaisePerPack / 100,
        b.purchaseRatePaisePerPack / 100,
        m.packOnly ? 'No' : 'Yes',
      ],
      full,
    );
    assert.equal(b.expiryDate, '2028-02-29');
    assert.equal(b.gstPercent, 5);
    assert.equal(b.medicineId, m.id);
    assert.equal(l.batchId, b.id);
    assert.equal(mv.batchId, b.id);
    assert.equal(mv.type, 'opening');
    assert.equal(mv.quantityDeltaBaseUnits, 20);
    assert.equal(purchases.length, 0);
  }
  check(ws);
  const tables = ['medicines', 'batches', 'locations', 'movements', 'purchases'];
  check(Object.fromEntries(await Promise.all(tables.map(async (t) => [t, await read(t)]))));
  await field('Search medicines in stock').fill(full[10]);
  await page
    .getByText(/QA Alpha/)
    .first()
    .waitFor();
  console.log(
    'PASS all 24 fields on reload and in PostgreSQL, leap month, stock movement, no purchase, barcode search, cancel',
  );
  await click('Import Excel');
  await upload(filled);
  assert(await btn('Import 1 item').isDisabled());
  assert.match(await page.locator('table[aria-label="Excel import preview"]').innerText(), /already exists/);
  const gamma = change(change(change(change(full, 0, 'QA Gamma'), 10, '0099'), 16, '2029-05-15'), 14, 'H');
  await upload(make([mini, [], gamma.slice(0, 23)], header.slice(0, 23)));
  await confirm(2);
  const ms = await read('medicines'),
    beta = ms.find((m) => m.brandName === 'QA Beta');
  assert.equal(ms.length, 3);
  assert.equal(beta.category, 'Other');
  assert.equal(beta.gstPercent, 0);
  assert.equal(beta.unitsPerPack, 1);
  assert.equal(beta.packOnly, false);
  assert.equal(ms.find((m) => m.brandName === 'QA Gamma').packOnly, false);
  assert.equal((await read('batches')).length, 2);
  assert((await read('batches')).some((b) => b.expiryDate === '2029-05-15'));
  console.log(
    'PASS legacy 23 columns, mixed catalogue and stocked rows, defaults, blank row, duplicate re-upload',
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await click('Import Excel');
  const last = change(change(change(full, 0, 'QA Mobile'), 10, '000009'), 23, 'Yes');
  await upload(make([last.toReversed()], header.toReversed()));
  await confirm(1);
  assert.equal((await read('medicines')).find((m) => m.brandName === 'QA Mobile').packOnly, false);
  console.log('PASS narrow mobile viewport, reordered columns and Yes');
  await page.setViewportSize({ width: 1400, height: 900 });
  await click('Import Excel');
  const bulk = Array.from({ length: 1000 }, (_, j) => change(mini, 0, 'QA Bulk ' + j));
  await upload(make(bulk));
  await confirm(1000);
  const saved = new Set((await read('medicines')).map((m) => m.brandName));
  assert.equal(saved.size, 1004);
  assert(bulk.every((r) => saved.has(r[0])));
  assert.equal((await read('movements')).length, 3);
  assert.equal((await read('purchases')).length, 0);
  console.log('PASS all 1000 catalogue rows, no extra movements or purchases');
  await click('Import Excel');
  const retryRow = change(change(full, 0, 'QA Retry'), 10, '000092');
  await upload(make([retryRow]));
  loseNextReply = true;
  await click('Import 1 item');
  await page
    .getByText(/Save could not be confirmed/)
    .first()
    .waitFor();
  assert.equal((await read('movements')).length, 4);
  await confirm(1);
  assert(retryKeys.at(-1));
  assert.equal(retryKeys.at(-1), retryKeys.at(-2));
  assert.equal((await read('movements')).length, 4);
  assert.equal((await read('medicines')).length, 1005);
  console.log('PASS lost response after commit, retry saved exactly once');
  // Exercise the customer layout with a synthetic row. Never commit customer files.
  const revised = process.env.TEST_IMPORT_TEMPLATE
    ? x.read(readFileSync(process.env.TEST_IMPORT_TEMPLATE))
    : x.read(template);
  const items = revised.Sheets.Items;
  if (!process.env.TEST_IMPORT_TEMPLATE) items.W1.v = 'Purchase price per pack';
  const labels = x.utils.sheet_to_json(items,{header:1})[0];
  assert(labels.includes('Purchase price per pack'));
  const imported = [...full];
  imported[0] = 'QA Deferred Shelf';
  imported[10] = '007733';
  imported[18] = null;
  const values = labels.map(label => imported[header.indexOf(label==='Purchase price per pack'?'Cost per pack':label)]);
  x.utils.sheet_add_aoa(items,[values],{origin:'A2'});
  await click('Import Excel');
  await upload(x.write(revised,{type:'buffer',bookType:'xlsx'}));
  await page.locator('table[aria-label="Excel import preview"]').getByText(/UNASSIGNED/).waitFor();
  await confirm(1);
  await page.reload();
  await page.getByPlaceholder('Name, strength or barcode').fill('QA Deferred Shelf');
  await page.getByRole('link',{name:/QA Deferred Shelf/}).click();
  await page.getByText('Move to shelf',{exact:true}).first().click();
  const med = (await read('medicines')).find(m=>m.brandName===imported[0]);
  const batch = (await read('batches')).find(b=>b.medicineId===med.id);
  assert.equal(batch.purchaseRatePaisePerPack,11118);
  const balance = async () => (await read('locations')).filter(l=>l.batchId===batch.id && l.quantityBaseUnits>0)
    .map(l=>[l.sectionCode,l.quantityBaseUnits]);
  assert.deepEqual(await balance(),[['UNASSIGNED',20]]);
  await click('Move');
  const [transfer]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/api/stock/transfer') && r.request().method()==='POST'),
    click('Confirm Move'),
  ]);
  assert.equal(transfer.status(),200);
  await page.reload();
  assert.deepEqual(await balance(),[['A-01-01',20]]);
  console.log('PASS purchase price, blank shelf, 20 tablets assigned after import with balance preserved');
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
} finally {
  await browser?.close();
  server?.close();
  await pool.end();
  await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
  await admin.end();
}
