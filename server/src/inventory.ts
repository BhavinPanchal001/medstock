import { randomUUID } from 'node:crypto';
import { check, integer, list, one, save, type Db, type Tables } from './db.ts';
import * as s from './schema.ts';

type Batch = Tables['batches'];
export const REVIEW = 'C-02-01';
export const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
export function validateBatch(
  b: Pick<
    Batch,
    'mrpPaisePerPack' | 'saleRatePaisePerPack' | 'expiryDate' | 'manufactureDate' | 'expiryMonth'
  >,
) {
  check(!b.manufactureDate || b.manufactureDate <= b.expiryDate, 'Manufactured after expiry');
  if (b.expiryMonth) {
    const [year, month] = b.expiryMonth.split('-').map(Number);
    check(
      new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) === b.expiryDate,
      'Use the last day of the printed expiry month',
    );
  }
  check(b.saleRatePaisePerPack <= b.mrpPaisePerPack, 'Selling price exceeds MRP');
}
function validSection(rack: Tables['racks'], code: string) {
  const [a, b] = code
    .slice(rack.code.length + 1)
    .split('-')
    .map(Number);
  return (
    a >= 1 &&
    a <= rack.shelves &&
    b >= 1 &&
    b <= rack.sectionsPerShelf &&
    code === rack.code + '-' + String(a).padStart(2, '0') + '-' + String(b).padStart(2, '0')
  );
}
async function shelf(db: Db, code: string) {
  const rack = await one(db, 'racks', code.slice(0, -6));
  check(validSection(rack, code), 'Unknown rack section ' + code);
}
export async function rack(db: Db, body: unknown) {
  const r = s.rack.parse(body);
  if (r.code === 'C') check(validSection(r, REVIEW), 'Returns bin C-02-01 is required');
  const { rows } = await db.query(
    'SELECT DISTINCT section FROM locations WHERE left(section,length(section)-6)=$1',
    [r.code],
  );
  check(
    rows.every((row) => validSection(r, row.section)),
    'Cannot remove an existing stock location',
    409,
  );
  return save(db, 'racks', r);
}
export async function medicine(db: Db, body: unknown, id?: string) {
  const input = s.medicine.parse(body);
  if (id) {
    const existing = await one(db, 'medicines', id);
    if (input.unitsPerPack !== existing.unitsPerPack || input.stripsPerBox !== existing.stripsPerBox)
      check(
        !(await db.query('SELECT 1 FROM batches WHERE medicine_id=$1 LIMIT 1', [id])).rowCount,
        'Cannot change pack sizes after receiving stock',
        409,
      );
  }
  return save(db, 'medicines', { ...input, id: id ?? randomUUID(), storeId: 'store' });
}
export async function quantity(db: Db, batchId: string) {
  const {
    rows: [row],
  } = await db.query('SELECT coalesce(sum(quantity),0) AS qty FROM locations WHERE batch_id=$1', [
    batchId,
  ]);
  return integer(Number(row.qty));
}
export async function location(db: Db, batchId: string, code: string) {
  const [loc] = await list(db, 'locations', 'WHERE batch_id=$1 AND section=$2', [batchId, code]);
  return loc;
}
type Reason = {
  type: Tables['movements']['type'];
  actorName: string;
  referenceId: string;
  note: string;
  invoiceId?: string;
  returnId?: string;
  fromSectionCode?: string;
  toSectionCode?: string;
};
export async function move(db: Db, b: Batch, sectionCode: string, delta: number, reason: Reason) {
  // A late customer return is physical evidence only. Keep the supplier
  // flag, zero sellable stock and the prohibition on all other movements.
  check(!b.returnedToSupplier || (reason.type === 'saleReturn' && sectionCode === REVIEW && delta > 0), 'Batch has been returned to supplier', 409);
  const loc = await location(db, b.id, sectionCode);
  // Imported stock can be sold or moved before a physical shelf is chosen.
  if (!loc && !(reason.type === 'opening' && sectionCode === 'UNASSIGNED'))
    await shelf(db, sectionCode);
  const next = integer((loc?.quantityBaseUnits ?? 0) + delta);
  check(next >= 0, 'Insufficient stock at ' + sectionCode, 409);
  const info = { storeId: 'store', batchId: b.id, medicineId: b.medicineId, sectionCode };
  if (delta !== 0)
    await save(db, 'locations', { ...info, id: loc?.id ?? randomUUID(), quantityBaseUnits: next });
  return save(db, 'movements', {
    ...reason,
    ...info,
    id: randomUUID(),
    quantityDeltaBaseUnits: delta,
    createdAt: new Date().toISOString(),
  });
}
export async function opening(db: Db, body: unknown, actorName: string) {
  const input = s.opening.parse(body);
  const med = await one(db, 'medicines', input.medicineId);
  let b: Batch;
  if ('id' in input.batch) {
    b = await one(db, 'batches', input.batch.id);
    check(b.medicineId === med.id && !b.isQuarantined, 'Select a current matching batch');
  } else {
    validateBatch(input.batch);
    b = await save(db, 'batches', {
      ...input.batch,
      id: randomUUID(),
      storeId: 'store',
      medicineId: med.id,
      gstPercent: med.gstPercent,
      supplierId: '',
      isQuarantined: false,
      returnedToSupplier: false,
    });
  }
  await move(db, b, input.sectionCode, input.quantityBaseUnits, {
    actorName,
    type: 'opening',
    referenceId: 'OPENING',
    note: 'Opening stock',
  });
  return b;
}
export async function importItems(db: Db, body: unknown, actorName: string) {
  const { entries } = s.imports.parse(body);
  const ids = [];
  for (const entry of entries) {
    const item = await medicine(db, entry.medicine);
    if (entry.opening) await opening(db, { ...entry.opening, medicineId: item.id }, actorName);
    ids.push({ row: entry.row, medicineId: item.id });
  }
  return ids;
}
export async function adjust(db: Db, body: unknown, actorName: string) {
  const input = s.adjust.parse(body);
  const batch = await one(db, 'batches', input.batchId);
  const loc = await location(db, batch.id, input.sectionCode);
  check(loc, 'Stock location missing', 404);
  check(
    input.expectedQuantityBaseUnits === undefined ||
      input.expectedQuantityBaseUnits === loc.quantityBaseUnits,
    'Shelf balance changed',
    409,
  );
  return move(db, batch, input.sectionCode, input.newQuantityBaseUnits - loc.quantityBaseUnits, {
    actorName,
    referenceId: 'ADJ',
    note: input.reason,
    type: 'adjustment',
  });
}
export async function transfer(db: Db, body: unknown, actorName: string) {
  const { batchId, fromSectionCode, toSectionCode, quantityBaseUnits } = s.transfer.parse(body);
  check(fromSectionCode !== toSectionCode, 'Choose a different destination');
  const b = await one(db, 'batches', batchId);
  const reason: Reason = {
    type: 'transfer',
    actorName,
    referenceId: randomUUID(),
    fromSectionCode,
    toSectionCode,
    note: fromSectionCode + ' → ' + toSectionCode,
  };
  await move(db, b, fromSectionCode, -quantityBaseUnits, reason);
  return move(db, b, toSectionCode, quantityBaseUnits, reason);
}
export async function restrictBatch(
  db: Db,
  id: string,
  body: unknown,
  actorName: string,
  sendBack = false,
) {
  const { reason } = s.reason.parse(body);
  const b = await one(db, 'batches', id);
  check(!b.returnedToSupplier, 'Already returned', 409);
  const locations = await list(db, 'locations', 'WHERE batch_id=$1 AND quantity>0', [id]);
  check(locations.length, 'No remaining stock', 409);
  if (sendBack) {
    const days = (Date.parse(b.expiryDate) - Date.parse(today())) / 86400000;
    check(b.isQuarantined || days <= 90, 'Select near-expiry or quarantined stock');
    for (const loc of locations)
      await move(db, b, loc.sectionCode, -loc.quantityBaseUnits, {
        type: 'purchaseReturn',
        actorName,
        referenceId: 'EXP-RET',
        note: reason,
      });
  } else {
    check(!b.isQuarantined, 'Already quarantined', 409);
    await move(db, b, locations[0].sectionCode, 0, {
      type: 'quarantine',
      actorName,
      referenceId: 'EXP-Q',
      note: reason,
    });
  }
  return save(db, 'batches', {
    ...b,
    isQuarantined: true,
    quarantineReason: reason,
    returnedToSupplier: sendBack,
  });
}
export async function eligible(db: Db, medicineId: string) {
  const { rows } = await db.query(
    `SELECT b.data AS batch,l.data AS location FROM batches b JOIN locations l ON b.id=l.batch_id
 WHERE b.medicine_id=$1 AND l.quantity>0 AND l.section<>$2 AND b.data->>'expiryDate'>=$3
 AND NOT (b.data->>'isQuarantined')::boolean AND NOT (b.data->>'returnedToSupplier')::boolean
 ORDER BY b.data->>'expiryDate',b.id,l.section`,
    [medicineId, REVIEW, today()],
  );
  return rows as { batch: Batch; location: Tables['locations'] }[];
}
