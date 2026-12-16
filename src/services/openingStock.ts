import type { OpeningStockEntry } from '@/types/pharmacy';

export function readOpeningStock(fields: FormData): Omit<OpeningStockEntry, 'medicineId'> {
  const read = (key: string) => String(fields.get(key) ?? '').trim();
  const batchId = read('batchId');
  const monthOnly = fields.has('monthOnly');
  const expiry = read('expiry');
  const [year, month] = expiry.split('-').map(Number);
  const expiryDate = monthOnly && expiry ? `${expiry}-${new Date(year, month, 0).getDate()}` : expiry;
  const entry: Omit<OpeningStockEntry, 'medicineId'> = {
    sectionCode: read('section'),
    quantityBaseUnits: Number(read('quantity')),
    batch: batchId
      ? { id: batchId }
      : {
          batchNumber: read('batchNumber'),
          expiryDate,
          expiryMonth: monthOnly ? expiry : undefined,
          manufactureDate: read('manufactured') || undefined,
          mrpPaisePerPack: Math.round(Number(read('mrp')) * 100),
          saleRatePaisePerPack: Math.round(Number(read('saleRate')) * 100),
          purchaseRatePaisePerPack: Math.round(Number(read('cost')) * 100),
        },
  };

  if ('batchNumber' in entry.batch) {
    if (!entry.batch.batchNumber) throw Error('Enter a batch number.');
    if (entry.batch.saleRatePaisePerPack > entry.batch.mrpPaisePerPack)
      throw Error('Selling price exceeds MRP');
    if (entry.batch.manufactureDate && entry.batch.manufactureDate > entry.batch.expiryDate)
      throw Error('Manufactured after expiry');
  }
  return entry;
}
