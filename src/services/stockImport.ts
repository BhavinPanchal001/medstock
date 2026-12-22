import { getAllSections } from '@/services/pharmacySelectors';
import type { Medicine, OpeningStockEntry, PharmacyDatabaseSnapshot } from '@/types/pharmacy';

export interface StockImportEntry {
  row: number;
  medicine: Omit<Medicine, 'id' | 'storeId'>;
  opening?: Omit<OpeningStockEntry, 'medicineId'>;
}

export interface StockImportRow {
  row: number;
  name: string;
  errors: string[];
  entry: StockImportEntry;
}

export const stockImportColumns = {
  brandName: 'Medicine name',
  manufacturer: 'Manufacturer',
  genericSalt: 'Generic name',
  strength: 'Strength',
  form: 'Form',
  category: 'Category',
  baseUnitLabel: 'Stock unit',
  packUnitLabel: 'Pack label',
  unitsPerPack: 'Units per pack',
  stripsPerBox: 'Packs per box',
  barcode: 'Barcode',
  hsnCode: 'HSN',
  gstPercent: 'GST %',
  minStockUnits: 'Low stock level',
  scheduleType: 'Prescription category',
  batchNumber: 'Batch number',
  expiry: 'Expiry',
  manufactured: 'Manufacturing date',
  sectionCode: 'Shelf section',
  quantity: 'Opening quantity',
  mrp: 'MRP per pack',
  saleRate: 'Selling price per pack',
  cost: 'Cost per pack',
  packOnly: 'Allow loose sales',
} as const;

const openingColumns = ['batchNumber', 'expiry', 'manufactured', 'sectionCode', 'mrp', 'saleRate', 'cost'] as const;
export const requiredStockImportColumns = ['brandName', 'manufacturer', 'form', 'baseUnitLabel', 'packUnitLabel', 'scheduleType'] as const;

type Field = keyof typeof stockImportColumns;
export type ImportCell = string | number | Date | null;
export const invalidImportCell = Symbol('invalid Excel cell');
export type StockImportCells = Partial<Record<Field, ImportCell | typeof invalidImportCell>>;

export function isBlankImportCell(value: unknown) {
  return value == null || (typeof value === 'string' && value.trim() === '');
}

function normalize(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function medicineKey(medicine: StockImportEntry['medicine']) {
  return JSON.stringify([medicine.brandName, medicine.manufacturer, medicine.strength, medicine.form].map(normalize));
}

export function stockImportConflicts(snapshot: PharmacyDatabaseSnapshot, entries: StockImportEntry[]) {
  const shelves = new Set(getAllSections(snapshot.racks).map(({ code }) => code));
  const savedKeys = new Set(snapshot.medicines.map(medicineKey));
  const savedBarcodes = new Set(snapshot.medicines.map((medicine) => normalize(medicine.barcode || '')).filter(Boolean));
  const keyRows = new Map<string, number>();
  const barcodeRows = new Map<string, number>();
  const errors = new Map<number, string[]>();

  for (const { row, medicine, opening } of entries) {
    const problems: string[] = [];
    const key = medicineKey(medicine);
    const barcode = normalize(medicine.barcode);
    const firstRow = keyRows.get(key);
    const barcodeRow = barcodeRows.get(barcode);

    if (firstRow !== undefined) problems.push('This medicine also appears on row ' + firstRow + '.');
    if (barcodeRow !== undefined) problems.push('This barcode also appears on row ' + barcodeRow + '.');
    if (savedKeys.has(key)) problems.push('This medicine already exists in Stock.');
    if (savedBarcodes.has(barcode)) problems.push('This barcode is already in use.');
    if (opening && opening.sectionCode !== 'UNASSIGNED' && !shelves.has(opening.sectionCode)) problems.push('Unknown shelf section ' + opening.sectionCode + '.');

    if (firstRow === undefined) keyRows.set(key, row);
    if (barcode && barcodeRow === undefined) barcodeRows.set(barcode, row);
    if (problems.length) errors.set(row, problems);
  }

  return errors;
}

function parseDate(value: StockImportCells[Field], allowMonth: boolean) {
  const iso = value instanceof Date && Number.isFinite(value.getTime()) && value.getTime() % 86_400_000 === 0
    ? value.toISOString().slice(0, 10)
    : typeof value === 'string' ? value.trim() : '';
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?$/.test(iso)) return;
  if (allowMonth && iso.length === 7) {
    const [year, month] = iso.split('-').map(Number);
    return { date: iso + '-' + new Date(Date.UTC(year, month, 0)).getUTCDate(), month: iso };
  }
  if (iso.length === 10 && new Date(iso).toISOString().slice(0, 10) === iso) return { date: iso };
}

