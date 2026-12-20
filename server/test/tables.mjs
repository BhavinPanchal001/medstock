// Synthetic one-row invoice layouts, using the real local worker and rendered review controls.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import express from 'express';
import { setup } from '../src/auth.ts';
import { connect, migrate, transaction } from '../src/db.ts';
import { createApp } from '../src/app.ts';
const url = new URL(process.env.TEST_DATABASE_URL);
assert(['127.0.0.1', 'localhost'].includes(url.hostname));
const schema = 'tables_' + randomUUID().replaceAll('-', '');
const admin = connect(url.href);
await admin.query('CREATE SCHEMA ' + schema);
url.searchParams.set('options', '-c search_path=' + schema);
const pool = connect(url.href);
const out = resolve(process.env.EVIDENCE_DIR || '../evidence');
const query = (sql) => transaction(pool, false, async (db) => (await db.query(sql)).rows);
let browser, server;
try {
  await mkdir(out, { recursive: true });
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
  delete process.env.GEMINI_API_KEY;
  app.use(createApp(pool));
  browser = await chromium.launch({ executablePath: process.env.BROWSER_BIN });
  const page = await browser.newPage({ viewport: { width: 1500, height: 980 } });
  const errors = [],
    external = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (r.url().startsWith('http') && !r.url().startsWith(base + '/'))
      external.push(new URL(r.url()).origin);
  });
  page.on('response', (r) => {
    const p = new URL(r.url()).pathname;
    if (p.startsWith('/api/'))
      console.log(r.request().method(), p.replace(/[a-f0-9-]{36}/g, ':id'), r.status());
  });
  const field = (name) => page.getByLabel(name, { exact: true });
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const click = (name) => btn(name).click();
  await page.goto(base + '/medstock/purchases');
  await field('Phone').fill(phone);
  await field('Password').fill(password);
  await click('Sign in');
  for (const sample of ['Parita', 'Deep', 'Parita-conflict']) {
    const layout = sample.split('-')[0];
    await click('Scan bill photo');
    const png = await page.evaluate(
      ({ layout, sample }) => {
        const c = document.createElement('canvas');
        c.width = 3300;
        c.height = 400;
        const ctx = c.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, 3300, 400);
        ctx.fillStyle = 'black';
        ctx.font = 'bold 37px Arial';
        ctx.textAlign = 'center';
        const cells =
          layout === 'Parita'
            ? [
                [0.058, '3004'],
                [0.159, 'TRIAL TABS'],
                [0.344, '10'],
                [0.403, '2'],
                [0.486, '12.00'],
                [0.559, 'BATCH23'],
                [0.627, '12/29'],
                [0.684, '8.00'],
                [0.83, '16.00'],
                [0.895, '5'],
                [0.959, sample === 'Parita-conflict' ? '16.80' : '16.00'],
              ]
            : [
                [0.022, '12/29'],
                [0.08, 'BATCH23'],
                [0.15, '3004'],
                [0.273, 'TRIAL TABS'],
                [0.418, '2'],
                [0.45, '10'],
                [0.52, '12.00'],
                [0.588, '8.00'],
                [0.816, '5'],
              ];
        for (const [u, str] of cells) ctx.fillText(str, u * c.width, 213);
        return c.toDataURL().split(',')[1];
      },
      { layout, sample },
    );
    await field('Invoice photo').setInputFiles({
      name: 'fixture.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png, 'base64'),
    });
    await field('Scan mode').click();
    await page.getByRole('option', { name: new RegExp(layout) }).click();
    await field('Printed medicine rows').fill('1');
    await page.waitForFunction(
      () => document.querySelector('canvas[aria-label="Invoice photo preview"]')?.width === 3300,
    );
    const preview = field('Invoice photo preview');
    const { width, height } = await preview.boundingBox();
    assert(await btn('Read medicine table').isDisabled());
    for (const [u, v] of [
      [0.001, 0.4],
      [0.999, 0.4],
      [0.999, 0.6],
      [0.001, 0.6],
    ])
      await preview.click({ position: { x: u * width, y: v * height } });
    await click('Read medicine table');
    await btn('Review extracted fields')
      .or(page.getByText(/The table could not/))
      .first()
      .waitFor({ timeout: 45000 });
    assert(await btn('Review extracted fields').isEnabled(), layout);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/drafts') && r.request().method() === 'POST'),
      click('Review extracted fields'),
    ]);
    assert.equal(response.status(), 200);
    const saved = await response.json();
    const [{ data }] = await query('SELECT data FROM drafts');
    assert.deepEqual(saved.data, data);
    const [line] = data.payload.scan.lines;
    assert.match(line.description, /TRIAL/i);
    console.log(layout, 'observed', line.description, line.batch, line.rate, line.mrp, line.paid);
    assert.equal(line.batch, 'BATCH23');
    assert.equal(Number(line.rate), 8);
    assert.equal(Number(line.mrp), 12);
    assert.equal(line.paid, sample === 'Parita-conflict' ? '' : '2');
    await page.getByText('Scanned bill review', { exact: true }).waitFor();
    await page.screenshot({ path: resolve(out, sample + '.png') });
    await click('Discard scanned purchase');
    const [deleted] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'DELETE'),
      click('Discard purchase'),
    ]);
    assert.equal(deleted.status(), 200);
    await page.getByText('New purchase', { exact: true }).first().waitFor();
    assert.equal((await query('SELECT id FROM drafts')).length, 0);
    assert.equal((await query('SELECT id FROM purchases')).length, 0);
    console.log('PASS', sample, 'local table OCR, review, discard, no receipt');
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
} finally {
  await browser?.close();
  server?.close();
  await pool.end();
  await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
  await admin.end();
}
