# MedStock

The React 19 client uses the Node 24 and PostgreSQL API for store data, authentication, inventory, invoices, payments, reports and drafts. The browser handles printing, file parsing and display preferences. The login uses a staff phone number and password. Existing demo data in a browser is not migrated.

## Development

1. Follow [server setup](server/README.md) to create a disposable database, bootstrap the owner and start the API on port 8080. Set the server's `ALLOWED_ORIGINS` to the exact Vite origin, usually `http://localhost:5173`.
2. At the repository root run `npm ci`, then `VITE_API_URL=http://localhost:8080/api npm run dev`.
3. Run `npm run lint` and `npm run build` for the client. Vite embeds `VITE_API_URL` at build time. Its default is `/api`. For separate hosts use the full HTTPS URL ending in `/api`. Keep database credentials, owner credentials and provider keys out of Vite.
4. The production client base path is `/medstock/`. Serve the static files there and rewrite client routes to index.html.

See [workflow coverage](COVERAGE.md) and [API and browser verification](server/README.md#verification). Run tests only with synthetic data.

## Client behavior

Login and session restoration hydrate the store from the authenticated workspace and personal drafts. The client keeps its token and opaque retry identifiers in session storage. Writes refresh the workspace. A different till sees other staff changes on reload. A saved held bill survives sign-in, while an unheld cart remains local to the open app. Store information is edited in Settings after authentication. The legacy reset only removes the browser demo key.

Local English OCR uses assets copied from locked npm packages by the build and development scripts. Serve the generated ocr directory beside the application under its configured base path. Service workers exclude OCR assets from precaching. Gemini requests use the authenticated API and require a separately configured server-side key. Review scan results before confirming a receipt.
