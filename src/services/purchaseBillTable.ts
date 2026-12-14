import type { Worker } from 'tesseract.js';
import { emptyScannedLine, parsePurchaseBillText, readDeepPrices, type ScannedPurchaseLine } from './purchaseBillText';

export type PurchaseTableLayout = 'parita' | 'deep';

type PrintedCells = ScannedPurchaseLine & { amount: string; taxable: string };
type Field = keyof PrintedCells;
type Column = [Field, number, number, string?];
const digits = '0123456789';
const decimal = digits + '.';
const alphanumeric = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' + digits + '-';
const columns: Record<PurchaseTableLayout, Column[]> = {
  parita: [
    ['hsn', .030, .086, digits], ['description', .085, .233],
    ['packing', .321, .367, alphanumeric + '*/X'], ['paid', .388, .418, decimal],
    ['free', .422, .45, decimal], ['mrp', .459, .513, decimal],
    ['batch', .516, .601, alphanumeric], ['expiry', .603, .651, digits + '/-'],
    ['rate', .654, .715, decimal], ['discount', .719, .743, decimal], ['gst', .884, .905, decimal],
    ['taxable', .795, .866, decimal], ['amount', .922, .997, decimal],
  ],
  deep: [
    ['expiry', .001, .044, digits + '/-'], ['batch', .045, .116, alphanumeric],
    ['hsn', .119, .18, digits], ['description', .192, .355], ['paid', .408, .428, decimal],
    ['packing', .427, .471, alphanumeric], ['mrp', .494, .547, decimal + ',#%'],
    ['rate', .555, .622, decimal + 'BONUS'], ['discount', .683, .733, decimal],
    ['gst', .796, .837, decimal],
  ],
};

// Subtract the local paper brightness to keep text visible across shadows.
export function flattenBillLighting(canvas: HTMLCanvasElement) {
  const { width, height } = canvas;
  const result = document.createElement('canvas');
  result.width = width;
  result.height = height;
  const context = result.getContext('2d', { willReadFrequently: true })!;
  const radius = Math.max(8, Math.round(width / 120));
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  context.filter = `blur(${radius}px)`;
  context.drawImage(canvas, 0, 0);
  const background = context.getImageData(0, 0, width, height).data;
  context.filter = 'none';
  context.drawImage(canvas, 0, 0);
  const image = context.getImageData(0, 0, width, height);
  for (let i = 0; i < image.data.length; i += 4) {
    const gray = .299 * (image.data[i] - background[i]) +
      .587 * (image.data[i + 1] - background[i + 1]) +
      .114 * (image.data[i + 2] - background[i + 2]);
    image.data[i] = image.data[i + 1] = image.data[i + 2] = 250 + gray * 2.1;
  }
  context.putImageData(image, 0, 0);
  return result;
}

const cellHeight = 124;

function columnBoundaries(table: HTMLCanvasElement, rowCount: number, left: number, width: number) {
  const context = table.getContext('2d')!;
  const pixels = context.getImageData(left, 0, width, table.height);
  const rowHeight = table.height / rowCount;
  const ink = new Float64Array(table.height);
  for (let y = 0; y < table.height; y++) {
    for (let x = 0; x < width; x += 2) {
      ink[y] += Math.max(0, 200 - pixels.data[(y * width + x) * 4]);
    }
  }
  return Array.from({ length: rowCount + 1 }, (_, row) => {
    if (row === 0 || row === rowCount) return row * rowHeight;
    const nominal = Math.round(row * rowHeight);
    let best = nominal;
    let score = Infinity;
    const radius = Math.round(rowHeight * .19);
    for (let y = nominal - radius; y <= nominal + radius; y++) {
      const candidate = (ink[y - 1] + ink[y] + ink[y + 1]) * (1 + Math.abs(y - nominal) / rowHeight);
      if (candidate < score) {
        score = candidate;
        best = y;
      }
    }
    return best;
  });
}

