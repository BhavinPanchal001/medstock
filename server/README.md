# MedStock API

This is a single-store Node 24, Express 5 and PostgreSQL API. The React UI still uses the browser demo. During integration, replace the synchronous repository calls with async requests, use the login endpoint for staff, and refresh affected lists after a commit. Keep printing, spreadsheet parsing, QR rendering, local OCR and navigation in the browser.

## Start locally

1. Create an empty PostgreSQL database. PostgreSQL 17 was used for testing.
2. From the project root, run `cd server` and `npm ci`.
3. Copy `.env.example` to `.env`. Set `DATABASE_URL`, `OWNER_PHONE` (7–15 digits with optional leading +) and a private `OWNER_PASSWORD` (12–128 characters). Set the owner's display name with `OWNER_NAME`.
4. For sample data only, run `npm run seed:demo` before using the database. This imports the web fixtures, including 52 medicines, example invoices, parties and stock. It refuses to overwrite an active store. Staff passwords are never seeded. The sample balances and history are illustrative.
5. Run `npm run dev`. The service runs migrations and creates the first owner if staff is empty. Open `http://localhost:8080/health`. With no sample data the database starts with three racks and a walk-in customer.

Use `npm start` with environment variables already set for a hosted service. Remove bootstrap credentials from the host after setup. Editing a staff member through the API revokes that person's sessions. Changing an environment variable alone does not reset an existing user's password.

## Northflank

- Create a PostgreSQL add-on and link its private connection URL to the service's `DATABASE_URL` runtime secret. Follow the database provider's TLS requirements. Use a distinct database for each pharmacy.
- Create a combined service from the backend branch. Select the Dockerfile builder, with `server` as build context and `server/Dockerfile` as the repository-relative Dockerfile. The container runs TypeScript using Node 24's built-in type stripping.
- Set the bootstrap variables above, `PORT=8080` and `ALLOWED_ORIGINS=https://bhavinpanchal001.github.io`. Add any development origins separated by commas. Origins exclude the path and trailing slash. Set `TRUST_PROXY_HOPS=1` only for a verified single trusted reverse proxy. Otherwise leave it unset or configure for your actual proxy chain.
- Publish HTTP port 8080 with HTTPS and set the health check to `GET /health`. Keep PostgreSQL private. Verify a login and a synthetic sale before connecting the frontend.
- Use test data on Sandbox. Plan for persistent database backups, tested restore, retention policies, appropriate access controls and capacity testing before live use. A single store row serializes writes. Reads use repeatable-read transactions. Reports aggregate in memory for small stores.

## HTTP contract

All paths below start with `/api`. Send JSON unless scanning an image. First call `POST /auth/login` with `{"phone":"<owner phone>","password":"<password>"}`. Use the returned token in `Authorization: Bearer <token>` for further requests. Sessions last 12 hours. Use `GET /auth/me` and `POST /auth/logout` for session management.

Send a fresh `Idempotency-Key` for each logical write, especially payments, sales, receipts and imports. Reuse it with the identical payload for retries. A changed request under a used key returns 409. The key is optional. Login, logout and scans are outside this mechanism. All writes returning records use HTTP 200. Errors return 401/403 for access, 404 for missing records, 409 for conflicts, and 422 for field or business rule errors. Money uses integer paise. Quantity uses whole base units unless specified. Calendar dates use YYYY-MM-DD with Asia/Kolkata business days.

The exact input contracts are in [schema.ts](src/schema.ts). [Integration tests](test/api.test.ts) contain runnable examples. Omit server-generated IDs, computed totals, balances, and actor names from writes.

| Feature | Routes |
| --- | --- |
| Store configuration | GET or PUT /store and /settings |
| Staff, customers, suppliers, medicines and racks | GET or POST /{collection}, GET or PUT /{collection}/:id. Use rack code for ID. Only owners manage staff. |
| Finder and FEFO | GET /medicines?q=... and /medicines/:id/eligible |
| Inventory | GET /inventory, /expiry, /batches, /locations and /movements |
| Receiving | POST /stock/opening and /stock/import with parsed workbook entries |
| Counts and transfers | POST /stock/adjust and /stock/transfer. Include expectedQuantityBaseUnits to detect stale counts. |
| Expiry | POST /batches/:id/quarantine or /batches/:id/supplier-return with a reason |
| Purchasing and POS | POST /purchases or /sales. GET the collection or /:id for a printable invoice. |
| Full invoice reversals | POST /purchases/:id/return or /sales/:id/return with a reason. GET the collection with ?isReturned=true for history. |
| Settlements | POST /customers/:id/payments or /suppliers/:id/payments with amountPaise and paymentMethod. GET /payments. |
| Expenses | GET or POST /expenses |
| Held bills and purchase drafts | GET or POST /drafts, PUT or DELETE /drafts/:id. Input includes kind (bill or purchase), label and payload. Drafts are staff-specific. Delete returns the saved draft. |
| Summaries | GET /dashboard, /reports and /accounts. Reports include sales, profit, GST/HSN, expenses, movement, valuation and stock alerts. |
| Owner data | GET /snapshot for a consistent overview of the UI collections |
| Optional invoice scan | POST /purchase-bill/gemini with raw JPEG, PNG or WebP bytes up to 12 MiB. Set GEMINI_API_KEY on the server to enable. |

