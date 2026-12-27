import { previewReturn } from './returnMath.ts';
import { randomUUID } from 'node:crypto';
import {
  check,
  integer,
  list,
  one,
  save,
  Problem,
  type Db,
  type Tables,
  type Store,
  type Purchase,
} from './db.ts';
import { eligible, move, quantity, REVIEW, validateBatch } from './inventory.ts';
import { purchaseLineTotals, reconcilePurchaseTotals } from './purchaseTotals.ts';
import { permit } from './auth.ts';
import * as s from './schema.ts';

function calculate<T>(fn: () => T) {
  try {
    return fn();
  } catch (error) {
    throw new Problem(error instanceof Error ? error.message : 'Invalid totals');
  }
}
export async function receive(db: Db, body: unknown, actorName: string) {
  const input = s.purchase.parse(body);
  const { invoiceNumber, invoiceDate, terms, dueDate, supplierId, reconciliation, roundOffPaise } =
    input;
  check(!dueDate || (terms === 'credit' && dueDate >= invoiceDate), 'Check credit terms and due date');
  const supplier = await one(db, 'suppliers', supplierId);
  const id = randomUUID();
  const items: Purchase['items'] = [];
  let base = 0,
    tax = 0;
  const costs = new Map<string, { value: number; units: number }>();
  for (const line of input.lines) {
    const med = await one(db, 'medicines', line.medicineId);
    const {
      batchNumber,
      sectionCode,
      expiryDate,
      expiryMonth,
      manufactureDate,
      paidPacks,
      freePacks,
      purchaseRatePaisePerPack,
      mrpPaisePerPack,
      gstPercent,
      discountPaise,
      invoicedUnit,
    } = line;
    const unitsPerPack = line.unitsPerInvoicedPack ?? med.unitsPerPack;
    check(
      unitsPerPack === med.unitsPerPack || unitsPerPack === med.unitsPerPack * med.stripsPerBox,
      'Expected a pack or box size',
    );
    check(
      line.printedUnitsPerInvoicedPack === undefined ||
        unitsPerPack === line.printedUnitsPerInvoicedPack,
      'Printed and selected pack sizes differ',
    );
    const totalBaseUnits = integer((paidPacks + freePacks) * unitsPerPack);
    check(totalBaseUnits > 0, 'Enter a paid or free quantity');
    integer(paidPacks * purchaseRatePaisePerPack);
    const { subtotal, gst } = calculate(() => purchaseLineTotals(line));
    base = integer(base + subtotal);
    tax = integer(tax + gst);
    const [previous] = await list(
      db,
      'batches',
      "WHERE medicine_id=$1 AND lower(data->>'batchNumber')=lower($2)",
      [med.id, batchNumber],
    );
    check(
      !previous ||
        (!previous.isQuarantined &&
          !previous.returnedToSupplier &&
          previous.expiryDate === expiryDate &&
          previous.mrpPaisePerPack === mrpPaisePerPack &&
          (!previous.manufactureDate ||
            !manufactureDate ||
            previous.manufactureDate === manufactureDate)),
      'Restricted batch or inconsistent expiry, manufacture date or MRP',
      409,
    );
    const b = {
      id: previous?.id ?? randomUUID(),
      storeId: 'store',
      medicineId: med.id,
      batchNumber,
      expiryDate,
      expiryMonth: expiryMonth ?? previous?.expiryMonth,
      manufactureDate: manufactureDate ?? previous?.manufactureDate,
      mrpPaisePerPack,
      saleRatePaisePerPack: line.saleRatePaisePerPack ?? Math.round(mrpPaisePerPack * 0.94),
      purchaseRatePaisePerPack: previous?.purchaseRatePaisePerPack ?? 0,
      gstPercent,
      supplierId,
      isQuarantined: false,
      returnedToSupplier: false,
    };
    validateBatch(b);
    const prior = costs.get(b.id);
    const before = prior?.units ?? (previous ? await quantity(db, b.id) : 0);
    const value = integer(
      (prior?.value ?? integer(before * b.purchaseRatePaisePerPack)) +
        integer(subtotal * med.unitsPerPack),
    );
    const units = integer(before + totalBaseUnits);
    costs.set(b.id, { value, units });
    b.purchaseRatePaisePerPack = Math.round(value / units);
    await save(db, 'batches', b);
    await move(db, b, sectionCode, totalBaseUnits, {
      actorName,
      type: 'purchase',
      referenceId: invoiceNumber,
      invoiceId: id,
      note: 'Received ' + paidPacks + ' + ' + freePacks,
    });
    items.push({
      medicineId: med.id,
      medicineName: med.brandName,
      batchId: b.id,
      batchNumber,
      expiryDate,
      expiryMonth,
      manufactureDate,
      invoicedUnit,
      sectionCode,
      paidPacks,
      freePacks,
      unitsPerPack,
      totalBaseUnits,
      purchaseRatePaisePerPack,
      mrpPaisePerPack,
      gstPercent,
      discountPaise,
      lineTotalPaise: integer(subtotal + gst),
    });
  }
  const totals = calculate(() =>
    reconcilePurchaseTotals(base, tax, roundOffPaise, items.length, reconciliation),
  );
  if (terms === 'credit')
    await save(db, 'suppliers', {
      ...supplier,
      outstandingPaise: integer(supplier.outstandingPaise + totals.total),
    });
  return save(db, 'purchases', {
    id,
    invoiceNumber,
    invoiceDate,
    storeId: 'store',
    supplierId,
    supplierName: supplier.name,
    terms,
    dueDate,
    items,
    subtotalPaise: totals.subtotal,
    gstPaise: totals.gst,
    totalPaise: totals.total,
    roundOffPaise,
    reconciliation,
    isReturned: false,
  });
}
export async function sell(db: Db, body: unknown, actor: Tables['staff'], store: Store) {
  const input = s.sale.parse(body);
  const { customerId, paymentMethod, discountPaise } = input;
  const customer = await one(db, 'customers', customerId);
  check(!customer.isWalkIn || paymentMethod !== 'credit', 'Credit requires a named customer');
  if (discountPaise || input.items.some((i) => i.discountPercent)) permit(actor, 'discounts');
  const invoiceNumber = store.settings.invoicePrefix + String(store.invoice_counter).padStart(4, '0');
  const id = randomUUID(),
    cashierName = actor.name;
  const items: (Tables['sales']['items'][number] & { hsnCode: string })[] = [];
  let subtotalPaise = 0,
    gstPaise = 0,
    totalCostPaise = 0;
  for (const item of input.items) {
    const { medicineId, unitType, quantity, discountPercent } = item;
    const med = await one(db, 'medicines', medicineId);
    check(!(med.packOnly && unitType === 'loose' && med.unitsPerPack > 1), 'Loose sales disabled');
    const multiplier =
      unitType === 'loose' ? 1 : med.unitsPerPack * (unitType === 'pack' ? med.stripsPerBox : 1);
    const baseUnitsDeducted = integer(quantity * multiplier);
    check(
      store.settings.autoFefoSelection || (item.batchId && item.sectionCode),
      'Select a batch and shelf',
    );
    const selected = (await eligible(db, medicineId)).find(
      ({ batch, location }) =>
        (!item.batchId || batch.id === item.batchId) &&
        (!item.sectionCode || location.sectionCode === item.sectionCode) &&
        location.quantityBaseUnits >= baseUnitsDeducted,
    );
    check(selected, 'No eligible shelf with enough stock for ' + med.brandName, 409);
    const {
      batch,
      location: { sectionCode },
    } = selected;
    const unitPricePaise = integer(
      Math.round((batch.saleRatePaisePerPack / med.unitsPerPack) * multiplier),
    );
    check(unitPricePaise > 0, 'Unit price below one paise');
    const gross = integer(unitPricePaise * quantity);
    const lineTotalPaise = gross - Math.round((gross * discountPercent) / 100);
    const lineGstPaise = Math.round((lineTotalPaise * batch.gstPercent) / (100 + batch.gstPercent));
    const lineSubtotalPaise = lineTotalPaise - lineGstPaise;
    const costPaise = integer(
      Math.round((batch.purchaseRatePaisePerPack / med.unitsPerPack) * baseUnitsDeducted),
    );
    const unitLabel =
      unitType === 'loose' ? med.baseUnitLabel : unitType === 'strip' ? med.packUnitLabel : 'Box';
    subtotalPaise = integer(subtotalPaise + lineSubtotalPaise);
    gstPaise = integer(gstPaise + lineGstPaise);
    totalCostPaise = integer(totalCostPaise + costPaise);
    await move(db, batch, sectionCode, -baseUnitsDeducted, {
      actorName: cashierName,
      type: 'sale',
      referenceId: invoiceNumber,
      invoiceId: id,
      note: 'Sale ' + quantity + ' ' + unitLabel,
    });
    items.push({
      hsnCode: med.hsnCode,
      medicineId,
      medicineName: med.brandName,
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      sectionCode,
      unitType,
      unitLabel,
      quantity,
      baseUnitsDeducted,
      unitPricePaise,
      discountPercent,
      gstPercent: batch.gstPercent,
      lineSubtotalPaise,
      lineGstPaise,
      lineTotalPaise,
      costPaise,
    });
  }
  const totalPaise = integer(subtotalPaise + gstPaise - discountPaise);
  check(totalPaise >= 0, 'Bill discount exceeds total');
  await db.query('UPDATE store SET invoice_counter=invoice_counter+1');
  await save(db, 'customers', {
    ...customer,
    totalPurchasesPaise: integer(customer.totalPurchasesPaise + totalPaise),
    creditBalancePaise: integer(
      customer.creditBalancePaise + (paymentMethod === 'credit' ? totalPaise : 0),
    ),
  });
  return save(db, 'sales', {
    id,
    invoiceNumber,
    storeId: 'store',
    customerId,
    customerName: customer.name,
    cashierName,
    paymentMethod,
    items,
    subtotalPaise,
    gstPaise,
    discountPaise,
    totalCostPaise,
    totalPaise,
    isReturned: false,
    createdAt: new Date().toISOString(),
  });
}
function returnEntry(bill: Tables['sales'] | Tables['purchases'], body: unknown, actorName: string) {
  const { reason, lines, expectedReturns } = s.invoiceReturn.parse(body);
  const count = bill.returns?.length ?? 0;
  check(!bill.isReturned, 'Invoice already returned', 409);
  check(expectedReturns === undefined || expectedReturns === count,
    'This invoice has changed. Reload and review the remaining quantities.', 409);
  // Older clients only understand returning an entire untouched invoice.
  check(lines || count === 0, 'Choose the remaining quantities in the updated returns screen.', 409);
  const result = calculate(() => previewReturn(bill, lines));
  return { ...result, id: randomUUID(), createdAt: new Date().toISOString(), actorName, reason,
    method: 'paymentMethod' in bill ? bill.paymentMethod : bill.terms, variancePaise: 0 };
}

