import type {
  BatchLocation,
  Medicine,
  MedicineBatch,
  PharmacyDatabaseSnapshot,
  Rack,
  RackSection,
} from '@/types/pharmacy';
import { daysUntilExpiry, isBatchExpired, isSameDay } from '@/utils/formatters';

export const REVIEW_SECTION = 'C-02-01';

export function getAllSections(racks: Rack[]): RackSection[] {
  const sections: RackSection[] = [];
  for (const rack of racks) {
    for (let s = 1; s <= rack.shelves; s++) {
      for (let sec = 1; sec <= rack.sectionsPerShelf; sec++) {
        const code = `${rack.code}-${s.toString().padStart(2, '0')}-${sec
          .toString()
          .padStart(2, '0')}`;
        sections.push({
          code,
          rackCode: rack.code,
          shelf: s,
          section: sec,
          label: code === REVIEW_SECTION ? 'Quarantine / Returns review' : `Shelf ${s} • Sec ${sec}`,
        });
      }
    }
  }
  return sections;
}

export function getTotalAvailableUnits(
  snapshot: PharmacyDatabaseSnapshot,
  medicineId: string,
  refDate = new Date(),
): number {
  const batchMap = new Map(snapshot.batches.map((b) => [b.id, b]));
  let total = 0;
  for (const loc of snapshot.locations) {
    if (loc.medicineId !== medicineId || loc.quantityBaseUnits <= 0 || loc.sectionCode === REVIEW_SECTION) continue;
    const b = batchMap.get(loc.batchId);
    if (b && !b.isQuarantined && !b.returnedToSupplier && !isBatchExpired(b, refDate)) {
      total += loc.quantityBaseUnits;
    }
  }
  return total;
}

export function getTotalPhysicalUnits(
  snapshot: PharmacyDatabaseSnapshot,
  medicineId: string,
): number {
  return snapshot.locations
    .filter((l) => l.medicineId === medicineId)
    .reduce((sum, l) => sum + l.quantityBaseUnits, 0);
}

export function getEligibleBatchOptions(
  snapshot: PharmacyDatabaseSnapshot,
  medicineId: string,
  refDate = new Date(),
): Array<{ batch: MedicineBatch; location: BatchLocation }> {
  const batchMap = new Map(snapshot.batches.map((b) => [b.id, b]));
  const options: Array<{ batch: MedicineBatch; location: BatchLocation }> = [];
  for (const loc of snapshot.locations) {
    if (loc.medicineId !== medicineId || loc.quantityBaseUnits <= 0 || loc.sectionCode === REVIEW_SECTION) continue;
    const b = batchMap.get(loc.batchId);
    if (!b || b.isQuarantined || b.returnedToSupplier || isBatchExpired(b, refDate)) continue;
    options.push({ batch: b, location: loc });
  }
  // FEFO: earliest expiry first
  options.sort(
    (a, b) => a.batch.expiryDate.localeCompare(b.batch.expiryDate) ||
      a.batch.id.localeCompare(b.batch.id) || a.location.sectionCode.localeCompare(b.location.sectionCode),
  );
  return options;
}

export function getTodaySalesPaise(snapshot: PharmacyDatabaseSnapshot, refDate = new Date()): number {
  return snapshot.sales
    .filter((s) => (!s.isReturned || s.returns?.length) && isSameDay(s.createdAt, refDate))
    .reduce((sum, s) => sum + s.totalPaise, 0) - snapshot.sales.flatMap(s => s.returns ?? [])
    .filter(r => isSameDay(r.createdAt, refDate)).reduce((sum,r) => sum + r.amountPaise, 0);
}

export function getTodayGrossProfitPaise(
  snapshot: PharmacyDatabaseSnapshot,
  refDate = new Date(),
): number {
  return snapshot.sales
    .filter((s) => (!s.isReturned || s.returns?.length) && isSameDay(s.createdAt, refDate))
    .reduce((sum, s) => sum + (s.totalPaise - s.gstPaise - s.totalCostPaise), 0) - snapshot.sales.flatMap(s => s.returns ?? [])
    .filter(r => isSameDay(r.createdAt, refDate))
    .reduce((sum,r) => sum + r.amountPaise - r.gstPaise - r.costPaise, 0);
}

export function getLiveStockValuationPaise(snapshot: PharmacyDatabaseSnapshot): number {
  const medMap = new Map(snapshot.medicines.map((m) => [m.id, m]));
  const batchMap = new Map(snapshot.batches.map((b) => [b.id, b]));
  let total = 0;
  for (const loc of snapshot.locations) {
    if (loc.quantityBaseUnits <= 0) continue;
    const med = medMap.get(loc.medicineId);
    const batch = batchMap.get(loc.batchId);
    if (!med || !batch || batch.returnedToSupplier) continue;
    total += Math.round((loc.quantityBaseUnits * batch.purchaseRatePaisePerPack) / med.unitsPerPack);
  }
  return total;
}

export function getLowStockMedicines(
  snapshot: PharmacyDatabaseSnapshot,
  refDate = new Date(),
): Medicine[] {
  return snapshot.medicines.filter(
    (m) => getTotalAvailableUnits(snapshot, m.id, refDate) <= m.minStockUnits,
  );
}

export function getNearOrExpiredBatches(
  snapshot: PharmacyDatabaseSnapshot,
  refDate = new Date(),
): MedicineBatch[] {
  return snapshot.batches.filter((b) => {
    if (b.returnedToSupplier) return false;
    const qty = snapshot.locations
      .filter((l) => l.batchId === b.id)
      .reduce((s, l) => s + l.quantityBaseUnits, 0);
    if (qty <= 0) return false;
    return daysUntilExpiry(b.expiryDate, refDate) <= 90;
  });
}
