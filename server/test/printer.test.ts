import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { escPos, receiptText, type Receipt } from '../../src/utils/receipt.ts';
import { networkPrinter, printJob, sendReceipt } from '../src/printer.ts';

const receipt: Receipt = {
  settings: { thermalPaperWidth: '58mm', printGstBreakup: true },
  profile: {
    storeId: 'store',
    name: 'Demo',
    address: 'A'.repeat(99),
    phone: '',
    tagline: '',
    gstin: 'GST123',
    drugLicenceNo: 'DL123',
  },
};

test('receipt widths, GST, control codes and direct print character set', () => {
  for (const width of ['58mm', '80mm'] as const) {
    const text = receiptText({
      ...receipt,
      settings: { thermalPaperWidth: width, printGstBreakup: width === '80mm' },
    });
    assert.equal(Math.max(...text.split('\n').map((line) => line.length)), width === '58mm' ? 32 : 48);
    assert.equal(text.includes('GST included'), width === '80mm');
    assert.match(text, /TOTAL INR +21\.00/);
  }
  assert(
    !receiptText({ ...receipt, profile: { ...receipt.profile, name: 'Hi\x1b@' } }).includes('\x1b'),
  );
  assert.throws(
    () => escPos({ ...receipt, profile: { ...receipt.profile, name: 'ગુજરાતી' } }),
    /browser printing/,
  );
  assert(!printJob.safeParse({ testWidth: '58mm', host: 'localhost' }).success);
});

test('network printer receives one complete ESC/POS job', async (t) => {
  const printer = createServer();
  printer.listen(0, '127.0.0.1');
  await once(printer, 'listening');
  t.after(() => {
    printer.close();
  });
  const address = printer.address();
  assert(address && typeof address === 'object');
  const previous = { ...process.env };
  t.after(() => {
    process.env = previous;
  });
  process.env.MEDSTOCK_PRINTER_STORE_A_IP = '127.0.0.1';
  process.env.MEDSTOCK_PRINTER_STORE_A_PORT = String(address.port);
  const data: Buffer[] = [];
  const done = new Promise<void>((resolve) =>
    printer.on('connection', (client) => {
      client.on('data', (chunk) => data.push(chunk));
      client.on('end', () => resolve());
    }),
  );
  delete process.env.MEDSTOCK_PRINTER_STORE_B_IP;
  assert.equal(networkPrinter('store-b'), null);
  await sendReceipt(receipt, 'store-a');
  await done;
  assert.deepEqual(Buffer.concat(data), Buffer.from(escPos(receipt)));
});
