import { chromium, type Page } from 'playwright-core';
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
    await page.getByText('Skip to Demo').waitFor();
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
export async function visit(page: Page, path: string) {
  await page.goto(new URL(page.url()).origin + '/medstock/' + path.replace(/^\//, '').trim(), {
    waitUntil: 'domcontentloaded',
  });
  await page.getByRole('button', { name: 'Skip to Demo' }).click();
  await page.waitForFunction(() => {
    const main = document.querySelector('main');
    return main && main.innerText.trim().length > 12 && !main.innerText.includes('Loading module');
  });
}
export async function cashier(page: Page) {
  await visit(page, 'billing');
  await page.getByRole('button', { name: 'Add Dolo 650', exact: true }).click();
  await page.getByTitle('Hold Cart').click();
  await page.getByRole('button', { name: 'Held (1)' }).click();
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.getByRole('button', { name: 'Save bill', exact: true }).click();
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('medstock_pharmacy_demo_v1')!).sales[0].invoiceNumber.endsWith(
      '0116',
    ),
  );
  return page.evaluate(() => JSON.parse(localStorage.getItem('medstock_pharmacy_demo_v1')!).sales[0]);
}
export async function receive(page: Page) {
  await visit(page, 'purchases?new=1');
  const supplier = page.getByLabel('Name, GSTIN or alias');
  await supplier.click();
  await supplier.press('Enter');
  await page.getByLabel('Supplier invoice number').fill('UI-CHECK-1');
  await page.getByRole('button', { name: 'Add medicine line' }).click();
  await page.getByLabel('Medicine', { exact: true }).selectOption('med_dolo650');
  await page.getByLabel('Batch number').fill('BROWSER-TEST');
  await page.getByLabel('Expiry date', { exact: true }).fill('2098-01-31');
  await page.getByLabel('Purchase rate (₹ per billed unit)').fill('24');
  await page.getByLabel('Printed MRP (₹ per pack)').fill('34');
  await page.getByLabel('Selling price (₹ per pack)').fill('32');
  await page.getByLabel('Invoice GST (%)').fill('12');
  await page.getByLabel('Rack section 1').selectOption('A-01-01');
  await page.getByLabel('Paid quantity').fill('10');
  await page.getByLabel('Free quantity').fill('1');
  await page.getByRole('button', { name: 'Save line', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm receipt' }).click();
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem('medstock_pharmacy_demo_v1')!).purchases[0].invoiceNumber ===
      'UI-CHECK-1',
  );
  return page.evaluate(
    () => JSON.parse(localStorage.getItem('medstock_pharmacy_demo_v1')!).purchases[0],
  );
}