async function readColumn(worker: Worker, table: HTMLCanvasElement, rowCount: number, column: Column, adjustRows: boolean) {
  const [, left, right, whitelist = ''] = column;
  const sheet = document.createElement('canvas');
  const rowHeight = table.height / rowCount;
  const cropLeft = left * table.width;
  const cropWidth = table.width * (right - left);
  const scale = Math.min(100 / rowHeight, 1.8);
  const boundaries = adjustRows ? columnBoundaries(table, rowCount, Math.round(cropLeft), Math.round(cropWidth)) : null;
  sheet.width = Math.ceil(cropWidth * scale + 44);
  sheet.height = rowCount * cellHeight;
  const context = sheet.getContext('2d')!;
  context.fillStyle = 'white';
  context.fillRect(0, 0, sheet.width, sheet.height);
  for (let row = 0; row < rowCount; row++) {
    const top = boundaries ? boundaries[row] : (row + .05) * rowHeight;
    const bottom = boundaries ? boundaries[row + 1] : top + rowHeight * .9;
    const height = bottom - top;
    const textHeight = Math.min(cellHeight - 18, height * scale);
    context.drawImage(table, cropLeft, top, cropWidth, height, 22,
      row * cellHeight + (cellHeight - textHeight) / 2, cropWidth * scale, textHeight);
  }
  await worker.setParameters({ tessedit_char_whitelist: whitelist });
  const { data } = await worker.recognize(sheet, {}, { blocks: true });
  const cells: { text: string; left: number }[][] = Array.from({ length: rowCount }, () => []);
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        for (const word of line.words) {
          const { x0, y0, y1 } = word.bbox;
          const row = Math.floor((y0 + y1) / (2 * cellHeight));
          cells[row]?.push({ text: word.text, left: x0 });
        }
      }
    }
  }
  return cells.map((cell) => cell.sort((a, b) => a.left - b.left).map((word) => word.text).join(' '));
}

