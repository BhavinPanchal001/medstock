import { list, check, integer, type Db, type Tables } from './db.ts';
import { today, REVIEW } from './inventory.ts';
import { day } from './schema.ts';

const dateOf = (timestamp: string) =>
  new Date(Date.parse(timestamp) + 330 * 60000).toISOString().slice(0, 10);
function sum<T>(rows: T[], field: (r: T) => number) {
  return rows.reduce((a, r) => integer(a + field(r)), 0);
}
export async function inventory(db: Db) {
  const medicines = await list(db, 'medicines');
  const locations = await list(db, 'locations');
  const batches = await list(db, 'batches');
  const byId = new Map(batches.map((b) => [b.id, b]));
  const stocks = new Map(
    medicines.map((m) => [m.id, { medicine: m, available: 0, physical: 0, valuationPaise: 0 }]),
  );
  const quantities = new Map<string, number>();
  const now = today();
  for (const loc of locations) {
    const batch = byId.get(loc.batchId)!;
    const row = stocks.get(batch.medicineId)!;
    const n = loc.quantityBaseUnits;
    row.physical += n;
    quantities.set(batch.id, (quantities.get(batch.id) ?? 0) + n);
    if (!batch.returnedToSupplier)
      row.valuationPaise += Math.round((n * batch.purchaseRatePaisePerPack) / row.medicine.unitsPerPack);
    if (
      !batch.isQuarantined &&
      !batch.returnedToSupplier &&
      batch.expiryDate >= now &&
      loc.sectionCode !== REVIEW
    )
      row.available += n;
  }
  const expiry = batches
    .flatMap((b) => {
      const days = (Date.parse(b.expiryDate) - Date.parse(now)) / 86400000;
      const quantity = quantities.get(b.id) ?? 0;
      if (days > 90 || quantity === 0 || b.returnedToSupplier) return [];
      return [
        {
          ...b,
          days,
          quantity,
          bucket:
            days < 0 ? 'expired' : days <= 30 ? 'within30' : days <= 60 ? 'days31to60' : 'days61to90',
        },
      ];
    })
    .sort((a, b) => a.days - b.days);
  const stock = [...stocks.values()];
  return {
    stock,
    lowStock: stock.filter((r) => r.available <= r.medicine.minStockUnits),
    expiry,
    valuationPaise: sum(stock, (r) => r.valuationPaise),
  };
}
export async function reports(db: Db, query: Record<string, unknown>) {
  const from = day.parse(query.from ?? '0001-01-01'),
    to = day.parse(query.to ?? '9999-12-31');
  check(from <= to, 'Invalid date range');
  const inv = await inventory(db);
  // Undated legacy returns retain their old net treatment. Never invent a
  // posting date. New reversals are separate signed entries on the IST day.
  const issued = (await list(db, 'sales', 'ORDER BY seq DESC')).filter(i => !i.isReturned || i.returns?.length);
  const received = (await list(db, 'purchases', 'ORDER BY seq DESC')).filter(i => !i.isReturned || i.returns?.length);
  const refunds = issued.flatMap(bill => (bill.returns ?? []).map(entry => ({
    ...bill, createdAt: entry.createdAt, totalPaise: -entry.amountPaise,
    gstPaise: -entry.gstPaise, totalCostPaise: -entry.costPaise,
    items: entry.lines.map(l => ({ ...bill.items[l.lineIndex],
      lineSubtotalPaise: -l.taxablePaise, lineGstPaise: -l.gstPaise, baseUnitsDeducted: -l.baseUnits })),
  })));
  const credits = received.flatMap(bill => (bill.returns ?? []).map(entry => ({
    terms: bill.terms, invoiceDate: dateOf(entry.createdAt), totalPaise: -entry.amountPaise,
    gstPaise: -entry.gstPaise, variancePaise: entry.variancePaise,
  })));
  const sales = [...issued, ...refunds];
  const purchases = [...received, ...credits];
  const inRange = (d: string) => d >= from && d <= to;
  const period = sales.filter((i) => inRange(dateOf(i.createdAt)));
  const receipts = purchases.filter((i) => inRange(i.invoiceDate));
  const expenses = (await list(db, 'expenses')).filter((e) => inRange(e.date.slice(0, 10)));
  const payments = (await list(db, 'payments')).filter((e) => inRange(dateOf(e.createdAt)));
  const now = today();
  const days = Array.from({ length: 7 }, (_, i) =>
    new Date(Date.parse(now) - (6 - i) * 86400000).toISOString().slice(0, 10),
  );
  const daily = days.map((date) => {
    const bills = sales.filter((i) => dateOf(i.createdAt) === date);
    return {
      date,
      count: issued.filter(i => dateOf(i.createdAt) === date).length,
      salesPaise: sum(bills, (i) => i.totalPaise),
      profitPaise: sum(bills, (i) => i.totalPaise - i.gstPaise - i.totalCostPaise),
    };
  });
  const units = new Map<string, number>();
  const hsn = new Map<
    string,
    { hsnCode: string; gstPercent: number; taxablePaise: number; gstPaise: number }
  >();
  const byMethod = { cash: 0, upi: 0, credit: 0, card: 0 };
  for (const bill of period) {
    byMethod[bill.paymentMethod] += bill.totalPaise;
    for (const line of bill.items) {
      const code = (line as Tables['sales']['items'][number] & { hsnCode?: string }).hsnCode ?? '';
      const key = code + '|' + line.gstPercent;
      const row = hsn.get(key) ?? {
        hsnCode: code,
        gstPercent: line.gstPercent,
        taxablePaise: 0,
        gstPaise: 0,
      };
      row.taxablePaise += line.lineSubtotalPaise;
      row.gstPaise += line.lineGstPaise;
      hsn.set(key, row);
      units.set(line.medicineId, (units.get(line.medicineId) ?? 0) + line.baseUnitsDeducted);
    }
  }
  const movement = inv.stock
    .map(({ medicine }) => ({
      medicineId: medicine.id,
      brandName: medicine.brandName,
      unitsSold: units.get(medicine.id) ?? 0,
    }))
    .sort((a, b) => b.unitsSold - a.unitsSold);
  const receivablesPaise = sum(await list(db, 'customers'), (c) => c.creditBalancePaise);
  const payablesPaise = sum(await list(db, 'suppliers'), (p) => p.outstandingPaise);
  const expensePaise = sum(expenses, (e) => e.amountPaise);
  const cashBalancePaise =
    byMethod.cash -
    sum(
      expenses.filter((e) => e.paymentMethod === 'cash'),
      (e) => e.amountPaise,
    ) -
    sum(
      receipts.filter((p) => p.terms === 'cash'),
      (p) => p.totalPaise,
    ) +
    sum(
      payments.filter((p) => p.paymentMethod === 'cash'),
      (p) => (p.party === 'supplier' ? -p.amountPaise : p.amountPaise),
    );
  return {
    ...inv,
    daily,
    today: daily[6],
    recentSales: issued.slice(0, 5),
    movement,
    byMethod,
    hsn: [...hsn.values()],
    receivablesPaise,
    payablesPaise,
    expensePaise,
    cashBalancePaise,
    salesCount: issued.filter(i => inRange(dateOf(i.createdAt))).length,
    salesReturnsPaise: -sum(refunds.filter(i => inRange(dateOf(i.createdAt))), i => i.totalPaise),
    purchaseReturnsPaise: -sum(credits.filter(i => inRange(i.invoiceDate)), i => i.totalPaise),
    purchaseVariancePaise: sum(credits.filter(i => inRange(i.invoiceDate)), i => i.variancePaise),
    purchasesCount: received.filter(i => inRange(i.invoiceDate)).length,
    salesPaise: sum(period, (i) => i.totalPaise),
    profitPaise: sum(period, (i) => i.totalPaise - i.gstPaise - i.totalCostPaise),
    salesGstPaise: sum(period, (i) => i.gstPaise),
    purchasesPaise: sum(receipts, (i) => i.totalPaise),
    purchaseGstPaise: sum(receipts, (i) => i.gstPaise),
  };
}
