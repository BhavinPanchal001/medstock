import { createConnection, isIP } from 'node:net';
import { z } from 'zod';
import { check, Problem } from './db.ts';
import { escPos, type Receipt } from '../../src/utils/receipt.ts';

export const printJob = z.union([
  z.strictObject({ invoiceId: z.string().min(1).max(90) }),
  z.strictObject({ testWidth: z.enum(['58mm', '80mm']) }),
]);

// The browser cannot supply a TCP destination or raw printer commands.
export function networkPrinter(code: string) {
  const key = 'MEDSTOCK_PRINTER_' + code.toUpperCase().replaceAll('-', '_');
  const host = process.env[key + '_IP'] ?? '';
  const port = Number(process.env[key + '_PORT'] ?? 9100);
  return isIP(host) && Number.isInteger(port) && port > 0 && port <= 65535 ? { host, port } : null;
}

export async function sendReceipt(receipt: Receipt, code: string) {
  const target = networkPrinter(code);
  check(target, 'Configure this store’s printer on the Medstock server first.', 503);
  let bytes: Uint8Array;
  try {
    bytes = escPos(receipt);
  } catch {
    throw new Problem('Use browser printing for non-ASCII receipt text.');
  }
  await new Promise<void>((resolve, reject) => {
    const socket = createConnection(target);
    socket.setTimeout(5000, () => socket.destroy(Error('Timeout')));
    socket.once('error', () =>
      reject(
        new Problem('Network print could not be confirmed. Check the printer before retrying.', 502),
      ),
    );
    socket.once('connect', () =>
      socket.end(bytes, () => {
        socket.destroy();
        resolve();
      }),
    );
  });
}