export async function returnSale(db: Db, id: string, body: unknown, actorName: string) {
  const bill = await one(db, 'sales', id);
  const entry = returnEntry(bill, body, actorName);
  for (const line of entry.lines) {
    const item = bill.items[line.lineIndex];
    const batch = await one(db, 'batches', item.batchId);
    await move(db, batch, REVIEW, line.baseUnits, {
      actorName, type: 'saleReturn', referenceId: bill.invoiceNumber, invoiceId: id,
      returnId: entry.id, note: entry.reason,
    });
  }
  const customer = await one(db, 'customers', bill.customerId);
  await save(db, 'customers', {
    ...customer,
    totalPurchasesPaise: integer(customer.totalPurchasesPaise - entry.amountPaise),
    creditBalancePaise: integer(customer.creditBalancePaise -
      (bill.paymentMethod === 'credit' ? entry.amountPaise : 0)),
  });
  return save(db, 'sales', { ...bill, isReturned: entry.complete, returnReason: entry.reason,
    returns: [...(bill.returns ?? []), entry] });
}

export async function returnPurchase(db: Db, id: string, body: unknown, actorName: string) {
  const bill = await one(db, 'purchases', id);
  const entry = returnEntry(bill, body, actorName);
  const adjustments = new Map<string, { before: number; removed: number; cost: number }>();
  for (const line of entry.lines) {
    const item = bill.items[line.lineIndex];
    const batch = await one(db, 'batches', item.batchId);
    const change = adjustments.get(batch.id) ?? {
      before: await quantity(db, batch.id), removed: 0, cost: 0,
    };
    change.removed = integer(change.removed + line.baseUnits);
    change.cost = integer(change.cost + line.costPaise);
    adjustments.set(batch.id, change);
    await move(db, batch, item.sectionCode, -line.baseUnits, {
      actorName, type: 'purchaseReturn', referenceId: bill.invoiceNumber, invoiceId: id,
      returnId: entry.id, note: entry.reason,
    });
  }
  // Reverse the actual receipt cost once per batch, even for split shelves.
  // When stock has already been consumed, keep any unrecoverable difference
  // as a signed variance rather than assigning negative cost to remaining stock.
  for (const [batchId, change] of adjustments) {
    const batch = await one(db, 'batches', batchId);
    const med = await one(db, 'medicines', batch.medicineId);
    const remaining = change.before - change.removed;
    const oldValue = Math.round(integer(change.before * batch.purchaseRatePaisePerPack) / med.unitsPerPack);
    const target = oldValue - change.cost;
    const rate = remaining ? Math.round(integer(Math.max(0,target) * med.unitsPerPack) / remaining) : batch.purchaseRatePaisePerPack;
    const booked = Math.round(integer(rate * remaining) / med.unitsPerPack);
    entry.variancePaise = integer(entry.variancePaise + target - booked);
    await save(db, 'batches', { ...batch, purchaseRatePaisePerPack: rate });
  }
  if (bill.terms === 'credit') {
    const supplier = await one(db, 'suppliers', bill.supplierId);
    await save(db, 'suppliers', { ...supplier,
      outstandingPaise: integer(supplier.outstandingPaise - entry.amountPaise) });
  }
  return save(db, 'purchases', { ...bill, isReturned: entry.complete, returnReason: entry.reason,
    returns: [...(bill.returns ?? []), entry] });
}

export async function pay(
  db: Db,
  party: 'customer' | 'supplier',
  partyId: string,
  body: unknown,
  actorName: string,
) {
  const { amountPaise, paymentMethod } = s.settlement.parse(body);
  if (party === 'customer') {
    const c = await one(db, 'customers', partyId);
    check(amountPaise <= c.creditBalancePaise, 'Amount exceeds customer debt');
    await save(db, 'customers', { ...c, creditBalancePaise: c.creditBalancePaise - amountPaise });
  } else {
    const supplier = await one(db, 'suppliers', partyId);
    check(amountPaise <= supplier.outstandingPaise, 'Amount exceeds supplier debt');
    await save(db, 'suppliers', {
      ...supplier,
      outstandingPaise: supplier.outstandingPaise - amountPaise,
    });
  }
  return save(db, 'payments', {
    id: randomUUID(),
    party,
    partyId,
    amountPaise,
    paymentMethod,
    actorName,
    createdAt: new Date().toISOString(),
  });
}