Lists for persistent records support `limit` (default 100, maximum 1000), `offset` and equality filters on top-level attributes such as `medicineId`, `batchId`, `invoiceId`, `invoiceNumber`, `customerId`, `supplierId`, `sectionCode`, `partyId` or `type`. Sales, purchases, reports and accounts support inclusive `from` and `to` dates. Balances and shelf counts reflect current state. Recent bills and seven-day dashboard figures use the current date.

## Example of receiving and selling

Create a supplier with `POST /suppliers` and `{"name":"Demo Supplier"}`. Create a medicine with `POST /medicines` and this body.

```json
{
  "brandName": "Sample", "manufacturer": "Demo", "form": "Tablet",
  "baseUnitLabel": "tablet", "packUnitLabel": "strip",
  "unitsPerPack": 10, "stripsPerBox": 5, "gstPercent": 5, "scheduleType": "OTC"
}
```

Substitute the returned IDs in `POST /purchases` to receive 110 units for a supplier balance of 8,400 paise.

```json
{
  "supplierId": "<supplier ID>", "invoiceNumber": "P-1", "invoiceDate": "2026-12-14",
  "terms": "credit", "lines": [{
    "medicineId": "<medicine ID>", "batchNumber": "LOT1", "expiryDate": "2029-12-31",
    "sectionCode": "A-01-01", "paidPacks": 10, "freePacks": 1,
    "purchaseRatePaisePerPack": 800, "saleRatePaisePerPack": 1050,
    "mrpPaisePerPack": 1200, "gstPercent": 5
  }]
}
```

Post to `/sales` to sell one strip for 1,050 paise, leaving 100 units.

```json
{
  "paymentMethod": "upi",
  "items": [{"medicineId": "<medicine ID>", "unitType": "strip", "quantity": 1}]
}
```

## Posting rules and boundaries

- Purchase terms default to credit. Set cash explicitly for immediate settlement. Enter purchase cost per invoiced pack and selling price and MRP per standard pack. Use one line per shelf. GST is added to the discounted purchase base. Reconciliation validates printed totals before commit.
- The server calculates sales using batch rates. Loose means one base unit, strip means one standard pack and pack means one box. Each line must fit on one shelf. Split across lines for multiple shelves. Omit batch and section for earliest eligible expiry or supply both to choose manually. Available stock excludes expired, returned, quarantined and review stock.
- As in the UI, sales GST is included in line prices after line discounts. The whole-invoice discount reduces the final bill after line GST. Have these reporting rules reviewed before using them for tax filing.
- Full sale returns enter C-02-01 for review. Transfer inspected units to a selling shelf to release them. Full purchase reversals require sufficient units at every original shelf. A negative party balance after a paid credit invoice is reversed represents credit owed. Payments record settlements only. They do not move money. Expiry returns remove remaining units without automatically issuing a financial credit note.
- Gemini processing is optional. Keep keys off the frontend and use synthetic or redacted test invoices. Scans are suggestions only. A purchase must be reviewed and posted explicitly.
- The web demo's ability to reset sample data stays in the browser. No public database reset is provided.

## Verification

Run `npm run check` in this folder. Set `TEST_DATABASE_URL` to a dedicated PostgreSQL database where the test user can create a schema. Run `npm test`. Tests create and drop a unique schema and exercise the HTTP server over loopback. Run `npm ci` and `npm run build` separately at the repository root for the existing web app.

### Browser checks

Build the client from the repository root first. In the server directory, set `TEST_DATABASE_URL` and set `BROWSER_BIN` to the absolute path to Chromium or Chrome, then run `npm test`. If `BROWSER_BIN` is unset, the HTTP tests run directly in Node and browser-only checks are skipped. Set `UI_DIST` to the absolute path of another MedStock production build for comparison.

Browser mode launches a fresh Chromium context, serves the built demo and API on separate loopback ports, and sends requests from the browser with CORS enabled. It clicks through purchase entry, hold/resume and billing, compares results against separately posted API transactions, and smoke-tests all 20 application routes. The image test uploads a synthetic PNG and simulates only the upstream Gemini response. The tests disable service workers to avoid stale caches.

### Integrated client contract

GET /api/workspace returns activeStaffId and the collections in one repeatable-read transaction. The same collection grants apply as for the individual reads. Unauthorized arrays are empty. Non-owners receive only their own staff profile and billing-only staff can see sale and sale-return movements. Staff directory and writes require owner. GET /api/drafts only includes the caller's permitted draft kinds. An optional draftId on POST /api/purchases consumes that staff member's purchase draft in the posting transaction. PUT /api/configuration accepts {profile, settings} under staffSettings and saves both atomically. POST /api/racks rejects existing codes, PUT requires an existing code. Reports include salesCount and purchasesCount for the requested period. See ../COVERAGE.md for the write paths and permissions.