export function parseStockImportRow(row: number, cells: StockImportCells, initialErrors: string[]): StockImportRow {
  const errors = [...initialErrors];
  function readText(field: Field, required = false, identifier = false) {
    const value = cells[field];
    if (isBlankImportCell(value)) {
      if (required) errors.push(stockImportColumns[field] + ' is required.');
      return '';
    }
    if (typeof value === 'string') {
      if (value.normalize('NFKC').trim().length > 250) errors.push(stockImportColumns[field] + ' exceeds 250 characters.');
      return value.trim();
    }
    if (identifier && typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < 1e15) return String(value);
    errors.push(stockImportColumns[field] + ' must be text.');
    return '';
  }

  function readNumber(field: Field, { min = 0, max = Infinity, scale = 1, fallback }: {
    min?: number;
    max?: number;
    scale?: number;
    fallback?: number;
  } = {}) {
    const value = cells[field];
    if (isBlankImportCell(value)) {
      if (fallback !== undefined) return fallback;
      errors.push(stockImportColumns[field] + ' is required.');
      return 0;
    }
    const number = typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()))
      ? Number(value) : NaN;
    const scaled = Math.round(number * scale);
    if (!Number.isSafeInteger(scaled) || number !== scaled / scale || number < min || number > max) {
      const precision = scale === 1 ? 'a whole number' : 'a number with up to two decimal places';
      errors.push(stockImportColumns[field] + ' must be ' + precision + ' from ' + min +
        (Number.isFinite(max) ? ' to ' + max + '.' : ' upwards.'));
      return 0;
    }
    return number;
  }

  const prescription = readText('scheduleType', true).toUpperCase();
  if (prescription && prescription !== 'OTC' && prescription !== 'H' && prescription !== 'H1') {
    errors.push('Prescription category must be OTC, H or H1.');
  }
  const allowLoose = readText('packOnly').toLowerCase();
  if (allowLoose && !['yes', 'no'].includes(allowLoose)) {
    errors.push('Allow loose sales must be Yes or No. Leave blank for Yes.');
  }
  const medicine: StockImportEntry['medicine'] = {
    packOnly: allowLoose === 'no',
    brandName: readText('brandName', true),
    manufacturer: readText('manufacturer', true),
    genericSalt: readText('genericSalt'),
    strength: readText('strength'),
    form: readText('form', true),
    category: readText('category') || 'Other',
    baseUnitLabel: readText('baseUnitLabel', true),
    packUnitLabel: readText('packUnitLabel', true),
    unitsPerPack: readNumber('unitsPerPack', { min: 1, max: 100000, fallback: 1 }),
    stripsPerBox: readNumber('stripsPerBox', { min: 1, max: 100000, fallback: 1 }),
    barcode: readText('barcode', false, true),
    hsnCode: readText('hsnCode', false, true),
    gstPercent: readNumber('gstPercent', { max: 100, scale: 100, fallback: 0 }),
    minStockUnits: readNumber('minStockUnits', { max: 10000000, fallback: 0 }),
    scheduleType: prescription as Medicine['scheduleType'],
  };

  const hasBatch = openingColumns.some((field) => !isBlankImportCell(cells[field]));
  const quantity = readNumber('quantity', { max: 10000000, ...(hasBatch ? { min: 1 } : { fallback: 0 }) });
  let opening: StockImportEntry['opening'];
  if (hasBatch || quantity > 0) {
    const batchNumber = readText('batchNumber', true, true);
    const sectionCode = readText('sectionCode').toUpperCase() || 'UNASSIGNED';
    const expiry = parseDate(cells.expiry, true);
    const manufacture = parseDate(cells.manufactured, false);
    if (!expiry) errors.push('Expiry must be an Excel date or use YYYY-MM-DD or YYYY-MM.');
    if (!manufacture && !isBlankImportCell(cells.manufactured)) {
      errors.push('Manufacturing date must be an Excel date or use YYYY-MM-DD.');
    }
    if (manufacture && expiry && manufacture.date > expiry.date) {
      errors.push('Manufacturing date must be on or before expiry.');
    }
    const mrp = readNumber('mrp', { min: 0.01, max: 10000000, scale: 100 });
    const saleRate = readNumber('saleRate', { min: 0.01, max: 10000000, scale: 100 });
    const cost = readNumber('cost', { max: 10000000, scale: 100, fallback: 0 });
    if (mrp > 0 && saleRate > mrp) errors.push('Selling price per pack must be within MRP.');
    opening = {
      quantityBaseUnits: quantity,
      sectionCode,
      batch: {
        batchNumber, expiryDate: expiry?.date ?? '', expiryMonth: expiry?.month, manufactureDate: manufacture?.date,
        mrpPaisePerPack: Math.round(mrp * 100),
        saleRatePaisePerPack: Math.round(saleRate * 100),
        purchaseRatePaisePerPack: Math.round(cost * 100),
      },
    };
  }

  return { row, name: medicine.brandName, errors, entry: { row, medicine, opening } };
}
