import type { Block } from 'tesseract.js';
import type { ImagePoint } from './purchaseBillImage';

const recognizedWords = (blocks: Block[]) =>
  blocks.flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines.flatMap((line) => line.words)));

// Locate the ruled Parita table from its printed headings and row separators.
export function locateParitaTable(image: HTMLCanvasElement, blocks: Block[]) {
  const words = recognizedWords(blocks);
  const headingWord = (label: string) => words.find((word) => word.text.replace(/[^a-z]/gi, '').toUpperCase() === label);
  const hsn = headingWord('HSN');
  const batch = headingWord('BATCH');
  const expiry = headingWord('EXP');
  if (!hsn || !batch || !expiry) return;

  const sample = document.createElement('canvas');
  const scale = Math.min(1, 900 / image.width);
  sample.width = Math.round(image.width * scale);
  sample.height = Math.round(image.height * scale);
  const context = sample.getContext('2d')!;
  context.drawImage(image, 0, 0, sample.width, sample.height);
  const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
  const brightness = (x: number, y: number) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= sample.width || iy < 0 || iy >= sample.height) return 255;
    const offset = (iy * sample.width + ix) * 4;
    return .3 * pixels[offset] + .59 * pixels[offset + 1] + .11 * pixels[offset + 2];
  };
  const heading = (word: typeof hsn) => ({
    x: word.bbox.x0 * scale,
    y: (word.bbox.y0 + word.bbox.y1) * scale / 2,
    height: (word.bbox.y1 - word.bbox.y0) * scale,
  });
  const first = heading(hsn);
  const middle = heading(batch);
  const last = heading(expiry);
  const width = (last.x - first.x) / (.61 - .031);
  const left = first.x - width * .031;
  const right = left + width;
  const center = (left + right) / 2;
  const slope = (last.y - first.y) / (last.x - first.x);
  const textHeight = (first.height + middle.height + last.height) / 3;
  if (width < sample.width * .35 || right > sample.width * 1.035 || textHeight < 3 || Math.abs(slope) > .3 ||
      Math.abs(middle.x - (left + width * .52)) > width * .04 ||
      Math.abs(middle.y - (first.y + slope * (middle.x - first.x))) > textHeight) return;

  function horizontal(start: number, end: number, expectedSlope: number, tolerance: number) {
    let best = { offset: start, slope: expectedSlope, score: 0 };
    for (let offset = Math.round(start); offset <= end; offset++) {
      for (let tilt = expectedSlope - tolerance; tilt <= expectedSlope + tolerance; tilt += .003) {
        let score = 0;
        for (let x = left + width * .10; x < right - width * .08; x += 3) {
          const y = offset + tilt * (x - center);
          const light = (brightness(x, y - 2) + brightness(x, y + 2)) / 2;
          score += Math.max(0, light - brightness(x, y) - 12);
        }
        if (score > best.score) best = { offset, slope: tilt, score };
      }
    }
    return best;
  }

  const headerY = first.y + slope * (center - first.x);
  const top = horizontal(headerY + textHeight * .35, headerY + textHeight * 1.45, slope, .021);
  if (top.score < width * 3) return;
  const rules = [top];
  const printedPitch = textHeight * 1.67;
  let pitch = printedPitch;
  while (rules.length <= 80) {
    const prior = rules[rules.length - 1];
    const next = horizontal(prior.offset + pitch * .77, prior.offset + pitch * 1.27, prior.slope, .015);
    if (next.score < Math.max(width * 1.8, top.score * .12)) break;
    pitch = (next.offset - top.offset) / rules.length;
    rules.push(next);
  }
  const bottom = rules[rules.length - 1];
  const measuredRows = Math.round((bottom.offset - top.offset) / printedPitch);
  const amountRows = new Set(words.flatMap((word) => {
    const x = (word.bbox.x0 + word.bbox.x1) * scale / 2;
    const y = (word.bbox.y0 + word.bbox.y1) * scale / 2 - ((top.slope + bottom.slope) / 2) * (x - center);
    if (x < left + width * .91 || x > right || y <= top.offset || y >= bottom.offset ||
        !/^\W*\d+[.,]\d{2}\W*$/.test(word.text)) return [];
    return [Math.floor((y - top.offset) * measuredRows / (bottom.offset - top.offset))];
  }));
  const rows = amountRows.size === measuredRows || measuredRows === rules.length ? measuredRows : rules.length - 1;
  if (rows < 1 || rows > 80) return;

  function edge(expectedX: number) {
    const minY = top.offset + top.slope * (expectedX - center);
    const maxY = bottom.offset + bottom.slope * (expectedX - center);
    let best = { x: expectedX, tilt: 0, score: 0 };
    for (let x = Math.round(expectedX - width * .023); x <= expectedX + width * .023; x++) {
      for (let tilt = -.55; tilt <= .55; tilt += .025) {
        let score = 0;
        for (let y = minY; y <= maxY; y += 2) {
          const at = x + tilt * (y - minY);
          const light = (brightness(at - 2, y) + brightness(at + 2, y)) / 2;
          score += Math.max(0, light - brightness(at, y) - 14);
        }
        if (score > best.score) best = { x, tilt, score };
      }
    }
    return best.score > (maxY - minY) * 5
      ? { top: best.x, bottom: best.x + best.tilt * (maxY - minY) }
      : undefined;
  }

  const leftEdge = edge(left);
  const rightEdge = edge(right);
  if (!leftEdge || !rightEdge) return;
  const point = (x: number, rule: typeof top): ImagePoint => ({
    x: x / sample.width,
    y: (rule.offset + rule.slope * (x - center)) / sample.height,
  });
  const corners = [point(leftEdge.top, top), point(rightEdge.top, top), point(rightEdge.bottom, bottom), point(leftEdge.bottom, bottom)];
  if (corners.some(({ x, y }) => x < 0 || x > 1 || y < 0 || y > 1)) return;
  return { corners, rows };
}

export function readParitaBatches(image: HTMLCanvasElement, blocks: Block[], corners: ImagePoint[], rows: number) {
  const batches = Array.from({ length: rows }, () => new Set<string>());
  for (const word of recognizedWords(blocks)) {
    const code = word.text.trim().toUpperCase();
    if (word.confidence < 80 || !/^(?=.*[A-Z])(?=.*\d)[A-Z0-9-]{5,16}$/.test(code)) continue;
    const x = (word.bbox.x0 + word.bbox.x1) / (2 * image.width);
    const y = (word.bbox.y0 + word.bbox.y1) / (2 * image.height);
    const across = (x - corners[0].x) / (corners[1].x - corners[0].x);
    if (across < .52 || across > .595) continue;
    const topY = corners[0].y + across * (corners[1].y - corners[0].y);
    const bottomY = corners[3].y + across * (corners[2].y - corners[3].y);
    const row = Math.floor((y - topY) * rows / (bottomY - topY));
    batches[row]?.add(code);
  }
  return batches.map((codes) => codes.size === 1 ? [...codes][0] : '');
}
