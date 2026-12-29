import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, firefox, webkit } from 'playwright-core';
import express from 'express';
import { createApp } from '../src/app.ts';
import { connect, migrate, transaction } from '../src/db.ts';
import { setup, editStaff } from '../src/auth.ts';
import * as xlsx from 'xlsx';

test(
  'production React controls → Express → isolated PostgreSQL',
  { skip: !process.env.BROWSER_BIN },
  async (t) => {
    const schema = 'e2e_' + randomUUID().replaceAll('-', '');
    const url = new URL(process.env.TEST_DATABASE_URL);
    const admin = connect(url.href);
    await admin.query('CREATE SCHEMA ' + schema);
    url.searchParams.set('options', '-c search_path=' + schema);
    const pool = connect(url.href);
    let browser, web, page, apiServer;
    const out = resolve(process.env.EVIDENCE_DIR || '../evidence');
    await mkdir(out, { recursive: true });
    const trace = [],
      errors = [];
    t.after(async () => {
      await writeFile(resolve(out, 'network.json'), JSON.stringify({ trace, errors }, null, 2));
      await browser?.close();
      web?.close();
      apiServer?.close();
      await pool.end();
      await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
      await admin.end();
    });
    await migrate(pool);
    delete process.env.GEMINI_API_KEY;
    const password = randomUUID(),
      phone = '9000000030';
    await setup(pool, { OWNER_PHONE: phone, OWNER_PASSWORD: password, OWNER_NAME: 'Test Owner' });
    const clerk = await transaction(pool, true, (db) =>
      editStaff(db, {
        name: 'Test Clerk',
        phone: '9000000031',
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
      }),
    );
    const read = async (sql, args = []) =>
      transaction(pool, false, async (db) => (await db.query(sql, args)).rows);
    const one = async (sql, args) => (await read(sql, args))[0];
    const record = async (table, id) =>
      (await one('SELECT data FROM ' + table + ' WHERE id=$1', [id]))?.data;
    const qty = async (id, shelf = 'A-01-01') =>
      Number(
        (await one('SELECT quantity FROM locations WHERE batch_id=$1 AND section=$2', [id, shelf]))
          ?.quantity ?? 0,
      );
    const app = express(),
      root = resolve(process.env.UI_DIST || '../dist');
    app.use('/medstock', express.static(root));
    app.get('/medstock/*path', (_req, res) => res.sendFile(resolve(root, 'index.html')));
    web = app.listen(0, '127.0.0.1');
    await once(web, 'listening');
    const origin = 'http://127.0.0.1:' + web.address().port;
    process.env.ALLOWED_ORIGINS = origin;
    // With a separate Vite build, exercise the same cross-origin boundary as static hosting.
    const port = Number(process.env.TEST_API_PORT || 0);
    const backend = port ? express() : app;
    let legacyResponse = false;
    let lostKey,
      dropExpense = false,
      delayRead = false,
      dropHold = false,
      firstHoldKey;
    backend.use((req, res, next) => {
      if (legacyResponse && req.method === 'GET' && req.path === '/api/workspace') {
        const json = res.json.bind(res);
        res.json = data => { delete data.invoiceReturns; return json(data); };
      }
      if (legacyResponse && req.method === 'POST' && req.path.endsWith('/return')) {
        res.once('finish', () => assert.deepEqual(req.body, {reason:'Test reversal'}));
      }
      if (delayRead && req.method === 'GET' && req.path === '/api/workspace') {
        delayRead = false;
        setTimeout(next, 800);
        return;
      }
      if (dropHold && req.path === '/api/drafts' && req.method === 'POST') {
        dropHold = false;
        firstHoldKey = req.get('Idempotency-Key');
        res.json = () => {
          res.status(502).end();
          return res;
        };
      }
      if (dropExpense && req.path === '/api/expenses' && req.method === 'POST') {
        dropExpense = false;
        lostKey = req.get('Idempotency-Key');
        // The API only calls res.json after COMMIT. Simulate a gateway losing the upstream response.
        res.json = () => {
          if (port) res.status(502).end();
          else {
            res.set('Content-Length', '120');
            res.write('{');
            setTimeout(() => res.destroy(), 75);
          }
          return res;
        };
      }
      next();
    });
    backend.use(createApp(pool));
    if (port) {
      apiServer = backend.listen(port, '127.0.0.1');
      await once(apiServer, 'listening');
      console.log('Testing separate frontend and API origins');
    }
    const engine = process.env.ENGINE || 'chromium';
    browser = await { chromium, firefox, webkit }[engine].launch(
      engine === 'chromium' ? { executablePath: process.env.BROWSER_BIN } : {},
    );
    console.log('Browser', browser.version());
    const snap = async (name) =>
      page.screenshot({ path: resolve(out, name + '.png'), animations: 'disabled' });
    const btn = (name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
    const click = (name) => btn(name).click();
    const field = (name) => page.getByLabel(name, { exact: typeof name === 'string' }).first();
    const fill = (name, value) => field(name).fill(value);
    const choose = async (label, option) => {
      await field(label).click();
      await page.getByRole('option', { name: option }).first().click();
    };
    const visible = async (text) => page.getByText(text, { exact: false }).first().waitFor();
    const ready = async () =>
      page.waitForFunction(() => {
        const s = document.querySelector('main')?.innerText.trim();
        return s && !s.includes('Loading module');
      });
    const observe = async (path, act, method = 'POST', status = 200) => {
      const refresh =
        status === 200 && method !== 'GET' && !/^\/(drafts|auth|purchase-bill)/.test(path)
          ? page.waitForResponse((r) => r.url().endsWith('/api/workspace')).then((r) => r.finished())
          : null;
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) => new URL(r.url()).pathname === '/api' + path && r.request().method() === method,
        ),
        act(),
      ]);
      assert.equal(response.status(), status, path + ' status ' + response.status());
      const data = await response.json();
      if (method !== 'GET' && !path.startsWith('/auth') && path !== '/purchase-bill/gemini') {
        assert(response.request().headers()['idempotency-key']);
        const body = response.request().postDataJSON();
        if (method !== 'DELETE') assert(body && !body.actorName && !body.totalPaise);
        if (path === '/sales') assert(!('unitPricePaise' in body.items[0]));
      }
      if (refresh) await refresh;
      return data;
    };
    const visit = async (route) => {
      const w = await observe('/workspace', () => page.goto(origin + '/medstock/' + route), 'GET');
      await ready();
      const text = await page.locator('main').innerText();
      assert(!/not found|unexpected error|Loading module/i.test(text), route + ' failed');
      assert.deepEqual(w.storeProfile, (await one('SELECT profile FROM store')).profile);
      if (w.staff.some((s) => s.role === 'owner')) {
        for (const key of [
          'medicines',
          'batches',
          'sales',
          'purchases',
          'customers',
          'suppliers',
          'movements',
          'locations',
          'racks',
          'expenses',
          'staff',
          'payments',
        ]) {
          const records = (await read('SELECT data FROM ' + key + ' ORDER BY id')).map((r) => r.data);
          const sorted = [...w[key]].sort((a, b) => ((a.id ?? a.code) > (b.id ?? b.code) ? 1 : -1));
          assert.deepEqual(sorted, records, route + ' ' + key);
        }
      }
      return w;
    };
    async function login(number = phone, width = 1500) {
      page = await browser.newPage({
        viewport: { width, height: width < 600 ? 844 : 980 },
        timezoneId: 'America/Los_Angeles',
      });
      page.setDefaultTimeout(8500);
      page.on('pageerror', (e) => errors.push(new URL(page.url()).pathname + ' ' + e.message));
      page.on('requestfailed', (r) =>
        trace.push([
          r.method(),
          new URL(r.url()).pathname.replace(/[a-f0-9-]{36}/g, ':id'),
          r.failure()?.errorText,
        ]),
      );
      page.on('console', (m) => {
        if (m.type() === 'error' && !/Failed to load resource/.test(m.text()))
          errors.push(new URL(page.url()).pathname + ' ' + m.text().slice(0, 120));
      });
      page.on('response', (r) => {
        const path = new URL(r.url()).pathname;
        if (path.startsWith('/api/'))
          trace.push([r.request().method(), path.replace(/[a-f0-9-]{36}/g, ':id'), r.status()]);
      });
      await page.goto(origin + '/medstock/');
      await fill('Phone', number);
      if (trace.length === 0) {
        await fill('Password', randomUUID());
        await observe('/auth/login', () => click('Sign in'), 'POST', 401);
        assert.equal((await read('SELECT * FROM sessions')).length, 0);
        assert(await field('Password').isVisible());
      }
      await fill('Password', password);
      await observe('/auth/login', () => click('Sign in'));
      await ready();
    }
    try {
      await login();
      for (const name of ['Customers', 'Accounts & Expenses', 'Reports & Analytics', 'Staff & Permissions']) {
        await page.getByRole('link', { name, exact: true }).waitFor({ state: 'visible' });
      }
      await visit('inventory');
      await visible('No matching medicines');
      await click('Import Excel');
      const book = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(
        book,
        xlsx.utils.json_to_sheet([
          {
            'Medicine name': 'Trial Tabs',
            Manufacturer: 'Synthetic',
            Form: 'Tablet',
            'Stock unit': 'tablet',
            'Pack label': 'strip',
            'Units per pack': 10,
            'Packs per box': 2,
            'Prescription category': 'OTC',
            'GST %': 5,
            HSN: '123',
          },
        ]),
        'Items',
      );
      await page.locator('input[type=file]').setInputFiles({
        name: 'stock.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: xlsx.write(book, { type: 'buffer', bookType: 'xlsx' }),
      });
      const [entry] = await observe('/stock/import', () => click('Import 1 item'));
      const mid = entry.medicineId;
      assert.equal((await record('medicines', mid)).unitsPerPack, 10);
      console.log('PASS empty inventory and spreadsheet');
      await visit('purchases?new=1');
      await click('Add supplier');
      await fill('Supplier name', 'Trial Supplier');
      await fill('Address', 'Synthetic');
      await fill('Drug licence number', 'TEST');
      const supplier = await observe('/suppliers', () => click('Save Supplier'));
      await fill('Supplier alias', 'T1');
      await observe('/suppliers/' + supplier.id, () => field('Supplier alias').press('Tab'), 'PUT');
      assert.equal((await record('suppliers', supplier.id)).alias, 'T1');
      const line = async (batch, expiry) => {
        await click('Add medicine line');
        await choose('Medicine', /Trial Tabs/);
        await fill('Batch number', batch);
        await fill('Expiry date', expiry);
        await fill('Purchase rate (₹ per billed unit)', '8');
        await fill('Printed MRP (₹ per pack)', '12');
        await fill('Selling price (₹ per pack)', '10.5');
        await fill('Invoice GST (%)', '5');
        await choose('Rack section 1', /A-01-01/);
        await fill('Paid quantity', '2');
        await fill('Free quantity', '1');
        await click('Save line');
      };
      await fill('Supplier invoice number', 'TRIAL-001');
      await choose('Purchase payment', 'Credit');
      await fill('Due date', '2099-04-30');
      await line('LOT1', '2099-01-31');
      await click('Save draft');
      await visible('Resume draft');
      assert.equal((await one('SELECT data FROM drafts')).data.payload.lines[0].batchNumber, 'LOT1');
      await visit('purchases');
      assert.equal(await field('Supplier invoice number').inputValue(), 'TRIAL-001');
      const receipt = await observe('/purchases', () => click('Confirm receipt'));
      const bid = receipt.items[0].batchId;
      assert.equal(receipt.totalPaise, 1680);
      assert.equal(receipt.gstPaise, 80);
      assert.deepEqual(await record('purchases', receipt.id), receipt);
      assert.equal(await qty(bid), 30);
      assert.equal((await record('suppliers', supplier.id)).outstandingPaise, 1680);
      assert.equal((await read('SELECT id FROM drafts')).length, 0);
      await page.waitForURL('**/purchases/' + receipt.id);
      await page.getByRole('link', { name: 'Back to purchases', exact: true }).waitFor();
      await visible('TRIAL-001');
      await snap('purchase');
      console.log('PASS receipt 30 units 1680 paise, supplier alias, purchase draft reload');
      await visit('billing');
      await page.keyboard.press('F2');
      assert.equal(await page.evaluate(() => document.activeElement.tagName), 'INPUT');
      await click('Add Trial Tabs');
      await click(/^credit$/i);
      assert(await btn('Save bill').isDisabled());
      await page.getByTitle('Add New Customer').first().click();
      await fill('Customer Name *', 'Trial Buyer');
      const buyer = await observe('/customers', () => click('Save & Select'));
      assert.equal((await record('customers', buyer.id)).name, 'Trial Buyer');
      dropHold = true;
      await page.getByTitle('Hold Cart').first().click();
      await visible('Save could not be confirmed');
      assert(firstHoldKey);
      assert.equal((await read('SELECT id FROM drafts')).length, 1);
      const [held, retry] = await Promise.all([
        observe('/drafts', () => page.getByTitle('Hold Cart').first().click()),
        page.waitForRequest((r) => r.url().endsWith('/api/drafts') && r.method() === 'POST'),
      ]);
      assert.equal(retry.headers()['idempotency-key'], firstHoldKey);
      assert.equal((await read('SELECT id FROM drafts')).length, 1);
      assert.equal(
        (await one('SELECT created_at FROM drafts')).created_at.toISOString(),
        held.created_at,
      );
      console.log('PASS lost hold reply, stable key, one draft and matching server timestamp');
      assert.equal((await record('drafts', held.id)).payload.customer.id, buyer.id);
      await visit('billing');
      await click('Held (1)');
      await observe('/drafts/' + held.id, () => click('Resume'), 'DELETE');
      assert.equal(await record('drafts', held.id), undefined);
      await visible('₹10.50');
      await page.evaluate(() => {
        window.print = () => {
          window.printed = document.querySelector('#counter-receipt')?.innerText;
        };
      });
      const sale = await observe('/sales', () => click('Save & print'));
      assert.deepEqual(await record('sales', sale.id), sale);
      assert.equal(sale.totalPaise, 1050);
      assert.equal(sale.gstPaise, 50);
      assert.equal((await record('customers', buyer.id)).creditBalancePaise, 1050);
      assert.equal(await qty(bid), 20);
      await page.waitForFunction(() => window.printed?.includes('10.50'));
      await visible(sale.invoiceNumber);
      await snap('receipt');
      console.log('PASS hold/resume, POS credit 1050 GST 50, print DOM, 20 remain');
      await page.close();
      await login();
      await visit('sales/' + sale.id);
      await visible(sale.invoiceNumber);
      await visible('₹10.50');
      await visit('customers');
      const paid = await observe('/customers/' + buyer.id + '/payments', () => click('Settle Credit'));
      assert.equal((await record('payments', paid.id)).amountPaise, 1050);
      assert.equal((await record('customers', buyer.id)).creditBalancePaise, 0);
      async function reverse(kind, id, status = 200) {
        await visit(kind + '/returns?invoice=' + id);
        await fill('Return reason', '   ');
        assert(await btn('Review return').isDisabled());
        await fill('Return reason', 'x'.repeat(251));
        await visible('Return reason must be 250 characters or fewer.');
        assert(await btn('Review return').isDisabled());
        await fill('Return reason', 'x'.repeat(250));
        await click('Review return');
        await btn('Confirm return').waitFor();
        await fill(kind === 'sales' ? 'Invoice number or customer' : 'Invoice number or supplier', 'missing-' + randomUUID());
        await btn('Confirm return').waitFor({ state: 'detached' });
        assert.equal(new URL(page.url()).searchParams.has('invoice'), false);
        await visit(kind + '/returns?invoice=' + id);
        await fill('Return reason', 'Test reversal');
        await click('Review return');
        await observe('/' + kind + '/' + id + '/return', () => click('Confirm return'), 'POST', status);
        assert.equal((await record(kind, id)).isReturned, status === 200);
      }
      legacyResponse = true;
      await visit('purchases/returns?invoice=' + receipt.id);
      await visible('This server supports whole invoices only');
      assert.equal(await btn('Clear quantities').count(),0);
      await reverse('purchases', receipt.id, 409);
      legacyResponse = false;
      console.log('PASS legacy full-invoice request and quantity controls hidden');
      await reverse('purchases', receipt.id, 409);
      await page.setViewportSize({width:390,height:844});
      await visit('sales/returns?invoice=' + sale.id);
      await click('Clear quantities');
      await fill('Return reason', 'Check quantity');
      assert(await btn('Review return').isDisabled());
      await fill(/Line 1 · base units/, '11');
      assert(await btn('Review return').isDisabled());
      await fill(/Line 1 · base units/, '4');
      await fill('Return reason', 'Split sale refund');
      await click('Review return');
      const partSale = await observe('/sales/' + sale.id + '/return', () => click('Confirm return'));
      assert.equal(partSale.returns[0].amountPaise, 420);
      assert.equal(partSale.returns[0].gstPaise, 20);
      assert.equal(await qty(bid, 'C-02-01'), 4);
      assert.equal((await record('customers', buyer.id)).creditBalancePaise, -420);
      await reverse('sales', sale.id);
      await page.setViewportSize({width:1500,height:980});
      assert.equal(await qty(bid, 'C-02-01'), 10);
      assert.equal((await record('customers', buyer.id)).creditBalancePaise, -1050);
      await visit('customers');
      await visible('Store credit: ₹10.50');
      assert.equal(await btn('Settle Credit').count(), 0);
      await visit('suppliers');
      await click('Record Payment');
      await fill('Amount (₹)', '16.80');
      const payment = await observe('/suppliers/' + supplier.id + '/payments', () =>
        click('Confirm Payment'),
      );
      assert.equal((await record('payments', payment.id)).amountPaise, 1680);
      assert.equal((await record('suppliers', supplier.id)).outstandingPaise, 0);
      console.log('PASS fresh login, settlements, blocked reversal, return to review, credit -1050');
      await visit('sales');
      await fill('Search sales', 'Missing');
      await visible('No matching sales');
      await fill('Search sales', sale.invoiceNumber);
      await choose('Payment filter', 'RETURNED');
      await visible(sale.invoiceNumber);
      await visit('finder');
      await page.getByPlaceholder('Search brand, salt, or barcode...').fill('Trial');
      await visible('20 tablets sellable');
      await click('Add to Picking List');
      await click('Picking List (1)');
      await visible('Bill Picking List');
      await click('Done');
      await click('QR Label Preview');
      await visible('Mock Rack QR Label Preview');
      await click('Close dialog');
      await page
        .locator('div')
        .filter({
          has: page
            .locator('span')
            .getByText('C-02-01', { exact: true })
            .or(page.locator('span').filter({ hasText: /^C-02-01$/ })),
        })
        .filter({ has: page.getByRole('button', { name: 'Move Rack' }) })
        .last()
        .getByRole('button', { name: 'Move Rack' })
        .click();
      await choose('Destination Section', 'A-01-01');
      await observe('/stock/transfer', () => click('Confirm Transfer'));
      assert.equal(await qty(bid), 30);
      assert.equal(await qty(bid, 'C-02-01'), 0);
      await visit('purchases/returns?invoice=' + receipt.id);
      await fill(/Line 1 · paid packs/, '1');
      await fill(/Line 1 · free packs/, '0');
      await fill('Return reason', 'First paid pack');
      await click('Review return');
      const partReceipt = await observe('/purchases/' + receipt.id + '/return', () => click('Confirm return'));
      assert.equal(partReceipt.returns[0].amountPaise, 840);
      assert.equal(await qty(bid), 20);
      assert.equal((await record('suppliers', supplier.id)).outstandingPaise, -840);
      console.log('PASS split sale, GST, review units, partial purchase and credit balances');
      await reverse('purchases', receipt.id);
      assert.equal(await qty(bid), 0);
      assert.equal((await record('suppliers', supplier.id)).outstandingPaise, -1680);
      console.log(
        'PASS sales filters, finder review exclusion, picking, label preview, release and purchase reversal',
      );
      await visit('inventory/' + mid);
      await click('Add opening stock');
      await choose('Batch', 'LOT1');
      await choose('Shelf section', /A-01-01/);
      await fill('Quantity in tablet(s)', '11');
      await observe('/stock/opening', () => click('Save opening stock'));
      assert.equal(await qty(bid), 11);
      await visible('Opening stock recorded.');
      await page
        .locator('li.flex.flex-wrap.justify-between')
        .filter({ hasText: 'A-01-01' })
        .filter({ has: page.getByRole('button', { name: 'Adjust count' }) })
        .last()
        .getByRole('button', { name: 'Adjust count' })
        .click();
      await fill('New quantity', '12');
      await fill('Reason', 'Counted');
      await observe('/stock/adjust', () => click('Save adjustment'));
      assert.equal(await qty(bid), 12);
      await visit('racks');
      await click('Move');
      await choose('Destination Section', 'B-01-01');
      await fill('Units to Move', '2');
      await observe('/stock/transfer', () => click('Confirm Move'));
      assert.equal(await qty(bid), 10);
      assert.equal(await qty(bid, 'B-01-01'), 2);
      await click('Create rack');
      await fill('Rack code', 'Z');
      await fill('Rack name', 'Trial zone');
      await observe('/racks', () => click('Save Rack'));
      assert.equal((await record('racks', 'Z')).shelves, 3);
      await click('Edit rack details');
      await choose('Rack', /Rack Z/);
      await fill('Rack Name', 'Zone Z');
      await observe('/racks/Z', () => click('Save Rack'), 'PUT');
      assert.equal((await record('racks', 'Z')).name, 'Zone Z');
      console.log('PASS opening stock, adjust, rack transfer and rack create/edit');
      await visit('purchases?new=1');
      await field('Name, GSTIN or alias').click();
      await field('Name, GSTIN or alias').press('Enter');
      await fill('Supplier invoice number', 'TRIAL-002');
      await line('AGING', new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));
      const aged = await observe('/purchases', () => click('Confirm receipt'));
      const agedId = aged.items[0].batchId;
      await page.waitForURL('**/purchases/' + aged.id);
      await page.getByRole('link', { name: 'Back to purchases', exact: true }).waitFor();
      await page.getByRole('heading', { name: 'TRIAL-002', exact: true }).waitFor();
      assert.equal(await qty(agedId), 30);
      assert.equal(aged.terms, 'cash');
      await visit('expiry');
      await visible('AGING');
      await observe('/batches/' + agedId + '/quarantine', () => click('Quarantine'));
      assert.equal((await record('batches', agedId)).isQuarantined, true);
      await click('Return to Supplier');
      await observe('/batches/' + agedId + '/supplier-return', () => click('Confirm Return'));
      assert.equal(await qty(agedId), 0);
      assert.equal((await record('batches', agedId)).returnedToSupplier, true);
      console.log('PASS cash receiving, expiry quarantine and supplier return');
      await visit('medicines');
      await page.getByTitle('Edit Medicine').first().click();
      await fill('Low stock level', '15');
      await observe('/medicines/' + mid, () => click('Save Medicine'), 'PUT');
      assert.equal((await record('medicines', mid)).minStockUnits, 15);
      await click('Add Medicine');
      await fill('Medicine name', 'Sample B');
      await fill('Manufacturer', 'Synthetic');
      await fill('Form', 'Tablet');
      await click('Select category');
      await page.getByRole('option', { name: 'OTC' }).click();
      const second = await observe('/medicines', () => click('Save Medicine'));
      assert.equal((await record('medicines', second.id)).brandName, 'Sample B');
      await visit('inventory/' + second.id);
      await click('Add opening stock');
      await fill('Batch number', 'S2');
      await fill('Expiry date', '2099-02-28');
      await fill(/^MRP/, '15');
      await fill(/^Selling price/, '12');
      await fill(/^Cost/, '7');
      await choose('Shelf section', /B-01-01/);
      await fill('Quantity in tablet(s)', '5');
      const opening = await observe('/stock/opening', () => click('Save opening stock'));
      assert.equal(await qty(opening.id, 'B-01-01'), 5);
      await visit('customers');
      await click('Add Customer');
      await fill('Customer Name *', 'Buyer Two');
      const customer = await observe('/customers', () => click('Save'));
      assert.equal((await record('customers', customer.id)).name, 'Buyer Two');
      console.log('PASS medicine create/update, new batch and customer directory');
      await visit('accounts');
      await click('Add Expense');
      await fill('Expense Title *', 'Fixture');
      await fill('Amount (₹) *', '12.34');
      dropExpense = true;
      await click('Save');
      await visible('Save could not be confirmed');
      assert(lostKey);
      assert.equal((await read('SELECT id FROM expenses')).length, 1);
      assert(await btn('Save').isVisible());
      const [request] = await Promise.all([page.waitForRequest('**/api/expenses'), click('Save')]);
      assert.equal(request.headers()['idempotency-key'], lostKey);
      await visible('Expense recorded.');
      const expenses = await read('SELECT data FROM expenses');
      assert.equal(expenses.length, 1);
      assert.equal(expenses[0].data.amountPaise, 1234);
      await visible('-₹35.44');
      console.log('PASS ambiguous committed expense retried once, cash register -3544 paise');
      await visit('settings');
      await fill('Store Name', 'Trial Store');
      await fill('Invoice Number Prefix', 'TEST-');
      await observe('/configuration', () => click('Save Store Profile'), 'PUT');
      await visible('Store profile & settings saved.');
      await observe('/settings', () => field(/Show GST Breakup/).click(), 'PUT');
      await visit('settings');
      assert.equal(await field('Store Name').inputValue(), 'Trial Store');
      const config = await one('SELECT settings,profile FROM store');
      assert.equal(config.settings.invoicePrefix, 'TEST-');
      assert.equal(config.settings.printGstBreakup, false);
      assert.equal(config.profile.name, 'Trial Store');
      const before = await read('SELECT id FROM audit');
      await click('Reset Demo Dataset');
      assert.deepEqual(await read('SELECT id FROM audit'), before);
      await click('Dark mode');
      assert(await page.locator('html.dark').count());
      await click('Light mode');
      assert.equal(await page.locator('html.dark').count(), 0);
      await field(/58mm/).check();
      await page.evaluate(() => {
        window.print = () => {
          const paper = document.querySelector('#counter-receipt');
          window.testReceipt = [paper.dataset.width, paper.textContent];
        };
      });
      await click('Test print');
      const [width, text] = await page.evaluate(() => window.testReceipt);
      assert.equal(width, '58mm');
      assert(text.includes('TEST PRINT - NOT A SALE') && !text.includes('GST included'));
      assert(text.split('\n').every((line) => line.length <= 32));
      assert.equal(await page.locator('#counter-receipt').count(), 0);
      await click('Backup Data (Demo)');
      await visible('Backups are managed');
      assert.deepEqual(await read('SELECT id FROM audit'), before);
      await observe('/settings', () => click('Save paper width'), 'PUT');
      await visit('settings');
      assert(await field(/58mm/).isChecked());
      const ownerTab = page;
      await login(clerk.phone);
      await page.getByRole('link', { name: 'Customers', exact: true }).waitFor({ state: 'visible' });
      for (const name of ['Accounts & Expenses', 'Reports & Analytics', 'Staff & Permissions']) {
        assert.equal(await page.getByRole('link', { name, exact: true }).count(), 0);
      }
      const previousClerk = page;
      page = ownerTab;
      await visit('staff');
      await observe(
        '/staff/' + clerk.id,
        () => page.getByRole('button', { name: 'Apply Discounts', exact: true }).click(),
        'PUT',
      );
      assert((await record('staff', clerk.id)).permissions.discounts);
      page = previousClerk;
      // The first 401 clears the session while the other startup request may still be in flight.
      const [denied] = await Promise.all([
        page.waitForResponse(
          (r) => new URL(r.url()).pathname === '/api/workspace' && r.request().method() === 'GET',
        ),
        page.reload(),
      ]);
      assert.equal(denied.status(), 401);
      assert.equal(
        (await read('SELECT staff_id FROM sessions WHERE staff_id=$1', [clerk.id])).length,
        0,
      );
      await field('Password').waitFor();
      assert.equal(await page.locator('main').count(), 0);
      await page.close();
      page = ownerTab;
      console.log('PASS theme, demo utilities and revoked clerk returned to sign-in');
      console.log('PASS configuration, GST, demo reset isolation, staff grant');
      await visit('billing');
      await click('Add Trial Tabs');
      const firstTill = page;
      await login();
      await visit('billing');
      await click('Add Trial Tabs');
      const sale2 = await observe('/sales', () => page.keyboard.press('F8'));
      assert.equal(sale2.invoiceNumber, 'TEST-0002');
      assert.equal(await qty(bid), 0);
      await page.close();
      page = firstTill;
      await observe('/sales', () => click('Save bill'), 'POST', 409);
      await visible('No eligible shelf');
      assert.equal((await read('SELECT id FROM sales')).length, 2);
      await visit('reports');
      await visible('₹10.50');
      const report = await observe('/reports', () => choose('Date range', 'Today'), 'GET');
      assert.equal(report.salesPaise, 1050);
      assert.equal(report.salesGstPaise, 50);
      assert.equal(report.salesCount, 2);
      assert.equal(report.salesReturnsPaise, 1050);
      assert.equal(report.purchaseReturnsPaise, 1680);
      assert.equal(report.purchasesPaise, 1680);
      await click('GST / HSN Summary');
      await visible('HSN 123 (5% GST)');
      await visible('₹0.50');
      await click('Fast / Slow Moving');
      await visible('10 units sold');
      for (const name of ['Purchases', 'Expiry Risk', 'Low Stock', 'Stock Valuation', 'Sales & Profit'])
        await click(name);
      const [download] = await Promise.all([page.waitForEvent('download'), click('Export')]);
      assert.equal(download.suggestedFilename(), 'MedStock-report.xlsx');
      assert.equal(await download.failure(), null);
      await snap('report');
      console.log('PASS competing UI tills 200/409, F8, reports, dated HSN and export');
      const routes = [
        '',
        'billing',
        'finder',
        'medicines',
        'inventory',
        'inventory/' + mid,
        'racks',
        'purchases',
        'purchases/returns',
        'purchases/' + receipt.id,
        'expiry',
        'sales',
        'sales/returns',
        'sales/' + sale.id,
        'suppliers',
        'customers',
        'accounts',
        'reports',
        'staff',
        'settings',
      ];
      for (const route of routes) await visit(route);
      await visit('');
      await visible('Trial Store');
      await snap('desktop');
      await page.setViewportSize({ width: 390, height: 844 });
      for (const route of routes) await visit(route);
      await visit('');
      await snap('mobile');
      await page.setViewportSize({ width: 1500, height: 980 });
      await visit('purchases');
      await click('Scan bill photo');
      const png = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 1000;
        canvas.height = 420;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, 1000, 420);
        ctx.fillStyle = 'black';
        ctx.font = '38px sans-serif';
        ctx.fillText('TRIAL SUPPLIER', 50, 80);
        ctx.fillText('INVOICE 1001', 50, 150);
        ctx.fillText('Trial Tabs  10   12.00   120.00', 50, 220);
        return canvas.toDataURL().split(',')[1];
      });
      await field('Invoice photo').setInputFiles({
        name: 'redacted.png',
        mimeType: 'image/png',
        buffer: Buffer.from(png, 'base64'),
      });
      await btn('Preview Gemini upload').waitFor();
      if (engine === 'chromium') {
        await choose('Scan mode', /Full bill/);
        await click('Read bill');
        const recognized = field('Recognized text');
        await recognized.waitFor({ timeout: 45000 });
        assert.match(await recognized.inputValue(), /TRIAL|INVOICE/i);
        console.log('PASS local Tesseract OCR read synthetic invoice text');
      }
      await choose('Scan mode', /Gemini/);
      await click('Preview Gemini upload');
      const scanButton = 'Send redacted photo to Gemini';
      await observe('/purchase-bill/gemini', () => click(scanButton), 'POST', 503);
      await visible('Gemini scanning disabled');
      const scan = {
        supplier: 'Trial Supplier',
        invoice: 'SCAN-4',
        date: '2026-01-01',
        total: '8.40',
        lines: [
          {
            description: 'Trial Tabs',
            batch: 'RED',
            expiry: '2099-01',
            manufactureDate: '',
            packing: '10',
            hsn: '1234',
            paid: '1',
            free: '0',
            mrp: '12',
            rate: '8',
            gst: '5',
            discount: '0',
            discountPercent: '0',
          },
        ],
      };
      process.env.GEMINI_API_KEY = randomUUID();
      const provider = t.mock.method(globalThis, 'fetch', async (url) => {
        assert(String(url).startsWith('https://generativelanguage.googleapis.com/'));
        return Response.json({
          status: 'completed',
          steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(scan) }] }],
        });
      });
      scan.lines.push({ ...scan.lines[0], description: 'Other tabs', batch: 'OTHER' });
      await observe('/purchase-bill/gemini', () => click(scanButton));
      assert.equal(provider.mock.callCount(), 1);
      const scanned = await observe('/drafts', () => click('Review extracted fields'));
      await visible('Scanned bill review');
      await click('Rescan row');
      const preview = field('Invoice photo preview');
      await page.waitForFunction(() => document.querySelector('canvas[aria-label="Invoice photo preview"]')?.width === 1000);
      assert(await btn('Preview Gemini upload').isDisabled());
      const bounds = await preview.boundingBox();
      for (const [x,y] of [[.01,.3],[.99,.3],[.99,.75],[.01,.75]])
        await preview.click({ position: { x: bounds.width*x, y: bounds.height*y } });
      await click('Preview Gemini upload');
      await observe('/purchase-bill/gemini', () => click(scanButton));
      await visible('Select exactly one medicine row');
      scan.lines.pop();
      scan.lines[0].expiry = '09/29';
      scan.lines[0].rate = '₹8.00';
      scan.lines[0].batch = 'UPDATED';
      await observe('/purchase-bill/gemini', () => click(scanButton));
      const updated = await observe('/drafts/' + scanned.id, () => click('Replace this row'), 'PUT');
      const rescanned = updated.data.payload.scan;
      assert.equal(rescanned.invoice, scanned.data.payload.scan.invoice);
      assert.equal(rescanned.lines.length, 2);
      assert.deepEqual(rescanned.lines[1], scanned.data.payload.scan.lines[1]);
      assert.equal(rescanned.lines[0].batch, 'UPDATED');
      assert.equal(rescanned.lines[0].rate, '8.00');
      assert.equal(rescanned.lines[0].expiry, '2029-09');
      provider.mock.restore();
      delete process.env.GEMINI_API_KEY;
      await click('Discard scanned purchase');
      await observe('/drafts/' + scanned.id, () => click('Discard purchase'), 'DELETE');
      assert.equal((await read('SELECT id FROM purchases')).length, 2);
      console.log('PASS simulated Gemini via React photo control, disabled scan and discard');
      await visible('New purchase');
      await visit('billing');
      await page.keyboard.press('F9');
      await visible('TEST-0002');
      await click('Close');
      delayRead = true;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await visible('Loading store');
      await ready();
      await visit('billing');
      await click('Add Sample B');
      await page.keyboard.press('F4');
      await visible('₹24.00');
      await fill('Discount % for Sample B', '10');
      await visible('₹21.60');
      await btn('Save bill').dblclick();
      await visible('TEST-0003');
      assert.equal(await qty(opening.id, 'B-01-01'), 3);
      const third = await one("SELECT data FROM sales WHERE invoice_number='TEST-0003'");
      assert.equal(third.data.totalPaise, 2160);
      assert.equal((await read('SELECT id FROM sales')).length, 3);
      console.log('PASS F4, 10% discount and double click produced one 2160-paise invoice');
      await visit('inventory');
      await fill('Search medicines in stock', 'Trial Tabs');
      await page
        .getByRole('link', { name: /Trial Tabs/ })
        .first()
        .click();
      await click('Movements');
      await fill('Search movements', 'Counted');
      await visible('Counted');
      assert.equal((await read("SELECT data FROM movements WHERE data->>'note'='Counted'")).length, 1);
      await visit('purchases?new=1');
      await field('Name, GSTIN or alias').fill('T1');
      await field('Name, GSTIN or alias').press('Enter');
      await fill('Supplier invoice number', 'BOX-003');
      await click('Add medicine line');
      await choose('Medicine', /Trial Tabs/);
      await choose('Supplier billed by', /Box/);
      await fill('Batch number', 'BOXLOT');
      await fill('Expiry date', '2098-04-30');
      await fill('Purchase rate (₹ per billed unit)', '16');
      await fill('Printed MRP (₹ per pack)', '12');
      await fill('Selling price (₹ per pack)', '10.50');
      await fill('Invoice GST (%)', '5');
      await choose('Rack section 1', /A-01-01/);
      await fill('Paid quantity', '1');
      await fill('Free quantity', '1');
      await click('Add another shelf');
      await choose('Rack section 2', /A-01-02/);
      await click('Save line');
      const split = await observe('/purchases', () => click('Confirm receipt'));
      const splitId = split.items[0].batchId;
      await page.getByRole('heading', { name: 'BOX-003', exact: true }).waitFor();
      assert.equal(split.totalPaise, 3360);
      assert.equal(await qty(splitId), 40);
      assert.equal(await qty(splitId, 'A-01-02'), 20);
      await visit('settings');
      await observe('/settings', () => field(/Auto-select FEFO/).click(), 'PUT');
      assert.equal((await one('SELECT settings FROM store')).settings.autoFefoSelection, false);
      await visit('billing');
      await click('Add Trial Tabs');
      await visible('Shelf pick');
      await click('Add from A-01-01');
      await choose('Sale unit for Trial Tabs', 'Box');
      await click(/^cash$/i);
      await page.getByPlaceholder('Exact cash').fill('1');
      assert(await btn('Save bill').isDisabled());
      await page.getByPlaceholder('Exact cash').fill('21');
      const box = await observe('/sales', () => click('Save bill'));
      assert.equal(box.totalPaise, 2100);
      assert.equal(box.items[0].baseUnitsDeducted, 20);
      assert.equal(await qty(splitId), 20);
      await visit('billing');
      await click('Add Trial Tabs');
      await click('Add from A-01-02');
      await choose('Sale unit for Trial Tabs', 'tablet');
      await click(/^card$/i);
      const single = await observe('/sales', () => click('Save bill'));
      assert.equal(single.totalPaise, 105);
      assert.equal(await qty(splitId, 'A-01-02'), 19);
      await visit('sales/' + single.id);
      await page.evaluate(() => {
        window.print = () => {
          const receipt = document.querySelector('#counter-receipt');
          window.reprint = receipt?.innerText;
          window.copy = receipt.cloneNode(true);
        };
      });
      await click('Receipt Preview');
      await click('Print');
      const printed = await page.evaluate(() => window.reprint);
      assert(
        printed.includes(single.invoiceNumber) &&
          printed.includes('1.05') &&
          !printed.includes('GST included'),
      );
      if (engine === 'chromium') {
        await page.evaluate(() => document.body.append(window.copy));
        await page.emulateMedia({ media: 'print' });
        assert(await page.locator('#counter-receipt').isVisible());
        assert.equal(await page.locator('#counter-receipt').getAttribute('data-width'), '58mm');
        assert(!(await page.locator('main').isVisible()));
        await page.pdf({ path: resolve(out, 'reprint.pdf'), width: '80mm', height: '145mm' });
        await page.emulateMedia({ media: 'screen' });
      }
      console.log(
        'PASS navigation, stock and movement filters, split receipt, manual selection, cash box and loose card sale, reprint',
      );
      await visit('');
      const daily = await one(
        "select sum((data->>'totalPaise')::int) as total,count(*) as n from sales where data->>'isReturned'='false'",
      );
      assert.equal(Number(daily.total), 5415);
      await visible('₹54.15');
      assert.equal(Number(daily.n), 4);
      assert.equal((await read('SELECT id FROM sales')).length, 5);
      await visible('5 invoices issued today');
      await page.getByText("Today's Sales", { exact: true }).click();
      await page.waitForURL('**/sales');
      await field('Search sales').waitFor();
      await visible(single.invoiceNumber);
      console.log('PASS daily dashboard 5 issued, 4 active, net 5415 paise, sales history handoff');

      await visit('inventory');
      const addItem = async (name) => {
        await click('Add item');
        await fill('Medicine name', name);
        await fill('Manufacturer', 'Synthetic');
        await fill('Form', 'Tablet');
        await click('Select category');
        await page.getByRole('option', { name: 'OTC' }).click();
      };
      await addItem('Combined item');
      const dialog = page.getByRole('dialog', { name: 'Add item' });
      await field('MRP (₹ per Strip)').waitFor();
      await choose('Pack label', 'Box');
      await fill('Units per pack', '10');
      await field(/Allow loose sales/).uncheck();
      await fill('Batch number', 'FIRST');
      await field('Pack shows only month and year').check();
      await fill('Expiry month', '2096-02');
      await fill('MRP (₹ per Box)', '24.75');
      await fill(/^Selling price/, '25');
      await fill(/^Cost/, '11.11');
      await choose('Shelf section', /A-01-01/);
      await fill('Quantity in tablet(s)', '20');
      const writes = () => trace.slice(start).filter(([method]) => method === 'POST');
      const start = trace.length;
      await click('Save item');
      await visible('Selling price exceeds MRP');
      assert(await dialog.isVisible());
      assert.equal((await read("SELECT id FROM medicines WHERE data->>'brandName'='Combined item'")).length, 0);
      await fill(/^Selling price/, '20.50');
      await snap('combined-item');
      const [created] = await observe('/stock/import', () => click('Save item'));
      await page.waitForURL('**/inventory/' + created.medicineId);
      await btn('Add opening stock').waitFor();
      assert.deepEqual(writes(), [['POST', '/api/stock/import', 200]]);
      assert.equal(await page.getByRole('dialog').count(), 0);
      const saved = await visit('inventory/' + created.medicineId);
      const [first] = saved.batches.filter((b) => b.medicineId === created.medicineId);
      assert.equal(first.expiryDate, '2096-02-29');
      assert.equal(first.batchNumber, 'FIRST');
      assert.equal(first.mrpPaisePerPack, 2475);
      assert.equal(first.saleRatePaisePerPack, 2050);
      assert.equal(first.purchaseRatePaisePerPack, 1111);
      assert.equal(await qty(first.id), 20);
      assert.equal((await record('medicines', created.medicineId)).packOnly, true);
      assert.equal(saved.movements.filter((m) => m.batchId === first.id && m.type === 'opening').length, 1);
      await page.setViewportSize({ width: 390, height: 844 });
      await visit('inventory');
      await addItem('Item without stock');
      await field('MRP (₹ per Strip)').scrollIntoViewIfNeeded();
      assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
      await snap('combined-mobile');
      await field('Add opening stock now').uncheck();
      const empty = await observe('/medicines', () => click('Save item'));
      await page.waitForURL('**/inventory/' + empty.id);
      await btn('Add opening stock').waitFor();
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.equal((await visit('inventory/' + empty.id)).batches.some((b) => b.medicineId === empty.id), false);
      console.log('PASS Add item pricing, validation, single POST, pack-only, leap month, stock and mobile skip');
      await page.close();
      await login(clerk.phone);
      await visit('reports');
      await visible('Permission required');
      await visit('billing');
      await visible('Trial Tabs');
      await observe('/auth/logout', () => page.getByTitle('Sign out').first().click());
      await field('Password').waitFor();
      console.log('PASS all 20 routes desktop and mobile, cashier restrictions and logout');

      assert.deepEqual(errors, []);
    } catch (error) {
      console.log('Last routes', trace.slice(-5));
      console.log(
        'Last screen',
        (
          await page
            .locator('body')
            .innerText()
            .catch(() => '')
        )
          .slice(-650)
          .replace(/\d{7,}/g, '[redacted]'),
      );
      throw error;
    }
  },
);
