import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import express from 'express';
import { chromium } from 'playwright-core';
import { connect, migrate } from '../src/db.ts';
import { setup } from '../src/auth.ts';
import { setupPlatform } from '../src/platform.ts';
import { createApp } from '../src/app.ts';

test('Super Admin authentication, plans, store lifecycle, subscription expiry, payment ledger and browser workflow', async () => {
  assert(process.env.TEST_DATABASE_URL);
  const admin = connect(process.env.TEST_DATABASE_URL);
  const baseSchema = 'platform_test_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + baseSchema);
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set('options', '-c search_path=' + baseSchema);
  const pool = connect(url.href);
  const secret = randomUUID(),
    ownerSecret = randomUUID(),
    adminEmail = 'operator@example.test';
  let server: ReturnType<ReturnType<typeof express>['listen']> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  const old = process.env.ALLOWED_ORIGINS;
  try {
    await migrate(pool);
    await setup(pool, { OWNER_PHONE: '9000000001', OWNER_PASSWORD: ownerSecret });
    await setupPlatform(pool, { SUPER_ADMIN_EMAIL: adminEmail, SUPER_ADMIN_PASSWORD: secret });
    await setupPlatform(pool, {
      SUPER_ADMIN_EMAIL: 'ignored@example.test',
      SUPER_ADMIN_PASSWORD: randomUUID(),
    });
    const host = express();
    host.use('/medstock', express.static('../dist'));
    host.get('/medstock/*path', (_req, res) => res.sendFile('index.html', { root: '../dist' }));
    server = host.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    assert(addr && typeof addr !== 'string');
    const origin = 'http://127.0.0.1:' + addr.port;
    process.env.ALLOWED_ORIGINS = origin;
    host.use(createApp(pool));
    async function call(
      path: string,
      token = '',
      body?: unknown,
      status = 200,
      method = body === undefined ? 'GET' : 'POST',
    ) {
      const response = await fetch(origin + '/api' + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      assert.equal(response.status, status, path + ' ' + JSON.stringify(result));
      return result;
    }
    const owner = (await call('/auth/login', '', { phone: '9000000001', password: ownerSecret })).token;
    await call('/platform/overview', owner, undefined, 401);
    await call('/platform/plans', owner, { name: 'Unauthorized' }, 401);
    await call('/platform/login', '', { email: adminEmail, password: 'wrong' }, 401);
    const login = await call('/platform/login', '', { email: adminEmail, password: secret });
    const token = login.token;
    await call('/workspace', token, undefined, 401);
    const initial = await call('/platform/overview', token);
    assert.equal(initial.stores.length, 1);
    assert.equal(initial.stores[0].protected, true);
    await call('/platform/stores/main/status', token, { active: false }, 422, 'PUT');
    const plan = { name: 'Standard', pricePaise: 49900, periodDays: 30, trialDays: 7, active: true };
    const { id } = await call('/platform/plans', token, plan);
    await call('/platform/plans', token, plan, 409);
    await call('/platform/plans/' + id, token, { ...plan, pricePaise: 59900 }, 200, 'PUT');
    const create = {
      code: 'alpha',
      name: 'Alpha Pharmacy',
      ownerName: 'Owner',
      ownerPhone: '9000000002',
      ownerPassword: ownerSecret,
      planId: id,
      kind: 'trial',
    };
    await call('/platform/stores', token, create);
    await call('/platform/stores', token, create, 409);
    await call('/platform/stores', token, {
      ...create,
      code: 'beta',
      name: 'Beta Pharmacy',
      kind: 'paid',
    });
    const ownerA = (
      await call('/auth/login', '', {
        phone: create.ownerPhone,
        password: ownerSecret,
        storeCode: 'alpha',
      })
    ).token;
    const ownerB = (
      await call('/auth/login', '', {
        phone: create.ownerPhone,
        password: ownerSecret,
        storeCode: 'beta',
      })
    ).token;
    assert.equal((await call('/store', ownerA)).name, 'Alpha Pharmacy');
    assert.equal((await call('/store', ownerB)).name, 'Beta Pharmacy');
    await call('/platform/overview', ownerA, undefined, 401);
    const p = { amountPaise: 59900, method: 'UPI', reference: 'TEST-001', paidOn: '2026-01-01' };
    await call('/platform/stores/alpha/payments', token, p);
    await call('/platform/stores/alpha/payments', token, p, 409);
    const o = await call('/platform/overview', token);
    assert.equal(o.total, '59900');
    assert.equal(o.payments.length, 1);
    assert(
      !JSON.stringify(o).includes('password_hash') &&
        !JSON.stringify(o).includes(ownerSecret) &&
        !JSON.stringify(o).includes('schema_name'),
    );
    assert.equal(o.stores.find((s: { code: string }) => s.code === 'alpha').status, 'trial');
    await call('/platform/stores/alpha/status', token, { active: false }, 200, 'PUT');
    await call('/workspace', ownerA, undefined, 401);
    await call('/workspace', ownerB);
    await call('/platform/stores/alpha/status', token, { active: true }, 200, 'PUT');
    await call('/workspace', ownerA, undefined, 401);
    const again = (
      await call('/auth/login', '', {
        phone: create.ownerPhone,
        password: ownerSecret,
        storeCode: 'alpha',
      })
    ).token;
    await pool.query(
      "UPDATE platform_subscriptions SET expires_at=now()-interval '1 second' WHERE store_code='alpha'",
    );
    await call('/workspace', again, undefined, 401);
    await call(
      '/auth/login',
      '',
      { phone: create.ownerPhone, password: ownerSecret, storeCode: 'alpha' },
      401,
    );
    assert.equal(
      (await call('/platform/overview', token)).stores.find((s: { code: string }) => s.code === 'alpha')
        .status,
      'expired',
    );
    const future = new Date(Date.now() + 86400000 * 30).toISOString().slice(0, 10);
    const subscription = '/platform/stores/alpha/subscription';
    const version = o.stores.find((s: {code:string}) => s.code === 'alpha').version;
    const noTrial = (await call('/platform/plans',token,{...plan,name:'No trial', trialDays:0})).id;
    await call(subscription,token,{planId:noTrial,kind:'trial',expiresOn:future,version},422,'PUT');
    const renewed = { planId:id,kind:'paid',expiresOn:future,version };
    await call(
      '/platform/stores/alpha/subscription',
      token,
      renewed,
      200,
      'PUT',
    );
    await call(subscription,token,{...renewed,expiresOn:'2099-01-01'},409,'PUT');
    const current = (await call('/platform/overview',token)).stores.find((s:{code:string})=>s.code==='alpha');
    assert.equal(current.expires_at, future+'T18:30:00.000Z');
    assert.notEqual(current.version,version);
    await call('/workspace', again, undefined, 401);
    await call('/auth/login', '', {
      phone: create.ownerPhone,
      password: ownerSecret,
      storeCode: 'alpha',
    });
    const holder = await pool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT pg_advisory_xact_lock(456272)');
      const pending = call('/platform/stores',token,{...create,code:'queued'},404);
      let waiting = false;
      for (let i=0; i<150 && !waiting; i++) {
        waiting = !!(await pool.query("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=456272 AND NOT granted")).rowCount;
        if (!waiting) await new Promise(r=>setTimeout(r,20));
      }
      assert(waiting);
      await call('/platform/plans/' + id, token, { ...plan, active: false }, 200, 'PUT');
      await holder.query('COMMIT');
      await pending;
    } finally {
      await holder.query('ROLLBACK');
      holder.release();
    }
    await call('/platform/stores', token, { ...create, code: 'blocked' }, 404);
    await call('/platform/plans/' + id, token, plan, 200, 'PUT');
    await migrate(pool);
    assert.equal((await call('/platform/overview', token)).stores.length, 3);
    const betaSchema = (await pool.query("SELECT schema_name FROM medstock_tenants WHERE code='beta'")).rows[0].schema_name;
    assert.match(betaSchema,/^medstock_[a-f0-9]{32}$/);
    await admin.query('ALTER TABLE '+betaSchema+'.staff RENAME TO offline_staff');
    try {
      const directory = await call('/platform/overview',token);
      assert.equal(directory.stores.find((s:{code:string})=>s.code==='beta').unavailable,true);
      assert.equal(directory.stores.find((s:{code:string})=>s.code==='alpha').name,'Alpha Pharmacy');
    } finally {
      await admin.query('ALTER TABLE '+betaSchema+'.offline_staff RENAME TO staff');
    }
    await pool.query(`INSERT INTO platform_payments
      SELECT gen_random_uuid(),'alpha',100,'Cash','OLD-'||i,'2025-01-01',now() FROM generate_series(1,101) i`);
    await pool.query(`INSERT INTO platform_audit(action,target)
      SELECT 'fixture','test' FROM generate_series(1,101)`);
    const history = await call('/platform/overview',token);
    for (const kind of ['payments','activity']) {
      const first = history[kind];
      assert.equal(first.length,100);
      const path='/platform/history/'+kind+'?before='+first.at(-1).id;
      await call(path,owner,undefined,401);
      const second = await call(path,token);
      assert(second.rows.length > 0 && !second.more);
      const all = [...first,...second.rows];
      assert.equal(new Set(all.map(r=>r.id)).size,all.length);
      if(kind==='payments') assert.equal(all.length,102);
    }
    console.log('PASS stale renewal, zero trial, queued onboarding, damaged tenant, paged history');
    await call('/platform/logout', token, {});
    await call('/platform/overview', token, undefined, 401);

    if (process.env.BROWSER_BIN) {
      browser = await chromium.launch({
        executablePath: process.env.BROWSER_BIN,
        args: ['--no-sandbox'],
      });
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      page.setDefaultTimeout(12000);
      console.log('PASS API authentication, tenant control, expiry, renewals and payment ledger');
      await page.goto(origin + '/medstock/super-admin');
      await page.getByLabel('Admin email').fill(adminEmail);
      await page.getByLabel('Admin password').fill(secret);
      await page.getByRole('button', { name: 'Sign in to Super Admin' }).click();
      await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor();
      await page.getByText('Alpha Pharmacy', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Plans', exact: true }).click();
      await page.getByRole('button', { name: 'Create plan' }).click();
      await page.getByLabel('Plan name').fill('Browser Plan');
      await page.getByLabel('Price (₹)').fill('250');
      await page.getByLabel('Trial days').fill('14');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByText('Browser Plan', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Medical stores', exact: true }).click();
      await page.getByRole('button', { name: 'Register store' }).click();
      await page.getByLabel('Medical store name').fill('Browser Pharmacy');
      await page.getByLabel('Store code').fill('browser-pharmacy');
      await page.getByLabel('Owner name').fill('Test Owner');
      await page.getByLabel('Owner phone').fill('9000000008');
      await page.getByLabel('Initial owner password').fill(ownerSecret);
      await page.getByLabel('Subscription plan').selectOption({ label: 'Browser Plan — ₹250.00' });
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByText('Browser Pharmacy', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Manage Browser Pharmacy' }).click();
      await page.getByText('Record payment', { exact: true }).click();
      await page.getByLabel('Received amount (₹)').fill('250');
      await page.getByLabel('Transaction or receipt reference').fill('BROWSER-001');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Payments', exact: true }).click();
      await page.getByText('BROWSER-001', { exact: true }).waitFor();
      await page.getByText('Load older payments').click();
      await page.getByText('Load older payments').waitFor({state:'hidden'});
      assert.equal(await page.locator('tbody tr').count(),103);
      await page.getByRole('button',{name:'Activity',exact:true}).click();
      await page.getByText('Load older activity').click();
      await page.getByText('Load older activity').waitFor({state:'hidden'});
      assert((await page.locator('tbody tr').count())>100);
      await page.getByRole('button', { name: 'Medical stores', exact: true }).click();
      await page.getByRole('button', { name: 'Manage Browser Pharmacy' }).click();
      await page.getByText('Suspend store', { exact: true }).click();
      await page.getByRole('button', { name: 'Suspend', exact: true }).click();
      await page
        .getByRole('row')
        .filter({ hasText: 'Browser Pharmacy' })
        .getByText('Suspended', { exact: true })
        .waitFor();
      await page.getByRole('button', { name: 'Manage Browser Pharmacy' }).click();
      await page.getByText('Reactivate store', { exact: true }).click();
      await page.getByRole('button', { name: 'Reactivate', exact: true }).click();
      await page
        .getByRole('row')
        .filter({ hasText: 'Browser Pharmacy' })
        .getByText('Trial', { exact: true })
        .waitFor();
      await page.getByRole('button', { name: 'Manage Browser Pharmacy' }).click();
      await page.getByText('Manage subscription', { exact: true }).click();
      await page.getByLabel('Subscription type').selectOption('paid');
      await page.getByLabel('Access through (India date)').fill(future);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page
        .getByRole('row')
        .filter({ hasText: 'Browser Pharmacy' })
        .getByText('Paid', { exact: true })
        .waitFor();
      const displayed = new Date(future).toLocaleDateString('en-IN',{dateStyle:'medium',timeZone:'Asia/Kolkata'});
      await page.getByRole('row').filter({hasText:'Browser Pharmacy'}).getByText(displayed,{exact:true}).waitFor();
      const [logout] = await Promise.all([
        page.waitForResponse(r=>r.url().endsWith('/platform/logout')),
        page.getByText('Store application',{exact:true}).click(),
      ]);
      assert.equal(logout.status(),200);
      await page.goto(origin + '/medstock/super-admin');
      await page.getByLabel('Admin email').fill(adminEmail);
      await page.getByLabel('Admin password').fill(secret);
      await page.getByRole('button', { name: 'Sign in to Super Admin' }).click();
      await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor();
      console.log('PASS browser onboarding, plan, payment, suspension, renewal');
      await page.reload();
      await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor();
      if (process.env.ADMIN_SCREENSHOT_DIR)
        await page.screenshot({
          path: process.env.ADMIN_SCREENSHOT_DIR + '/admin-desktop.png',
          fullPage: true,
        });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('button', { name: 'Medical stores', exact: true }).click();
      await page.getByText('Browser Pharmacy', { exact: true }).waitFor();
      if (process.env.ADMIN_SCREENSHOT_DIR)
        await page.screenshot({
          path: process.env.ADMIN_SCREENSHOT_DIR + '/admin-mobile.png',
          fullPage: true,
        });
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await page.getByRole('heading', { name: 'Super Admin sign-in' }).waitFor();
      await page.getByRole('link', { name: 'Store sign-in' }).click();
      await page.getByLabel('Store code').fill('browser-pharmacy');
      await page.getByLabel('Phone', { exact: true }).fill('9000000008');
      await page.getByLabel('Password', { exact: true }).fill(ownerSecret);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.locator('main').waitFor();
      await page
        .getByText('Browser Pharmacy', { exact: true })
        .filter({ visible: true })
        .first()
        .waitFor();
    }
    const previous = (await call('/platform/login', '', { email: adminEmail, password: secret })).token;
    const rotated = randomUUID();
    execFileSync(process.execPath, ['src/reset-platform-admin.ts'], {
      env: {
        ...process.env,
        DATABASE_URL: url.href,
        SUPER_ADMIN_EMAIL: adminEmail,
        SUPER_ADMIN_PASSWORD: rotated,
      },
      stdio: 'pipe',
    });
    await call('/platform/overview', previous, undefined, 401);
    await call('/platform/login', '', { email: adminEmail, password: secret }, 401);
    await call('/platform/login', '', { email: adminEmail, password: rotated });
    console.log('PASS trusted admin recovery and session revocation');
  } finally {
    await browser?.close();
    if (old === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = old;
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if ((await pool.query("SELECT to_regclass('medstock_tenants') AS name")).rows[0]?.name) {
      for (const { schema_name } of (await pool.query('SELECT schema_name FROM medstock_tenants'))
        .rows) {
        assert.match(schema_name, /^medstock_[a-f0-9]{32}$/);
        await admin.query('DROP SCHEMA ' + schema_name + ' CASCADE');
      }
    }
    await pool.end();
    await admin.query('DROP SCHEMA ' + baseSchema + ' CASCADE');
    await admin.end();
  }
});
