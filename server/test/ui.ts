import { chromium } from 'playwright-core';
import express from 'express';
import { once } from 'node:events';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

export async function startBrowser() {
  const root = resolve(process.env.UI_DIST ?? '../dist');
  const app = express();
  app.use('/medstock', express.static(root));
  app.get('/medstock/*path', (_req, res) => res.sendFile(resolve(root, 'index.html')));
  const web = app.listen(0, '127.0.0.1');
  await once(web, 'listening');
  const addr = web.address();
  assert(addr && typeof addr === 'object');
  const origin = 'http://127.0.0.1:' + addr.port;
  process.env.ALLOWED_ORIGINS = origin;
  try {
    const browser = await chromium.launch({ executablePath: process.env.BROWSER_BIN });
    const page = await browser.newPage({
      viewport: { width: 1500, height: 980 },
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(4500);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(origin + '/medstock/');
    await page.getByLabel('Password').waitFor();
    console.log('Testing in Chromium', browser.version());
    return {
      page,
      origin,
      errors,
      close: async () => {
        await browser.close();
        web.close();
      },
    };
  } catch (error) {
    web.close();
    throw error;
  }
}
