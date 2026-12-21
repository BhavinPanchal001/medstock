import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../src/app.ts';
import { connect, migrate, transaction } from '../src/db.ts';
import { setup, signIn } from '../src/auth.ts';
import { createTenant, listTenants, setTenantActive } from '../src/tenants.ts';

test('SaaS provisioning, legacy upgrade, authentication and cross-store isolation', async () => {
  assert(process.env.TEST_DATABASE_URL, 'Set TEST_DATABASE_URL to a disposable PostgreSQL database');
  const admin = connect(process.env.TEST_DATABASE_URL);
  const schema = 'saas_test_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set('options', '-c search_path=' + schema);
  const pool = connect(url.href);
  const phone = '9000000009';
  const passwordA = randomUUID(),
    passwordB = randomUUID(),
    passwordC = randomUUID();
  let server: ReturnType<ReturnType<typeof express>['listen']> | undefined;
  const oldOrigins = process.env.ALLOWED_ORIGINS;
  try {
    // Reproduce a database made by the previous single-store release.
    await transaction(pool, true, async (db) => {
      await db.query('CREATE TABLE migrations(name text PRIMARY KEY)');
      for (const name of ['001_store.sql', '002_draft_lookup.sql']) {
        await db.query(await readFile(new URL('../migrations/' + name, import.meta.url), 'utf8'));
        await db.query('INSERT INTO migrations VALUES ($1)', [name]);
      }
      await db.query("UPDATE store SET profile=jsonb_set(profile, '{name}', '\"Legacy Pharmacy\"')");
    });
    await setup(pool, { OWNER_PHONE: phone, OWNER_PASSWORD: passwordA });
    const legacyToken = (await signIn(pool, { phone, password: passwordA })).token;
    await migrate(pool);
    await createTenant(pool, 'sunrise', 'Sunrise Pharmacy', {
      OWNER_PHONE: phone,
      OWNER_PASSWORD: passwordB,
    });
    await createTenant(pool, 'moonlight', 'Moonlight Pharmacy', {
      OWNER_PHONE: phone,
      OWNER_PASSWORD: passwordC,
    });
    await assert.rejects(
      createTenant(pool, 'sunrise', 'Duplicate', { OWNER_PHONE: phone, OWNER_PASSWORD: passwordB }),
    );
    await assert.rejects(
      createTenant(pool, 'broken', 'Broken', { OWNER_PHONE: phone, OWNER_PASSWORD: 'short' }),
    );
    assert.deepEqual(
      (await listTenants(pool)).map((s) => s.code),
      ['main', 'moonlight', 'sunrise'],
    );
    await migrate(pool);
    const host = express();
    host.use('/medstock', express.static('../dist'));
    host.get('/medstock/*path', (_req, res) => res.sendFile('index.html', { root: '../dist' }));
    server = host.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');
    const origin = 'http://127.0.0.1:' + address.port;
    process.env.ALLOWED_ORIGINS = origin;
    host.use(createApp(pool));
    async function call(
      path: string,
      token: string,
      body?: unknown,
      expected = 200,
      method = body === undefined ? 'GET' : 'POST',
      key?: string,
    ) {
      const r = await fetch(origin + '/api' + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      assert.equal(r.status, expected, path + ' ' + JSON.stringify(data).slice(0, 220));
      return data;
    }
    const login = async (storeCode: string, password: string, expected = 200) =>
      (await call('/auth/login', '', { storeCode, phone, password }, expected)).token as string;
    assert.equal((await call('/store', legacyToken)).name, 'Legacy Pharmacy');
    assert.equal((await call('/auth/login', '', { phone, password: passwordA })).storeCode, 'main');
    const a = await login('sunrise', passwordB),
      b = await login('moonlight', passwordC);
    const env = { ...process.env };
    try {
      process.env.MEDSTOCK_PRINTER_SUNRISE_IP = '192.0.2.10';
      process.env.MEDSTOCK_PRINTER_SUNRISE_PORT = '9100';
      delete process.env.MEDSTOCK_PRINTER_MOONLIGHT_IP;
      assert.deepEqual((await call('/printer', a)).target, { host: '192.0.2.10', port: 9100 });
      assert.equal((await call('/printer', b)).target, null);
      await call('/printer/print', b, { testWidth: '58mm' }, 503);
      await call('/printer/print', b, { testWidth: '58mm', storeCode: 'sunrise' }, 422);
    } finally {
      process.env = env;
    }
    await login('moonlight', passwordB, 401);
    await login('missing', passwordB, 401);
    await call('/workspace', 'moonlight.' + a.split('.')[1], undefined, 401);
    await call('/workspace', a.split('.')[1], undefined, 401);
    await call('/workspace', 'main.' + legacyToken, undefined, 401);
    await call('/workspace', 'sunrise.' + legacyToken, undefined, 401);
    assert.equal((await call('/store', a)).name, 'Sunrise Pharmacy');
    assert.equal((await call('/store', b)).name, 'Moonlight Pharmacy');

    const medicine = {
      brandName: 'Shared medicine',
      manufacturer: 'Synthetic',
      form: 'Tablet',
      barcode: '987654321',
      baseUnitLabel: 'tab',
      packUnitLabel: 'strip',
      unitsPerPack: 10,
      stripsPerBox: 1,
      gstPercent: 5,
      hsnCode: '123',
      scheduleType: 'OTC',
    };
    const ma = await call('/medicines', a, medicine, 200, 'POST', 'same-key');
    const mb = await call('/medicines', b, medicine, 200, 'POST', 'same-key');
    assert.notEqual(ma.id, mb.id);
    assert.equal((await call('/medicines', legacyToken)).length, 0);
    assert.deepEqual(
      (await call('/medicines', b)).map((v: { id: string }) => v.id),
      [mb.id],
    );
    await call('/medicines/' + ma.id, b, undefined, 404);
    await call('/medicines/' + ma.id, b, { ...medicine, brandName: 'Hijack' }, 404, 'PUT');
    const sa = await call('/suppliers', a, { name: 'Sunrise Supplier' });
    const sb = await call('/suppliers', b, { name: 'Moonlight Supplier' });
    const ca = await call('/customers', a, { name: 'Sunrise Customer' });
    await call('/customers/' + ca.id, b, undefined, 404);
    const purchase = (medicineId: string, supplierId: string) => ({
      supplierId,
      invoiceNumber: 'SAME-INV',
      invoiceDate: '2026-01-01',
      terms: 'credit',
      lines: [
        {
          medicineId,
          batchNumber: 'B1',
          expiryDate: '2099-12-31',
          mrpPaisePerPack: 1200,
          saleRatePaisePerPack: 1050,
          purchaseRatePaisePerPack: 800,
          paidPacks: 2,
          freePacks: 0,
          gstPercent: 5,
          sectionCode: 'A-01-01',
        },
      ],
    });
    await call('/purchases', b, purchase(ma.id, sb.id), 404);
    const pa = await call('/purchases', a, purchase(ma.id, sa.id));
    const pb = await call('/purchases', b, purchase(mb.id, sb.id));
    await call('/purchases/' + pa.id, b, undefined, 404);
    assert.notEqual(pa.id, pb.id);
    const sale = (medicineId: string) => ({
      items: [{ medicineId, unitType: 'strip', quantity: 1 }],
      paymentMethod: 'cash',
    });
    const saleA = await call('/sales', a, sale(ma.id));
    const saleB = await call('/sales', b, sale(mb.id));
    assert.equal(saleA.invoiceNumber, saleB.invoiceNumber);
    await call('/sales/' + saleA.id, b, undefined, 404);
    await call('/sales/' + saleA.id + '/return', b, { reason: 'Test' }, 404);
    const draft = await call('/drafts', a, { kind: 'bill', label: 'Sunrise draft', payload: {} });
    assert.deepEqual(await call('/drafts', b), []);
    await call('/drafts/' + draft.id, b, undefined, 404, 'DELETE');
    const snapshots = await Promise.all(
      Array.from({ length: 20 }, (_, i) => call('/workspace', i % 2 ? a : b)),
    );
    snapshots.forEach((w, i) => {
      assert.equal(w.storeProfile.name, i % 2 ? 'Sunrise Pharmacy' : 'Moonlight Pharmacy');
      assert.equal(w.medicines[0].id, i % 2 ? ma.id : mb.id);
      assert.equal(w.purchases.length, 1);
      assert.equal(w.sales.length, 1);
    });
    await call('/reports', a);
    await call('/reports', b);
    await setTenantActive(pool, 'sunrise', false);
    await call('/workspace', a, undefined, 401);
    await login('sunrise', passwordB, 401);
    await call('/workspace', b);
    await setTenantActive(pool, 'sunrise', true);
    await call('/workspace', a, undefined, 401);
    const newA = await login('sunrise', passwordB);
    assert.equal((await call('/medicines', newA))[0].id, ma.id);
    await migrate(pool);
    assert.equal((await call('/medicines', newA))[0].id, ma.id);

    if (process.env.BROWSER_BIN) {
      const browser = await chromium.launch({
        executablePath: process.env.BROWSER_BIN,
        args: ['--no-sandbox'],
      });
      try {
        const page = await browser.newPage();
        await page.goto(origin + '/medstock/');
        for (const [storeCode, password, name] of [
          ['sunrise', passwordB, 'Sunrise Pharmacy'],
          ['moonlight', passwordC, 'Moonlight Pharmacy'],
        ]) {
          await page.getByLabel('Store code').fill(storeCode);
          await page.getByLabel('Phone', { exact: true }).fill(phone);
          await page.getByLabel('Password', { exact: true }).fill(password);
          await page.getByRole('button', { name: 'Sign in' }).click();
          await page.locator('main').waitFor();
          await page.getByText(name, { exact: true }).first().waitFor();
          await page.reload();
          await page.getByText(name, { exact: true }).first().waitFor();
          // Clear only this test's browser session and verify a fresh login.
          await page.evaluate(() => sessionStorage.clear());
          await page.reload();
          await page.getByLabel('Store code').waitFor();
        }
      } finally {
        await browser.close();
      }
    }
  } finally {
    if (oldOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = oldOrigins;
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    const registry = await pool.query("SELECT to_regclass('medstock_tenants') AS name");
    if (registry.rows[0]?.name) {
      for (const { schema_name } of (await pool.query('SELECT schema_name FROM medstock_tenants'))
        .rows) {
        assert.match(schema_name, /^medstock_[a-f0-9]{32}$/);
        await admin.query('DROP SCHEMA ' + schema_name + ' CASCADE');
      }
    }
    await pool.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  }
});
