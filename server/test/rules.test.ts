import { test } from 'node:test';
import assert from 'node:assert/strict';
import { purchaseLineTotals, reconcilePurchaseTotals } from '../src/purchaseTotals.ts';
import {
  businessDay,
  daysUntilExpiry,
  formatDateTime,
  formatPaise,
} from '../../src/utils/formatters.ts';
import { canVisit } from '../../src/services/access.ts';
import { staff } from '../src/schema.ts';
test('Kolkata midnight, expiry and paise independent of client zone', () => {
  const before = new Date('2026-12-14T18:29:59Z'),
    midnight = new Date('2026-12-14T18:30:00Z');
  assert.equal(businessDay(before), '2026-12-14');
  assert.equal(businessDay(midnight), '2026-12-15');
  assert.equal(daysUntilExpiry('2026-12-14', before), 0);
  assert.equal(daysUntilExpiry('2026-12-14', midnight), -1);
  assert.equal(formatDateTime(midnight), '15 Dec 2026, 00:00');
  assert.equal(formatPaise(-12345678), '-₹1,23,456.78');
});
test('receipt tax rounds in paise, rejects bad discounts and reconciliation', () => {
  const line = {
    medicineId: 'sample',
    sectionCode: 'A-01-01',
    batchNumber: 'LOT',
    expiryDate: '2099-01-01',
    purchaseRatePaisePerPack: 101,
    paidPacks: 3,
    freePacks: 2,
    mrpPaisePerPack: 150,
    gstPercent: 5,
    discountPaise: 2,
  };
  assert.deepEqual(purchaseLineTotals(line), { subtotal: 301, gst: 15 });
  assert.throws(() => purchaseLineTotals({ ...line, discountPaise: 304 }));
  assert.deepEqual(reconcilePurchaseTotals(301, 15, -1, 1, { printedTotalPaise: 315 }), {
    subtotal: 301,
    gst: 15,
    total: 315,
  });
  assert.throws(() => reconcilePurchaseTotals(301, 15, 0, 1, { printedTotalPaise: 0 }));
});
test('route grants include detail routes and owner-only staff management', () => {
  const member = staff.parse({
    role: 'pharmacist',
    isActive: true,
    phone: '9000000027',
    name: 'Tester',
    permissions: {
      billing: false,
      discounts: false,
      purchases: true,
      reports: false,
      expiryReturn: true,
      inventoryAdjust: true,
      staffSettings: true,
    },
  });
  const user = { ...member, id: 'test' };
  for (const route of ['/purchases/returns', '/purchases?new=1', '/expiry', '/inventory/x', '/settings'])
    assert(canVisit(user, route));
  for (const route of ['/billing', '/reports', '/sales/invoice', '/staff'])
    assert(!canVisit(user, route));
});
