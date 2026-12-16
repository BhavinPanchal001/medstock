// Compare the latest main build and the integrated build using equivalent synthetic fixtures.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';
import { chromium } from 'playwright-core';
import { connect } from '../src/db.ts';
import { setup } from '../src/auth.ts';
import { createApp } from '../src/app.ts';
const schema = 'visual_' + randomUUID().replaceAll('-', '');
const url = new URL(process.env.TEST_DATABASE_URL);
const admin = connect(url.href);
const original = resolve(process.env.ORIGINAL_DIST),
  current = resolve('../dist');
const out = resolve(process.env.EVIDENCE_DIR || '../evidence');
mkdirSync(out, { recursive: true });
const phone = '9000000045',
  password = randomUUID();
await admin.query('CREATE SCHEMA ' + schema);
url.searchParams.set('options', '-c search_path=' + schema);
const db = connect(url.href);
let browser, server;
try {
  execFileSync(process.execPath, ['src/seed-demo.ts'], {
    env: { ...process.env, DATABASE_URL: url.href },
  });
  await setup(db, { OWNER_PHONE: phone, OWNER_PASSWORD: password, OWNER_NAME: 'Owner' });
  const app = express();
  let integrated = false;
  const oldApp = express.static(original),
    newApp = express.static(current);
  app.use('/medstock', (req, res, next) => (integrated ? newApp : oldApp)(req, res, next));
  app.get('/medstock/*path', (_req, res) =>
    res.sendFile(resolve(integrated ? current : original, 'index.html')),
  );
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  process.env.ALLOWED_ORIGINS = origin;
  app.use(createApp(db));
  browser = await chromium.launch({ executablePath: process.env.BROWSER_BIN });
  const page = await browser.newPage({ timezoneId: 'Asia/Kolkata' });
  page.setDefaultTimeout(8000);
  const start = origin + '/medstock/';
  const layout = {};
  for (const pass of ['original', 'integrated']) {
    if (pass === 'integrated') {
      integrated = true;
      await page
        .evaluate(async () => {
          const sw = await navigator.serviceWorker.ready;
          const changed = new Promise((resolve) => {
            navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
              once: true,
            });
          });
          await sw.update();
          await changed;
        })
        .catch((e) => {
          if (!e.message.includes('destroyed')) throw e;
        });
      await page.goto(start);
      await page.getByLabel('Phone', { exact: true }).fill(phone);
      await page.getByLabel('Password').fill(password);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.locator('main').waitFor();
      assert(
        await page.evaluate(async () => {
          const entries = await Promise.all(
            (await caches.keys()).map(async (k) =>
              (await (await caches.open(k)).keys()).map((q) => q.url),
            ),
          );
          return !entries.flat().some((url) => url.includes('/api/'));
        }),
      );
      console.log(
        'PASS service worker upgraded to authenticated UI with legacy storage present, no API cache entries',
      );
    }
    layout[pass] = {};
    for (const width of [1500, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 980 });
      for (const route of [
        'inventory',
        'billing',
        'purchases',
        'racks',
        'medicines',
        'sales',
        'expiry',
        'reports',
        'settings',
      ]) {
        await page.goto(start + route);
        if (!integrated) await page.getByRole('button', { name: 'Skip to Demo' }).click();
        await page.waitForFunction(() => {
          const text = document.querySelector('main')?.innerText;
          return text && !text.includes('Loading');
        });
        const key = route + '-' + width;
        layout[pass][key] = await page.evaluate(() => {
          const main = document.querySelector('main').getBoundingClientRect();
          return [main.x, main.y, main.width, document.documentElement.scrollWidth];
        });
        if (['inventory', 'billing'].includes(route)) {
          if (route === 'inventory') await page.getByLabel('Search medicines in stock').fill('Dolo 650');
          else {
            await page.getByPlaceholder(/Search brand/).fill('Dolo 650');
            await page.waitForTimeout(300);
          }
          await page.screenshot({
            path: resolve(out, pass + '-' + key + '.png'),
            animations: 'disabled',
            mask: [page.locator('aside button').last()],
          });
        }
      }
    }
    if (!integrated) {
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        localStorage.setItem('medstock_pharmacy_demo_v1', 'legacy-marker');
      });
    }
  }
  writeFileSync(resolve(out, 'layout.json'), JSON.stringify(layout, null, 2));
  const diffs = Object.keys(layout.original).filter(
    (k) => JSON.stringify(layout.original[k]) !== JSON.stringify(layout.integrated[k]),
  );
  console.log(
    'Layout cases',
    Object.keys(layout.original).length,
    'changed main bounds or page width',
    diffs,
  );
  assert.deepEqual(diffs, []);
} finally {
  await browser?.close();
  server?.close();
  await db.end();
  await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
  await admin.end();
}
