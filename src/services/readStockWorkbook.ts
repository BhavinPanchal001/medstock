import {
  invalidImportCell, isBlankImportCell, parseStockImportRow, requiredStockImportColumns, stockImportColumns,
  type StockImportCells, type StockImportRow,
} from './stockImport';
import type { CellObject, WorkBook } from 'xlsx';

type Field = keyof typeof stockImportColumns;
const headers = new Map(Object.entries(stockImportColumns).map(([field, label]) => [label.toLowerCase(), field as Field]));
headers.set('purchase price per pack', 'cost');
const MAX_ROWS = 1000;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

export async function readStockWorkbook(file: File): Promise<StockImportRow[]> {
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Choose an Excel .xlsx workbook.');
  if (file.size > MAX_FILE_BYTES) throw new Error('Choose a workbook of 5 MB or less.');

  const { read, utils } = await import('xlsx');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let workbook: WorkBook;
  try {
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('Expected an Excel ZIP workbook.');
    workbook = read(bytes, { sheets: 'Items', cellDates: true, cellNF: true, cellHTML: false, sheetStubs: true });
  } catch {
    throw new Error('This workbook could not be read. Open it in Excel and save it as an unprotected .xlsx file.');
  }

  const sheet = workbook.Sheets.Items;
  if (!sheet) throw new Error('The workbook needs a worksheet named Items. Use the starter workbook.');

  const columns = new Map<number, Field>();
  const seen = new Set<Field>();
  const data = new Map<number, { cells: StockImportCells; errors: string[] }>();
  const populated = Object.entries(sheet)
    .filter(([address, cell]) => !address.startsWith('!') && (cell.f || cell.F || !isBlankImportCell(cell.v)))
    .map(([address, cell]) => ({ address, cell: cell as CellObject, ...utils.decode_cell(address) }));
  for (const { address, cell, r, c } of populated) {
    if (r !== 0) continue;
    const field = !cell.f && !cell.F && typeof cell.v === 'string' ? headers.get(cell.v.trim().toLowerCase()) : undefined;
    if (!field) throw new Error('Unrecognized header in ' + address + '. Use the starter workbook headers.');
    if (seen.has(field)) throw new Error('Header "' + stockImportColumns[field] + '" appears more than once.');
    seen.add(field);
    columns.set(c, field);
  }
  const missing = requiredStockImportColumns.filter((field) => !seen.has(field));
  if (missing.length) throw new Error('Row 1 is missing required headers (' + missing.map((field) => stockImportColumns[field]).join(', ') + ').');
  for (const { address, cell, r, c } of populated) {
    if (r === 0) continue;
    const number = r + 1;
    if (!data.has(number)) data.set(number, { cells: {}, errors: [] });
    if (data.size > MAX_ROWS) throw new Error('Import up to 1,000 item rows at a time.');
    const { cells, errors } = data.get(number)!;
    const field = columns.get(c);
    if (!field) {
      errors.push('Cell ' + address + ' has data under a blank header.');
      continue;
    }
    const value = cell.v;
    if (cell.f || cell.F || cell.t === 'e' ||
      (typeof value !== 'string' && typeof value !== 'number' && !(value instanceof Date))) {
      errors.push('Enter a plain value in ' + address + ' (' + stockImportColumns[field] + ').');
      cells[field] = invalidImportCell;
      continue;
    }
    if (field === 'gstPercent' && typeof value === 'number' && String(cell.z).includes('%')) {
      errors.push('Use Number format in ' + address + ' and enter 5 for 5% GST.');
      continue;
    }
    // Keep a zero-padded numeric identifier if Excel displays it with a simple zero mask.
    const isIdentifier = field === 'barcode' || field === 'hsnCode' || field === 'batchNumber';
    cells[field] = isIdentifier && typeof value === 'number' && Number.isSafeInteger(value) &&
      value >= 0 && value < 1e15 && typeof cell.z === 'string' && /^0+$/.test(cell.z)
      ? String(value).padStart(cell.z.length, '0')
      : value;
  }
  if (!data.size) throw new Error('Add at least one item below the headers on the Items sheet.');
  return [...data].sort(([a], [b]) => a - b).map(([row, { cells, errors }]) => parseStockImportRow(row, cells, errors));
}
