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

Local English OCR uses assets copied from locked npm packages by the build and development scripts. Serve the generated ocr directory beside the application under its configured base path. Service workers exclude OCR assets from precaching. Gemini is the default purchase scanner. It uses the authenticated API and requires a server-side GEMINI_API_KEY. The browser checks orientation locally. Mark the table corners including column headings and check the preview for personal and banking details. Only the confirmation button sends the selected image to Google. Full bill (automatic) and the supplier table modes run locally.

Check missing fields and quantity, rate and total discrepancies in Scanned bill review. Rescan row lets you select one row from the original photo or upload a close-up, preview the result and replace only that row. The original file stays in memory for the current session. Reattach a photo after reloading a draft. Verify the batch, expiry and pack against the physical stock, choose a selling price and assign shelves before confirming a receipt.

## Thermal receipts

In Store Settings → Thermal printer, select 58 mm (32 columns) or 80 mm (48 columns). Test print uses sample data and the selected width without posting a sale. Save paper width updates the store for billing and reprints. Other tills pick up changes on refresh.

- Browser printing is the default. Select the matching roll size, no margins, no headers or footers and 100% scale in the system dialog. Use this option for non-ASCII text, including Gujarati, and devices managed by the OS print driver.
- Direct printing requires an ESC/POS printer. On HTTPS or localhost use a supported browser to select a USB printer, Bluetooth LE printer or serial port (including paired Bluetooth COM ports). Match the baud rate for serial. Device connections last for this tab session. Reconnect after reloading. Disconnect switches back to browser printing.
- For LAN printing configure the API server per store. For store code store-a use MEDSTOCK_PRINTER_STORE_A_IP and optionally MEDSTOCK_PRINTER_STORE_A_PORT (default 9100). Use uppercase codes with hyphens replaced by underscores. No default printer is shared. Restart the API and select Network on the till. The API server must reach the printer over a trusted private network. Raw printer traffic is unencrypted. The destination is fixed by server configuration. Choose the connection again after switching accounts or reloading.
- A successful transfer confirms that data was sent. Check the printer before retrying a failed job. Reprint from Sales to avoid entering the sale twice.