const price = (value: string) => value.match(/^(\d{1,6}[.,]\d{2})[#%]?$/)?.[1].replace(',', '.') ?? '';
const count = (value: string) => /^\d{1,3}(?:\.0+)?$/.test(value) ? String(Number(value)) : '';
const cleanName = (value: string) => value.toUpperCase().replace(/[^A-Z0-9()&+./ -]+/g, ' ')
  .replace(/^[^A-Z]+|[^A-Z0-9)]+$/g, '').replace(/\s+/g, ' ').trim();

function readRow(cells: PrintedCells, layout: PurchaseTableLayout): ScannedPurchaseLine {
  const name = cleanName(cells.description);
  const month = cells.expiry.replace(/\s/g, '').match(/^(?:1)?(0[1-9]|1[0-2])[-/]?(\d{2})$/);
  const batch = cells.batch.replace(/\s/g, '');
  const packing = cells.packing.replace(/\s/g, '');
  const bonus = /^BONU(?:S)?$/.test(cells.rate);
  const gst = count(cells.gst);
  let rate = price(cells.rate);
  const mrp = price(cells.mrp);
  let paid = count(cells.paid);
  let discount = price(cells.discount);
  const amount = price(cells.amount);
  const taxable = price(cells.taxable);
  const discountPercent = /^\d{1,2}\.\d{1,2}$/.test(cells.discount) ? Number(cells.discount) : null;
  if (layout === 'parita' && Number(rate) > 0 && taxable && discountPercent !== null) {
    const netRate = Number(rate) * (1 - discountPercent / 100);
    const taxedQty = Number(taxable) / netRate;
    const quantity = Math.round(taxedQty);
    if (quantity > 0 && quantity <= 999 && Math.abs(taxedQty - quantity) < .005) paid = String(quantity);
  }
  if (layout === 'parita' && amount && Number(amount) > 0) {
    const ratio = rate ? Number(amount) / Number(rate) : NaN;
    const whole = Math.round(ratio);
    if (whole >= 1 && whole <= 999 && Math.abs(ratio - whole) < .005) {
      paid = String(whole);
    } else if (Number(paid) > 0) {
      const candidate = (Number(amount) / Number(paid)).toFixed(2);
      if (!rate && mrp && Number(candidate) <= Number(mrp) && Math.abs(Number(candidate) * Number(paid) - Number(amount)) < .005) rate = candidate;
      else if (rate && Math.abs(Number(rate) * Number(paid) - Number(amount)) >= .02) paid = '';
    }
  }
  if (layout === 'parita') {
    const difference = Number(amount) - Number(taxable);
    discount = amount && taxable && difference >= 0 ? difference.toFixed(2) : '';
    if (!amount && Number(paid) >= 100) {
      const gross = Number(rate) * Number(paid);
      if (!taxable || !gross || Number(taxable) < gross / 2) paid = '';
    }
    if (!discount && rate && Number(paid) > 0 && discountPercent !== null) {
      discount = (Number(rate) * Number(paid) * discountPercent / 100).toFixed(2);
    }
  }
  return {
    description: name,
    expiry: month ? `20${month[2]}-${month[1]}` : '',
    hsn: /^\d{8}$/.test(cells.hsn) ? cells.hsn : '',
    batch: /^(?=.*\d)[\dA-Z-]{5,16}$/.test(batch) ? batch : '',
    packing: /^\d+(?:[X*]\d+|T|TAB|CAP|ML|GM)$/i.test(packing) ? packing : '',
    paid: bonus ? '0' : paid,
    free: layout === 'deep' ? bonus ? paid : '0' : count(cells.free),
    mrp,
    rate: bonus ? '0' : rate,
    discount,
    gst: gst && Number(gst) <= 100 ? gst : '',
  };
}

async function readNames(worker: Worker, table: HTMLCanvasElement, names: string[], layout: PurchaseTableLayout) {
  const [left, right] = layout === 'deep' ? [.184, .358] : [.084, .235];
  const width = Math.floor((right - left) * table.width);
  const height = table.height / names.length;
  const crop = document.createElement('canvas');
  crop.width = width + 40;
  crop.height = height + 25;
  const context = crop.getContext('2d')!;
  context.fillStyle = 'white';
  for (let row = 0; row < names.length; row++) {
    if (layout === 'parita' && names[row]) continue;
    context.fillRect(0, 0, crop.width, crop.height);
    context.drawImage(table, left * table.width, row * height + 5, width, height - 5,
      20, 15, width, height - 5);
    const { data } = await worker.recognize(crop);
    const name = cleanName(data.text);
    if (name.length >= 4) names[row] = name;
  }
}

export async function readPurchaseTable(worker: Worker, canvas: HTMLCanvasElement, layout: PurchaseTableLayout, rowCount: number) {
  const table = flattenBillLighting(canvas);
  const rows = Array.from({ length: rowCount }, () => ({ ...emptyScannedLine(), amount: '', taxable: '' }));
  for (const column of columns[layout]) {
    const cells = await readColumn(worker, table, rowCount, column, layout === 'deep' && column[0] === 'mrp');
    rows.forEach((row, index) => { row[column[0]] = cells[index]; });
  }
  const extracted = rows.map((row) => readRow(row, layout));
  const { PSM } = await import('tesseract.js');
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: alphanumeric + ' ().&+/' });
  const names = extracted.map((row) => row.description);
  await readNames(worker, table, names, layout);
  names.forEach((name, index) => { extracted[index].description = name; });
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, tessedit_char_whitelist: '', preserve_interword_spaces: '1' });
  const { data } = await worker.recognize(canvas, {}, { blocks: true });
  const rowHeight = table.height / rowCount;
  const confirmedGst = new Set<number>();
  const imageLines = (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines));
  for (const line of imageLines) {
    const middle = (line.bbox.y0 + line.bbox.y1) / 2;
    const index = Math.floor(middle / rowHeight);
    const draft = extracted[index];
    if (!draft || line.bbox.y1 - line.bbox.y0 > rowHeight * 1.1) continue;
    if (layout === 'deep') {
      const full = parsePurchaseBillText(`Deep Distributors\n${line.text}`).lines[0];
      const prices = readDeepPrices(line.text);
      if (!draft.description && full && full.hsn === draft.hsn && /^[A-Z][A-Z0-9 ()/+.-]+$/i.test(full.description)) {
        draft.description = full.description;
      }
      if (prices && draft.rate !== '0') Object.assign(draft, prices);
    } else {
      const name = line.words
        .filter((word) => word.bbox.x0 / table.width < .23)
        .map((word) => word.text)
        .join(' ').replace(/^.*?(?=[A-Z]{4,})/, '').replace(/[^A-Z0-9 ()+./-]+$/i, '').trim();
      if (!draft.description && /^[A-Z]{4,}(?:[ A-Z0-9()+./-]+)?$/.test(name)) draft.description = name;
      const gst = line.text.match(/\s(\d{1,2})\s*\|?\s*\d+[.,]\d{2}\s*[|!]*\s*$/)?.[1];
      if (gst && draft.gst && Number(gst) === Number(draft.gst)) confirmedGst.add(index);
    }
  }
  if (layout === 'parita') {
    extracted.forEach((row, index) => { if (!confirmedGst.has(index)) row.gst = ''; });
  }
  return extracted;
}
