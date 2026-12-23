import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanAmount, scanExpiry } from '../src/scanFields.ts';
import { scanBill } from '../src/scan.ts';
import { parsePurchaseBillText, type ScannedPurchaseBill } from '../../src/services/purchaseBillText.ts';
import { lineWarnings, quantityWarning } from '../../src/services/scanReview.ts';

test('normalizes unambiguous invoice dates and monetary fields without guessing malformed values', () => {
  for (const value of ['7/29', '07-2029', '2029-07', '07 / 29', '2029.7'])
    assert.equal(scanExpiry(value), '2029-07');
  for (const bad of ['13/29', '07/2S', '2029-00', '31/12/2029']) assert.equal(scanExpiry(bad), '');
  assert.equal(scanAmount('₹1,23,456.70'), '123456.70');
  assert.equal(scanAmount('Rs. 1,250.75'), '1250.75');
  assert.equal(scanAmount('17,50'), '17.50');
  for (const bad of ['1.2.3', '1,23.50', '12a', '-9', '1e4', '9.999']) assert.equal(scanAmount(bad), '');
});

test('local Parita rows retain fields independently of expiry recognition', () => {
  for (const expiry of ['12/30', '12/3O', '']) {
    const bill = parsePurchaseBillText(
      'Parita Distributors\n1 30049000 TRIAL TAB 35.00 10T 2.0 0.0 35.00 XX12345 ' +
        expiry +
        ' 25.00 2.0 0.00 49.00 5 50.00',
    );
    const [row] = bill.lines;
    assert.deepEqual(
      [row.description, row.paid, row.rate, row.mrp, row.batch],
      ['TRIAL TAB', '2', '25.00', '35.00', 'XX12345'],
    );
    assert.equal(row.expiry, expiry === '12/30' ? '2030-12' : '');
    assert.equal(row.discount, '1.00');
    assert.equal(lineWarnings(row).length, row.expiry ? 0 : 1);
    assert.match(lineWarnings({ ...row, paid: '3' }).join(' '), /Quantity/);
    assert.match(quantityWarning({ ...bill, printedQuantity: '4' }), /missing or duplicate/);
    assert.equal(quantityWarning({ ...bill, printedQuantity: '4' }, 2), '');
  }
});

test('Gemini preserves six separate rows and isolates invalid fields', async (t) => {
  const lines = Array.from({ length: 6 }, (_, i) => ({
    description: 'Test ' + i,
    batch: '00' + i + 'Z',
    expiry: i === 2 ? '19/30' : '09/30',
    rate: i === 3 ? 'unreadable' : '₹12.75',
    paid: i + 1,
    free: '0',
    mrp: '1,234.56',
    gst: '5%',
    discountPercent: '2%',
  }));
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options: RequestInit) => {
    const request = JSON.parse(String(options.body));
    assert.equal(request.store, false);
    assert.equal(request.input[1].data, Buffer.from('fixture').toString('base64'));
    return Response.json({
      status: 'completed',
      steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ lines }) }] }],
    });
  });
  const result = await scanBill('fixture', 'image/jpeg', Buffer.from('fixture'), (status, data) => ({
    status,
    data,
  }));
  assert.equal(result.status, 200);
  const bill = result.data as ScannedPurchaseBill;
  assert.equal(bill.lines.length, 6);
  bill.lines.forEach((row, i) =>
    assert.deepEqual(
      [row.expiry, row.batch, row.paid, row.rate, row.mrp, row.gst, row.discountPercent],
      [i === 2 ? '' : '2030-09', '00' + i + 'Z', String(i + 1), i === 3 ? '' : '12.75', '1234.56', '5', '2'],
    ),
  );
});
