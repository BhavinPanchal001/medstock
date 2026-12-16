import type { Plugin } from 'vite';
import { scanBill, maxPhotoBytes, supportedImages } from './src/scan.ts';
export function purchaseBillGemini(apiKey: string | undefined): Plugin {
  return {
    name: 'purchase-bill-gemini-local',
    configureServer(server) {
      server.middlewares.use('/api/purchase-bill/gemini', async (req, res) => {
        const send = (status: number, payload: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(payload));
        };
        const host = req.headers.host ?? '';
        if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) ||
            !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) {
          return send(403, { error: 'Gemini scanning is available on this computer only.' });
        }
        if (req.method !== 'POST') return send(405, { error: 'Unsupported request.' });
        if (req.headers.origin !== `http://${host}` || req.headers['sec-fetch-site'] === 'cross-site') {
          return send(403, { error: 'Open MedStock on localhost to scan.' });
        }
        if (!apiKey) return send(503, { error: 'Set GEMINI_API_KEY to a key from a free-tier AI Studio project, then restart MedStock.' });
        const mime = req.headers['content-type'] ?? '';
        if (!supportedImages.includes(mime)) return send(415, { error: 'Choose a JPEG, PNG, or WebP image.' });

        try {
          const chunks: Buffer[] = [];
          let length = 0;
          for await (const chunk of req) {
            const bytes = Buffer.from(chunk);
            length += bytes.length;
            if (length > maxPhotoBytes) return send(413, { error: 'Choose a photo under 12 MB.' });
            chunks.push(bytes);
          }
          if (!length) return send(400, { error: 'Choose an invoice photo.' });
          return await scanBill(apiKey, mime, Buffer.concat(chunks), send);
        } catch {
          return send(502, { error: 'The Gemini scan could not be validated. Try again or use the local scanner.' });
        }
      });
    },
  };
}
