// Package OCR with the application. No invoice or worker code needs a third-party CDN.
import { mkdir, copyFile, readdir } from 'node:fs/promises';
const dir = 'public/ocr/';
await mkdir(dir, { recursive: true });
await copyFile('node_modules/tesseract.js/dist/worker.min.js', dir + 'worker.min.js');
await copyFile(
  'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  dir + 'eng.traineddata.gz',
);
const core = 'node_modules/tesseract.js-core/';
for (const file of await readdir(core)) {
  if (file.endsWith('.wasm.js')) await copyFile(core + file, dir + file);
}
