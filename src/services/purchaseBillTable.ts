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
    ['hsn', .03, .088, digits], ['description', .084, .240],
    ['packing', .325, .37, alphanumeric + '*/X'], ['paid', .388, .418, decimal],
    ['free', .425, .449, decimal], ['mrp', .46, .515, decimal],
    ['batch', .518, .60, alphanumeric], ['expiry', .603, .651, digits + '/-'],
    ['rate', .650, .708, decimal], ['discount', .719, .743, decimal], ['gst', .88, .905, decimal],
    ['taxable', .795, .866, decimal], ['amount', .915, .997, decimal],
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

// A slanted grid can cross the first and last cells when the paper is curved.
// Use the dark heading rule to align each column independently.
function headingOffset(ctx: CanvasRenderingContext2D, left: number, width: number, pitch: number) {
  const height = Math.round(pitch * .55);
  const pixels = ctx.getImageData(left, 0, width, height).data;
  let best = 0, peak = .48 * width;
  for (let y = 0; y < height; y++) {
    let count = 0;
    for (let x = 0; x < width; x++) if (pixels[4 * (y * width + x)] < 120) count++;
    if (count > peak) { peak = count; best = y; }
  }
  return best;
}

async function readParitaColumn(worker: Worker, table: HTMLCanvasElement, rows: number, column: Column) {
  const [field, left, right, whitelist = ''] = column;
  const batch = field === 'batch';
  const pitch = table.height / rows;
  const x = table.width * left;
  const width = table.width * (right - left);
  const offset = batch || field === 'description' ? 0 : headingOffset(table.getContext('2d')!, Math.round(x), Math.round(width), pitch);
  const scale = batch ? 1.65 : 1;
  const sheet = document.createElement('canvas');
  sheet.width = Math.ceil(width * scale + 50);
  sheet.height = rows * 110;
  const ctx = sheet.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  for (let i = 0; i < rows; i++) {
    const top = pitch * i + offset * (1 - i / rows) + (field === 'description' ? 2 * i / rows : 0);
    const height = batch ? 55 : pitch - 12 - offset / rows;
    ctx.drawImage(table, x, top + (batch ? 11 : 6), width, height,
      25, i * 110 + 20, width * scale, height);
  }
  const pixels = ctx.getImageData(0, 0, sheet.width, sheet.height);
  const threshold = batch ? 115 : field === 'description' ? 130 : 0;
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = (pixels.data[i] - threshold) * (255 / (205 - threshold));
  }
  ctx.putImageData(pixels, 0, 0);
  const { PSM } = await import('tesseract.js');
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, tessedit_char_whitelist: whitelist });
  const { data } = await worker.recognize(sheet, {}, { blocks: true });
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
  const cells = Array<string>(rows).fill('');
  for (const block of data.blocks ?? []) for (const paragraph of block.paragraphs) for (const line of paragraph.lines) {
    const row = Math.floor((line.bbox.y0 + line.bbox.y1) / 220);
    if (row < 0 || row >= rows) continue;
    cells[row] = line.words.map((word) => {
      if (field === 'description' && word.symbols?.length) {
        // Preserve spaces between the brand name and strength if the OCR joined them.
        return word.symbols.map(({ text, bbox }, i, letters) =>
          (i && bbox.x0 - letters[i - 1].bbox.x1 > .25 * (word.bbox.y1 - word.bbox.y0) ? ' ' : '') + text,
        ).join('');
      }
      if (!batch || !word.symbols?.length) return word.text;
      const widthOf = (box: typeof word.bbox) => box.x1 - box.x0;
      const zero = word.symbols.find((s) => s.text === '0');
      return word.symbols.map(({ text, bbox }) => {
        // Ignore tiny fragments of the rule touching the edge of the crop.
        if (bbox.x0 <= 26 && bbox.y1 - bbox.y0 < (word.bbox.y1 - word.bbox.y0) * .55) return '';
        // A narrow oval matching a printed zero in the same code is often read as O.
        if (text === 'O' && zero && Math.abs(widthOf(bbox) - widthOf(zero.bbox)) <= 2 &&
            widthOf(bbox) / scale < (bbox.y1 - bbox.y0) * .64) return '0';
        return text;
      }).join('');
    }).join(field === 'description' ? ' ' : '');
  }
  return cells;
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
    free: layout === 'deep' ? bonus ? paid : '0' : count(cells.free.replace(/\.$/, '')),
    mrp,
    printedGross: amount,
    printedTaxable: taxable,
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
  const grid = layout === 'parita' && rowCount > 1;
  const enhanced = document.createElement('canvas');
  enhanced.width = table.width;
  enhanced.height = table.height;
  if (grid) {
    const ctx = enhanced.getContext('2d')!;
    const pixels = table.getContext('2d')!.getImageData(0,0,table.width,table.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = (pixels.data[i] - 110) * 2.8;
    }
    ctx.putImageData(pixels,0,0);
  }
  const rows = Array.from({ length: rowCount }, () => ({ ...emptyScannedLine(), amount: '', taxable: '' }));
  for (const column of columns[layout]) {
    const cells = grid && ['batch', 'free','packing','amount','gst','description','taxable','rate','discount'].includes(column[0])
      ? await readParitaColumn(worker, table, rowCount, column)
      : await readColumn(worker, grid ? enhanced : table, rowCount, column, layout === 'deep' && column[0] === 'mrp');
    rows.forEach((row, index) => { row[column[0]] = cells[index]; });
  }
  const extracted = rows.map((row) => readRow(row, layout));
  if (grid && extracted.some(row => !row.hsn)) {
    const codes = await readParitaColumn(worker, table, rowCount, ['hsn', .031, .09, digits]);
    extracted.forEach((row, i) => {
      if (!row.hsn && /^\d{8}$/.test(codes[i])) row.hsn = codes[i];
    });
  }
  if (grid && extracted.some(row => !row.packing)) {
    const packs = await readColumn(worker, enhanced, rowCount, ['packing', .321, .367, alphanumeric + '*/X'], false);
    extracted.forEach((row, i) => {
      if (!row.packing && /^\d+(?:[X*]\d+|T|TAB|CAP|ML|GM)$/i.test(packs[i])) row.packing = packs[i];
    });
  }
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
      const hsn = line.text.match(/(?:^|\D)\d{0,2}(300\d{5})\b/)?.[1];
      if (!draft.hsn && hsn) draft.hsn = hsn;
      const name = line.words
        .filter((word) => word.bbox.x0 / table.width < .23)
        .map((word) => word.text)
        .join(' ').replace(/^.*?(?=[A-Z]{4,})/, '').replace(/[^A-Z0-9 ()+./-]+$/i, '').trim();
      if (name.replaceAll(' ', '') === draft.description.replaceAll(' ', '') && name.length > draft.description.length) draft.description = name;
      if (!draft.description && /^[A-Z]{4,}(?:[ A-Z0-9()+./-]+)?$/.test(name)) draft.description = name;
      const gst = line.text.match(/\s(\d{1,2})\s*\|?\s*\d+[.,]\d{2}\s*[|!]*\s*$/)?.[1];
      if (gst && draft.gst && Number(gst) === Number(draft.gst)) confirmedGst.add(index);
    }
  }
  if (layout === 'parita') {
    // Do not infer GST from the taxable amount. Check an independent column pass.
    const gst = grid ? await readParitaColumn(worker, table, rowCount, ['gst', .876, .903, digits]) : [];
    extracted.forEach((row, index) => {
      if (!confirmedGst.has(index) && (!gst[index] || count(gst[index]) !== row.gst)) row.gst = '';
    });
  }
  return extracted;
}
