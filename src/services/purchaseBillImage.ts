import { parsePurchaseBillText, scorePurchaseBill } from './purchaseBillText';
import { flattenBillLighting, readPurchaseTable, type PurchaseTableLayout } from './purchaseBillTable';
import { locateParitaTable, readParitaBatches } from './purchaseBillParita';

const localOcr = new URL(import.meta.env.BASE_URL+'ocr/',window.location.origin).href;
const ocrPaths={workerPath:localOcr+'worker.min.js',corePath:localOcr,langPath:localOcr};
export type ImagePoint = { x: number; y: number };

export async function readBillImage(source: File, rotation: number, maxDimension = 3600) {
  const photo = await createImageBitmap(source);
  try {
    const sideways = rotation % 180 !== 0;
    const scale = Math.min(1, maxDimension / Math.max(photo.width, photo.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((sideways ? photo.height : photo.width) * scale);
    canvas.height = Math.round((sideways ? photo.width : photo.height) * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot prepare the photo.');
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate(rotation * Math.PI / 180);
    context.drawImage(photo, -photo.width * scale / 2, -photo.height * scale / 2, photo.width * scale, photo.height * scale);
    return canvas;
  } finally {
    photo.close();
  }
}

// Perspective correction maps the selected four corners to a rectangular image.
export function straightenBill(source: HTMLCanvasElement, corners: ImagePoint[], tableRows?: number) {
  if (!corners.length) return source;
  if (corners.length !== 4) throw new Error('Select all four corners, or clear the selection.');
  const points = corners.map(({ x, y }) => ({ x: x * source.width, y: y * source.height }));
  const [topLeft, topRight, bottomRight, bottomLeft] = points;
  if (points.some((a, i) => {
    const b = points[(i + 1) % 4];
    const c = points[(i + 2) % 4];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < 100;
  })) throw new Error('Choose the corners in order from top left, clockwise.');

  const distance = (a: ImagePoint, b: ImagePoint) => Math.hypot(a.x - b.x, a.y - b.y);
  const width = Math.max(distance(topLeft, topRight), distance(bottomLeft, bottomRight));
  const height = Math.max(distance(topLeft, bottomLeft), distance(topRight, bottomRight));
  const ratio = Math.min(1, 3000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = tableRows ? 3300 : Math.max(1, Math.round(width * ratio));
  canvas.height = tableRows ? tableRows * 80 : Math.max(1, Math.round(height * ratio));
  const input = source.getContext('2d')!.getImageData(0, 0, source.width, source.height);
  const context = canvas.getContext('2d')!;
  const output = context.createImageData(canvas.width, canvas.height);

  const dx1 = topRight.x - bottomRight.x;
  const dx2 = bottomLeft.x - bottomRight.x;
  const dy1 = topRight.y - bottomRight.y;
  const dy2 = bottomLeft.y - bottomRight.y;
  const dx = topLeft.x - topRight.x + bottomRight.x - bottomLeft.x;
  const dy = topLeft.y - topRight.y + bottomRight.y - bottomLeft.y;
  const denominator = dx1 * dy2 - dx2 * dy1;
  const g = tableRows ? 0 : (dx * dy2 - dx2 * dy) / denominator;
  const h = tableRows ? 0 : (dx1 * dy - dx * dy1) / denominator;
  const a = topRight.x - topLeft.x + g * topRight.x;
  const b = bottomLeft.x - topLeft.x + h * bottomLeft.x;
  const d = topRight.y - topLeft.y + g * topRight.y;
  const e = bottomLeft.y - topLeft.y + h * bottomLeft.y;

  for (let y = 0; y < canvas.height; y++) {
    const v = (y + 0.5) / canvas.height;
    for (let x = 0; x < canvas.width; x++) {
      const u = (x + 0.5) / canvas.width;
      const divisor = g * u + h * v + 1;
      const cross = tableRows ? u * v : 0;
      const sx = Math.min(source.width - 1, Math.max(0, Math.floor((a * u + b * v + topLeft.x + dx * cross) / divisor)));
      const sy = Math.min(source.height - 1, Math.max(0, Math.floor((d * u + e * v + topLeft.y + dy * cross) / divisor)));
      const from = (sy * source.width + sx) * 4;
      const to = (y * canvas.width + x) * 4;
      const [red, green, blue] = [input.data[from], input.data[from + 1], input.data[from + 2]];
      const pen = tableRows && blue - red > 15 && blue - green > 8;
      const gray = pen ? 235 : Math.round(red * 0.299 + green * 0.587 + blue * 0.114);
      output.data[to] = gray;
      output.data[to + 1] = gray;
      output.data[to + 2] = gray;
      output.data[to + 3] = 255;
    }
  }
  context.putImageData(output, 0, 0);
  return canvas;
}

function rotateForScan(source: HTMLCanvasElement, angle: number, maxDimension: number) {
  const sideways = Math.abs(angle) === 90;
  const scale = Math.min(1, maxDimension / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((sideways ? source.height : source.width) * scale);
  canvas.height = Math.round((sideways ? source.width : source.height) * scale);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(angle * Math.PI / 180);
  context.drawImage(source, -source.width * scale / 2, -source.height * scale / 2, source.width * scale, source.height * scale);
  return canvas;
}

// Detect printed headings locally, before the user makes a crop or approves an upload.
export async function billOrientation(canvas: HTMLCanvasElement) {
  const { createWorker, PSM } = await import('tesseract.js');
  const worker = await createWorker('eng',1,ocrPaths);
  let rotation = 0;
  let bestScore = 0;
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    for (const angle of [0, -90, 90, 180]) {
      const { data } = await worker.recognize(rotateForScan(canvas, angle, 1200));
      const headings = data.text.match(/\b(?:invoice|bill|mrp|batch|qty|exp|rate|hsn|taxable|gst|supplier|product|amount|total)\b/gi);
      const score = scorePurchaseBill(data.text) + (headings?.length ?? 0) * 2;
      if (score > bestScore) {
        bestScore = score;
        rotation = angle;
      }
      if (score >= 10) break;
    }
    return bestScore >= 4 ? rotation : 0;
  } finally {
    await worker.terminate();
  }
}

export async function recognizeBill(upright: HTMLCanvasElement, readOriginal?: () => Promise<HTMLCanvasElement>) {
  const { createWorker, PSM } = await import('tesseract.js');
  const worker = await createWorker('eng',1,ocrPaths);
  try {
    let best = '';
    const headerReads: ReturnType<typeof parsePurchaseBillText>[] = [];
    for (const mode of [PSM.SINGLE_BLOCK, PSM.AUTO]) {
      await worker.setParameters({ tessedit_pageseg_mode: mode, preserve_interword_spaces: '1' });
      const image = mode === PSM.AUTO ? flattenBillLighting(upright) : upright;
      const { data } = await worker.recognize(image, { rotateAuto: true });
      if (!best || scorePurchaseBill(data.text) > scorePurchaseBill(best)) best = data.text;
      headerReads.push(parsePurchaseBillText(data.text));
    }
    const bill = parsePurchaseBillText(best);
    const parita = headerReads.some((read) => read.supplier === 'Parita Distributors') || /new\s*mrp|DB-T\//i.test(best);
    if (parita || (bill.lines.length && (!bill.date || !bill.invoice || !bill.total))) {
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
      const { data } = await worker.recognize(upright, { rotateAuto: !parita }, { blocks: parita });
      headerReads.push(parsePurchaseBillText(data.text));
      const table = parita && data.blocks ? locateParitaTable(upright, data.blocks) : undefined;
      if (table && table.rows >= bill.lines.length) {
        const original = readOriginal ? await readOriginal() : upright;
        const batchBlocks = original.width > upright.width
          ? (await worker.recognize(original, {}, { blocks: true })).data.blocks
          : data.blocks;
        const batches = readParitaBatches(original, batchBlocks ?? [], table.corners, table.rows);
        const lines = await readPurchaseTable(worker, straightenBill(upright, table.corners, table.rows), 'parita', table.rows);
        lines.forEach((line, index) => { line.batch ||= batches[index]; });
        const completeRows = (rows: typeof lines) => rows.filter((row) =>
          row.description && row.batch && row.expiry && row.rate && row.mrp && row.paid).length;
        if (completeRows(lines) > completeRows(bill.lines) && completeRows(lines) >= Math.ceil(lines.length / 2)) {
          bill.lines = lines;
        }
      }
    }
    for (const field of ['supplier', 'invoice', 'date', 'total'] as const) {
      if (bill[field]) continue;
      const values = [...new Set(headerReads
        .filter((read) => !bill.supplier || !read.supplier || read.supplier === bill.supplier)
        .map((read) => read[field]).filter(Boolean))];
      if (values.length === 1) bill[field] = values[0];
    }
    return { text: best, bill };
  } finally {
    await worker.terminate();
  }
}

export async function recognizeBillTable(canvas: HTMLCanvasElement, corners: ImagePoint[], layout: PurchaseTableLayout, rows: number) {
  const table = straightenBill(canvas, corners, rows);
  const { createWorker, PSM } = await import('tesseract.js');
  const worker = await createWorker('eng',1,ocrPaths);
  try {
    await worker.setParameters({ tessedit_pageseg_mode: rows === 1 ? PSM.SINGLE_LINE : PSM.SPARSE_TEXT });
    return await readPurchaseTable(worker, table, layout, rows);
  } finally {
    await worker.terminate();
  }
}
