import { createInitialSnapshot } from '../../src/mock/seedData.ts';
import { connect, migrate, save, store, transaction, check } from './db.ts';

// Opt-in CLI only. Do not expose reset or sample data creation over HTTP.
const pool = connect();
try {
  await migrate(pool);
  await transaction(pool, true, async (db) => {
    await store(db, true);
    const {
      rows: [row],
    } = await db.query(`SELECT EXISTS(
 SELECT 1 FROM medicines UNION ALL SELECT 1 FROM audit UNION ALL SELECT 1 FROM suppliers
 UNION ALL SELECT 1 FROM customers WHERE id<>'walk-in'
 UNION ALL SELECT 1 FROM expenses) AS populated`);
    check(!row.populated, 'Demo data requires an unused database');
    const demo = createInitialSnapshot();
    const storeId = 'store';
    await db.query('UPDATE store SET profile=$1,settings=$2,invoice_counter=$3', [
      { ...demo.storeProfile, storeId },
      demo.settings,
      demo.invoiceCounter,
    ]);
    for (const r of demo.racks) await save(db, 'racks', r);
    for (const s of demo.suppliers) await save(db, 'suppliers', { ...s, storeId, alias: '' });
    for (const c of demo.customers)
      await save(db, 'customers', { ...c, storeId, id: c.isWalkIn ? 'walk-in' : c.id });
    for (const m of demo.medicines) await save(db, 'medicines', { ...m, storeId, packOnly: false });
    for (const b of demo.batches)
      await save(db, 'batches', { ...b, storeId, expiryDate: b.expiryDate.slice(0, 10) });
    for (const l of demo.locations) await save(db, 'locations', { ...l, storeId });
    for (const m of demo.movements.reverse()) await save(db, 'movements', { ...m, storeId });
    for (const e of demo.expenses.reverse())
      await save(db, 'expenses', { ...e, storeId, date: e.date.slice(0, 10) });
    for (const p of demo.purchases.reverse())
      await save(db, 'purchases', {
        ...p,
        storeId,
        terms: 'credit',
        invoiceDate: p.invoiceDate.slice(0, 10),
      });
    for (const sale of demo.sales.reverse())
      await save(db, 'sales', {
        ...sale,
        storeId,
        customerId: sale.customerId === 'cust_walkin' ? 'walk-in' : sale.customerId,
        items: sale.items.map((i) => ({
          ...i,
          hsnCode: demo.medicines.find((m) => m.id === i.medicineId)?.hsnCode ?? '',
        })),
      });
  });
  console.log('Loaded MedStock sample data');
} finally {
  await pool.end();
}
